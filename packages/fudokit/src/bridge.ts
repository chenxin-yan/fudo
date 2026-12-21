import { hash } from 'node:crypto';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

import { CheckerError } from './Checker.ts';
import { InvalidModel } from './model/domain.ts';
import { InputError } from './Schema.ts';
import { parse, scenarioId } from './testing.ts';
import type { ExternalSuite, Report } from './testing.ts';

function isSuite(value: unknown): value is { default: ExternalSuite } {
  return typeof value === 'object' && value !== null && 'default' in value && typeof value.default === 'function';
}

function start(line: string) {
  const request = parse(line);
  if (
    !request ||
    typeof request !== 'object' ||
    !('format' in request) ||
    request.format !== 'run/1' ||
    !('cases' in request) ||
    Object.keys(request).length !== 2
  ) {
    throw new Error('Expected run/1');
  }
  const { cases } = request;
  if (cases === null) {
    return undefined;
  }
  if (!Array.isArray(cases) || !cases.length || !cases.every((value: unknown) => typeof value === 'string')) {
    throw new Error('Expected a nonempty list of saved scenario strings');
  }
  return cases;
}

// The full report stays in Node. Never serialize arbitrary exceptions, native evidence
// or private model traces into the adapter's diagnostics.
function diagnostic(report: Report) {
  if (report._tag === 'Passed') {
    return null;
  }
  if (
    report.cause instanceof InputError ||
    report.cause instanceof CheckerError ||
    (report.cause instanceof Error && report.cause.constructor === InvalidModel)
  ) {
    return report.cause.message;
  }
  const model = report.model;
  if (model && model._tag !== 'Passed') {
    const obligation =
      'property' in model
        ? model.property
        : 'targets' in model
          ? model.targets.join(', ')
          : 'name' in model
            ? model.name
            : model.reason;
    return `Model ${model._tag}: ${obligation}`;
  }
  const index = report.cases.findIndex(c => c.status === report._tag);
  const validation = report.cases[index]?.validation;
  if (validation?._tag === 'Mismatch') {
    const step = report.cases[index]?.scenario.steps[validation.index - 1];
    return `Case ${index + 1}: ${step?.command.name ?? 'initial state'} mismatch at observation ${validation.index}. Replay report.executions[${index}].scenario`;
  }
  if (report.gaps.length) {
    return report.gaps.join('; ');
  }
  return index >= 0 ? `Case ${index + 1}: ${report._tag}` : `External suite: ${report._tag}`;
}

// One trusted module per invocation. Neither wire artifacts nor stdin choose code to load.
export async function run(path: string): Promise<void> {
  const input = createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity });
  const lines = input[Symbol.asyncIterator]();
  const controller = new AbortController();
  const disconnect = () => controller.abort(new Error('Adapter disconnected'));
  process.stdin.once('end', disconnect);
  async function send(line: string) {
    controller.signal.throwIfAborted();
    if (!process.stdout.write(line + '\n')) {
      await once(process.stdout, 'drain', { signal: controller.signal });
    }
  }
  async function receive(): Promise<string> {
    const line = await lines.next();
    if (line.done) {
      throw new Error('Unexpected end of adapter input');
    }
    return line.value;
  }
  try {
    const replay = start(await receive());
    const suite: unknown = await import(pathToFileURL(path).href);
    if (!isSuite(suite)) {
      throw new Error('Expected a default export from Cases.external');
    }
    const report = await suite.default(
      async scenario => {
        await send(JSON.stringify({ format: 'execute/1', scenarioId: hash('sha256', scenario) }));
        return receive();
      },
      {
        ...(replay && { cases: replay }),
        signal: controller.signal,
        async preflight(scenarios) {
          for (const scenario of scenarios) {
            await send(scenario);
          }
          await send(JSON.stringify({ format: 'plan-end/1', count: scenarios.length }));
        },
      },
    );
    if (controller.signal.aborted) {
      return;
    }
    const message = diagnostic(report);
    const results = report.cases.map(({ scenario, status, validation }) => ({
      scenarioId: scenarioId(scenario),
      status,
      index: validation && 'index' in validation ? validation.index : null,
    }));
    const result = { format: 'report/1', verdict: report._tag, message, queries: report.queries, cases: results };
    await send(JSON.stringify(result));
  } finally {
    process.stdin.off('end', disconnect);
    input.close();
    process.stdin.pause();
  }
}
