import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createTlcChecker } from 'fudokit/checker/tlc';
import { parse, validate } from 'fudokit/testing';
import { describe, expect, it } from 'vite-plus/test';

import recorded from '../fixtures/payment/history.json' with { type: 'json' };
import paymentSuite from './payment.external.ts';
import { capabilities, Client, Payment } from './payment.ts';

const scenario = readFileSync(new URL('../fixtures/payment/scenario.json', import.meta.url), 'utf8');
const history = JSON.stringify(recorded);
const stale = '0'.repeat(64);
const fixture = process.env.FUDOKIT_PAYMENT_FIXTURE;
if (process.env.CI && !fixture) {
  throw new Error('CI requires FUDOKIT_PAYMENT_FIXTURE for the Rust exchange');
}

function exchange(input: string) {
  if (!fixture) {
    throw new Error('Missing payment fixture');
  }
  // Keep process failures outside Cases.validate and let it decode the original bytes.
  return execFileSync(fixture, { input, stdio: 'pipe', timeout: 5000 });
}

it('gives the Rust caller the checker configuration error without a private trace', async () => {
  const spec = fileURLToPath(new URL('./payment.external.ts', import.meta.url));
  const child = spawn(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      "import { run } from 'fudokit/testing/bridge'; await run(process.argv[1]);",
      '--',
      spec,
    ],
    { env: { ...process.env, TLA2TOOLS_JAR: '' }, timeout: 5000 },
  );
  let output = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    output += chunk;
  });
  child.stdin.write('{"format":"run/1","replay":false}\n');
  const [code] = await once(child, 'close');
  expect(code).toBe(0);
  expect(parse(output)).toMatchObject({
    format: 'report/1',
    verdict: 'Error',
    message: expect.stringContaining('TLC v1.8.0 jar'),
    cases: [],
  });
  expect(output).not.toContain('see report');
});

describe.skipIf(!fixture)('Stage A: Rust input boundary', () => {
  const input = JSON.stringify(parse(scenario));

  it('binds ordered attempts to the saved input', () => {
    expect(parse(exchange(scenario))).toMatchObject({
      scenarioId: recorded.scenarioId,
      attempts: [
        { attempt: 1, fired: 'dropReply', outcome: 'LostReply' },
        { attempt: 2, fired: null, outcome: 'Respond' },
      ],
    });
  });

  it.each([
    ['duplicate payload', '"payload":"42"', '"payload":"42","payload":"42"'],
    ['decoded ID', '"payload":"42"', '"payload":42'],
    ['wrong request', '"42"', '"43"'],
    ['model-only action', '"Pay"', '"Commit_r1"'],
    ['missing control', ',"control":null', ''],
    ['unknown control', '"dropReply"', '"other"'],
    ['late control', '"control":null', '"control":"afterMutation"'],
    ['unknown field', '"name":"Pay"', '"name":"Pay","extra":0'],
    ['stale format', 'scenario/1', 'scenario/0'],
    ['stale revision', 'payment-42/1', 'payment-42/2'],
    ['stale instance', recorded.instanceId, stale],
    ['stale projection', recorded.projectionId, stale],
  ] as const)('exits without emitting a history for %s', (_, from, to) => {
    expect(() => exchange(input.replace(from, to))).toThrow(
      expect.objectContaining({ status: 1, stdout: Buffer.alloc(0) }),
    );
  });
});

const jar = process.env.TLA2TOOLS_JAR;
describe.skipIf(!jar)('payment interchange', () => {
  const checker = createTlcChecker({ java: process.env.TLC_JAVA ?? 'java', jar: jar ?? '' });
  const options = { checker, projection: Client, driver: capabilities };
  const validateSaved = (data: string | Uint8Array) => validate(Payment(), { ...options, scenario, history: data });

  it('does not exchange a scenario if asynchronous preflight fails', async () => {
    const reason = new Error('rejected by the external adapter');
    let calls = 0;
    const report = await paymentSuite(
      async () => {
        calls++;
        return history;
      },
      {
        cases: [scenario],
        preflight: async () => {
          throw reason;
        },
      },
    );
    expect(report._tag).toBe('Error');
    expect(report.cause).toBe(reason);
    expect(calls).toBe(0);
    expect(report.cases[0]?.status).toBe('Unattempted');
  });

  it('Stage A: accepts a saved retry with either legal receipt', async () => {
    expect(await validateSaved(history)).toMatchObject({ _tag: 'Passed' });
    expect(await validateSaved(history.replaceAll('"r1"', '"r2"'))).toMatchObject({ _tag: 'Passed' });
  });

  it.skipIf(!fixture)('Stage A: validates the live Rust retry without generating inputs', async () => {
    expect(await validateSaved(exchange(scenario))).toMatchObject({ _tag: 'Passed' });
  });

  it.each([
    ['missing observation', '"receipt":"r1",', ''],
    ['unsupported version', 'history/1', 'history/0'],
    ['wrong scenario', recorded.scenarioId, stale],
    ['wrong request', '"42"', '"43"'],
    ['missed control', '"dropReply"', 'null'],
    ['out-of-order attempt', '"attempt":2', '"attempt":1'],
  ] as const)('reports invalid Rust data separately: %s', async (_, from, to) => {
    expect(await validateSaved(history.replace(from, to))).toMatchObject({ _tag: 'InvalidInput' });
  });

  it.each([
    ['missing reply', { commits: 1, receipt: 'r1', reply: 'none' }],
    ['wrong reply', { commits: 1, receipt: 'r1', reply: 'r2' }],
    ['duplicate debit', { commits: 2, receipt: 'r1', reply: 'r1' }],
    ['receipt switch', { commits: 1, receipt: 'r2', reply: 'r2' }],
  ] as const)('reports a well-formed %s as a behavioral mismatch', async (_, observed) => {
    const attempts = recorded.attempts.map(a => (a.attempt === 2 ? { ...a, observed } : a));
    expect(await validateSaved(JSON.stringify({ ...recorded, attempts }))).toMatchObject({
      _tag: 'Mismatch',
      queries: { history: 1, localization: 2 },
      cases: [{ validation: { _tag: 'Mismatch', index: 2 } }],
    });
  });

  it('cannot repair a split write by returning a correct final snapshot', async () => {
    const attempts = recorded.attempts.map(a =>
      a.attempt === 1 ? { ...a, observed: { ...a.observed, receipt: 'none' } } : a,
    );
    expect(await validateSaved(JSON.stringify({ ...recorded, attempts }))).toMatchObject({
      _tag: 'Mismatch',
      queries: { history: 1, localization: 3 },
      cases: [{ validation: { _tag: 'Mismatch', index: 1 } }],
    });
  });

  it.skipIf(!fixture)('Stage B: checks all four generated inputs in Rust', { timeout: 60_000 }, async ({ signal }) => {
    const report = await paymentSuite(async input => exchange(input), { signal });
    expect(report._tag).toBe('Passed');
    expect(report.generation?._tag).toBe('Complete');
    expect(report.queries).toMatchObject({ model: 1, history: 4, localization: 0 });
    expect(report.scenarios.map(input => input.steps.map(step => step.control))).toEqual([
      [null],
      ['afterMutation', null],
      ['dropReply', null],
      [null, null],
    ]);
  });
});
