import { readFileSync } from 'node:fs';

import { Spec } from 'fudokit';
import type { Checker } from 'fudokit';
import { Tlc } from 'fudokit/checker';
import { CaseError, check, assert, generate } from 'fudokit/testing';
import type { Driver } from 'fudokit/testing';
import { describe, expect, test } from 'vite-plus/test';

import { transactional } from './billing.ts';
import { bounds, Client, Payment, definePayment, clientFor, capabilities } from './payment.ts';
import { sqlitePayments } from './sqlite.ts';

const jar = process.env.TLA2TOOLS_JAR;
const checker = Tlc.checker();
const saved = readFileSync(new URL('../fixtures/payment/scenario.json', import.meta.url), 'utf8');
const driver = sqlitePayments(transactional);
const options = { checker, driver, projection: Client };

test('includes the checker setup failure in the suite diagnostic', async () => {
  const broken = Tlc.checker({ jar: 'absent-checker.jar' });
  const report = await check(Payment(), { ...options, checker: broken, cases: [saved] });
  expect(report._tag).toBe('Error');
  expect(new CaseError(report).message).toContain('absent-checker.jar');
});

test('requires exactly one nonempty case source', async () => {
  const invalid = { ...options, cases: [saved], generate: bounds };
  // @ts-expect-error sources are mutually exclusive, even for variables
  expect((await check(Payment(), invalid))._tag).toBe('InvalidInput');
  expect((await check(Payment(), { ...options, cases: [] }))._tag).toBe('InvalidInput');
});

test('checks the selected completion names against the projection', async () => {
  const stale = { ...bounds, endOn: ['Refunded'] } as const;
  // @ts-expect-error Refunded is not an outcome in this projection
  const result = await generate(Payment(), { ...options, generate: stale, signal: AbortSignal.abort() });
  expect(result._tag).toBe('Cancelled');
});

test('propagates a cancelled operation without launching a checker', async () => {
  const reason = new Error('stop');
  const result = await check(Payment(), { ...options, signal: AbortSignal.abort(reason), cases: [saved] });
  expect(result).toMatchObject({ _tag: 'Cancelled', cause: reason, queries: { model: 0 } });
});

describe.skipIf(!jar)('reference provider controls', () => {
  test('removing loss from the model removes only the lost reply case', { timeout: 30_000 }, async ({ signal }) => {
    const Reliable = definePayment(false);
    const report = await generate(Reliable(), {
      checker,
      signal,
      driver: capabilities,
      projection: clientFor(Reliable),
      generate: bounds,
    });
    expect(report._tag).toBe('Passed');
    expect(report.scenarios.map(s => s.steps.map(step => step.control))).toEqual([
      [null],
      ['afterMutation', null],
      [null, null],
    ]);
    expect(report.generation?.controls).toContainEqual({
      name: 'dropReply',
      required: false,
      supported: true,
      reachable: false,
    });
  });

  test('preflights later cases before opening the first database', async () => {
    let opened = false;
    const guarded = {
      ...driver,
      setup() {
        opened = true;
        throw new Error('unexpected setup');
      },
    };
    const stale = saved.replace('payment-42/1', 'new-revision');
    const report = await check(Payment(), { ...options, driver: guarded, cases: [saved, stale] });
    expect(report._tag).toBe('InvalidInput');
    expect(report.cause).toBeInstanceOf(Spec.InputError);
    const Reliable = definePayment(false);
    const changed = await check(Reliable(), {
      checker,
      driver: guarded,
      projection: clientFor(Reliable),
      cases: [saved],
    });
    expect(changed).toMatchObject({ _tag: 'InvalidInput', cause: { issues: [{ path: ['instanceId'] }] } });
    expect(opened).toBe(false);
  });

  test('does not start a third case after an application failure', async () => {
    let opened = 0;
    const failure = new Error('service down');
    const failSecond: Driver<typeof Client> = {
      ...driver,
      setup(ctx) {
        if (++opened === 2) {
          throw failure;
        }
        return driver.setup(ctx);
      },
    };
    const report = await check(Payment(), { ...options, driver: failSecond, cases: [saved, saved, saved] });
    expect(report._tag).toBe('Error');
    expect(report.cause).toMatchObject({ _tag: 'DriverError', cause: failure });
    expect(report.cases.map(c => c.status)).toEqual(['Matched', 'Error', 'Unattempted']);
    expect(opened).toBe(2);
  });

  test('stops during generation without opening a case or reporting exhaustion', async () => {
    const controller = new AbortController();
    const reason = new Error('stop generation');
    const cancelling: Checker = {
      run(artifacts, options) {
        const pending = checker.run(artifacts, options);
        if (artifacts.names.invariants.NoWitness !== undefined) {
          controller.abort(reason);
        }
        return pending;
      },
    };
    const result = await check(Payment(), {
      ...options,
      checker: cancelling,
      signal: controller.signal,
      generate: bounds,
    });
    expect(result).toMatchObject({ _tag: 'Cancelled', cause: reason, cases: [], queries: { model: 1, generation: 1 } });
  });

  test('keeps independently running checks isolated and reports a history timeout without rerunning', async () => {
    let calls = 0;
    const timeout: Checker = {
      run(artifacts, settings) {
        calls++;
        return checker.run(artifacts, calls === 2 ? { ...settings, timeoutMs: 1 } : settings);
      },
    };
    await Promise.all([
      expect(assert(Payment(), { ...options, checker: timeout, cases: [saved, saved] })).rejects.toMatchObject({
        name: 'CaseError',
        report: { _tag: 'Inconclusive', cases: [{ status: 'Inconclusive' }, { status: 'Unattempted' }] },
      }),
      assert(Payment(), { ...options, cases: [saved] }),
    ]);
    expect(calls).toBe(2);
  });
});
