import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { Tlc } from 'fudokit/checker/tlc';
import { generate, parse, validate } from 'fudokit/testing';
import { describe, expect, it } from 'vite-plus/test';

import recorded from '../fixtures/payment/history.json' with { type: 'json' };
import { bounds, capabilities, Client, Payment } from './payment.ts';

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
  const checker = Tlc.make({ java: process.env.TLC_JAVA ?? 'java', jar: jar ?? '' });
  const options = { checker, projection: Client, driver: capabilities };
  const validateSaved = (data: string | Uint8Array) => validate(Payment(), { ...options, scenario, history: data });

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
    const generated = await generate(Payment(), { ...options, generate: bounds, signal });
    expect(generated._tag).toBe('Passed');
    const controls = generated.scenarios.map(input => input.steps.map(step => step.control));
    expect(controls).toHaveLength(4);
    expect(controls).toEqual(
      expect.arrayContaining([[null], [null, null], ['afterMutation', null], ['dropReply', null]]),
    );
    for (const input of generated.scenarios) {
      const output = exchange(JSON.stringify(input));
      const result = await validate(Payment(), { ...options, scenario: input, history: output, signal });
      expect(result, JSON.stringify(input.steps)).toMatchObject({ _tag: 'Passed' });
    }
  });
});
