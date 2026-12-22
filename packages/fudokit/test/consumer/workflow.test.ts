import { readFileSync } from 'node:fs';

import { Schema, Spec } from 'fudokit';
import { Tlc, TlaTs } from 'fudokit/checker';
import { CaseError, assert, check, canonical } from 'fudokit/testing';
import { describe, expect, test } from 'vitest';

import { pay, transactional } from './billing.ts';
import { bounds, Client, Payment } from './payment.ts';
import { bookingBounds, Guest, Reservation, reservations } from './reservation.ts';
import { sqlitePayments } from './sqlite.ts';

const jar = process.env.TLA2TOOLS_JAR;
const tlaTs = process.env.FUDOKIT_TLA_TS === '1';
if (process.env.CI && !jar && !tlaTs) {
  throw new Error('CI requires TLA2TOOLS_JAR for the implementation tests');
}
const checker = tlaTs ? TlaTs.checker() : Tlc.checker();
const saved = readFileSync(new URL('../fixtures/payment/scenario.json', import.meta.url), 'utf8');
const options = { checker, projection: Client, driver: sqlitePayments(transactional) };

describe.skipIf(!jar && !tlaTs)('implementation testing', () => {
  test('payment retries', { timeout: 30_000 }, async ({ signal }) => {
    await expect(assert(Payment(), { ...options, signal, generate: bounds })).resolves.toBeUndefined();
  });

  test('reports a missing model obligation before opening the application', { timeout: 30_000 }, async ({ signal }) => {
    const Door = Spec.define('Door', {
      state: { open: Schema.boolean() },
      rules: ({ open }) => [
        Spec.init(open.eq(false)),
        Spec.action('Close', { updates: [Spec.set(open, false)] }),
        Spec.reachable('Opens', open),
      ],
    });
    const projection = Spec.project(Door, {
      commands: ['Close'],
      observations: ['open'],
      outcomes: { Close: 'atomic' },
      hidden: [],
      excluded: [],
      observeAt: 'outcome',
    });
    const driver = {
      revision: '1',
      setup(): never {
        throw new Error('Must not open a session');
      },
    };
    await expect(
      assert(Door(), { checker, projection, driver, signal, generate: { maxCommands: 1, maxCases: 1 } }),
    ).rejects.toMatchObject({
      message: expect.stringContaining('Unreachable: Opens'),
      report: { _tag: 'ModelFailed', cases: [] },
    });
  });

  test('independent design check', { timeout: 30_000 }, async ({ signal }) => {
    await expect(Spec.assert(Payment(), { checker, signal })).resolves.toBeUndefined();
  });

  test.for([{ name: 'dropped acknowledgement', scenario: saved }])(
    '$name',
    { timeout: 30_000 },
    async ({ scenario }, { signal }) => {
      await expect(assert(Payment(), { ...options, signal, cases: [scenario] })).resolves.toBeUndefined();
    },
  );

  test('finds a split write, reproduces it and replays against the fix', { timeout: 60_000 }, async ({ signal }) => {
    const broken = { ...options, signal, driver: sqlitePayments(pay) };
    const report = await check(Payment(), { ...broken, generate: bounds });
    expect(report._tag).toBe('Mismatch');
    const failure = report.cases.find(result => result.status === 'Mismatch');
    if (!failure) {
      throw new Error('No mismatch to replay');
    }
    expect(failure.validation).toMatchObject({ index: 1 });
    expect(new CaseError(report).message).toContain('Pay mismatch at observation 1');
    // Counting receipts alone would miss this durable debit and its duplicate on retry.
    expect(failure.history?.attempts.map(a => a.observed.commits)).toEqual([1, 2]);
    // The suite deliberately stops at the first mismatch. Exercise the other inputs separately.
    const remaining = report.cases.filter(c => c.status === 'Unattempted').map(c => c.scenario);
    expect(remaining.map(c => c.steps.map(step => step.control))).toEqual([
      ['dropReply', null],
      [null, null],
    ]);
    const rest = await check(Payment(), { ...broken, cases: remaining });
    expect(rest._tag).toBe('Passed');
    expect(rest.cases.map(c => c.status)).toEqual(['Matched', 'Matched']);
    expect(rest.queries).toMatchObject({ generation: 0, history: 2 });
    const cases = [canonical(failure.scenario)];
    const replay = await check(Payment(), { ...broken, cases });
    expect(replay.queries.generation).toBe(0);
    if (failure.validation?._tag !== 'Mismatch') {
      throw new Error('Expected the original mismatch');
    }
    const { index, reason, observed } = failure.validation;
    expect(replay.cases[0]?.validation).toMatchObject({ _tag: 'Mismatch', index, reason, observed });

    // A transaction that returns a different receipt fails later, not at the interrupted write.
    const inconsistent = sqlitePayments((db, store, payment) => ({
      ...transactional(db, store, payment),
      id: 'unrelated',
    }));
    const changed = await check(Payment(), { ...options, signal, driver: inconsistent, cases });
    expect(changed.cases[0]?.validation).toMatchObject({ _tag: 'Mismatch', index: 2 });
    const fixed = await check(Payment(), { ...options, signal, cases });
    expect(fixed._tag).toBe('Passed');
    expect(fixed.cases[0]?.history?.attempts.map(a => a.observed.commits)).toEqual([0, 1]);
    expect(fixed.queries.generation).toBe(0);
  });

  test('accounts for the complete bounded input set and actual controls', { timeout: 30_000 }, async ({ signal }) => {
    const report = await check(Payment(), { ...options, signal, generate: bounds });
    expect(report._tag).toBe('Passed');
    expect(report.queries.model).toBe(1);
    expect(report.queries.generation).toBeLessThanOrEqual(5);
    expect(report.queries.history).toBe(4);
    expect(report.queries.localization).toBe(0);
    expect(report.cases.map(c => c.history?.attempts.map(a => a.fired))).toEqual([
      [null],
      ['afterMutation', null],
      ['dropReply', null],
      [null, null],
    ]);
  });

  test('missing control cannot reduce the suite to a pass', { timeout: 30_000 }, async ({ signal }) => {
    const driver = { ...options.driver, supportedControls: ['afterMutation'] };
    await expect(assert(Payment(), { ...options, driver, signal, generate: bounds })).rejects.toMatchObject({
      name: 'CaseError',
      report: { _tag: 'Incomplete' },
    });
  });

  test('room hold and competing claim use the same suite API', { timeout: 30_000 }, async ({ signal }) => {
    const report = await check(Reservation(), {
      checker,
      signal,
      projection: Guest,
      driver: reservations,
      generate: bookingBounds,
    });
    expect(report._tag).toBe('Passed');
    expect(report.cases.map(c => c.history?.attempts[1]?.observed.owner)).toEqual(['other', 'booked']);
    expect(report.cases.some(c => c.history?.attempts[1]?.fired === 'delay')).toBe(true);
  });
});
