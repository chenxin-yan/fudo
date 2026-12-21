import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

import { CaseError, parse, scenarioId } from './testing.ts';
import type { ExternalSuite } from './testing.ts';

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

// One trusted module per invocation. Neither wire artifacts nor stdin choose code to load.
export async function run(path: string): Promise<void> {
  const input = createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity });
  const lines = input[Symbol.asyncIterator]();
  const controller = new AbortController();
  const disconnect = () => controller.abort(new Error('Adapter disconnected'));
  process.stdin.once('end', disconnect);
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
        process.stdout.write(scenario + '\n');
        return receive();
      },
      { ...(replay && { cases: replay }), signal: controller.signal },
    );
    const message = report._tag === 'Passed' ? null : new CaseError(report).message;
    const results = report.cases.map(({ scenario, status, validation }) => ({
      scenarioId: scenarioId(scenario),
      status,
      index: validation && 'index' in validation ? validation.index : null,
    }));
    const result = { format: 'report/1', verdict: report._tag, message, queries: report.queries, cases: results };
    process.stdout.write(JSON.stringify(result) + '\n');
  } finally {
    process.stdin.off('end', disconnect);
    input.close();
    process.stdin.pause();
  }
}
