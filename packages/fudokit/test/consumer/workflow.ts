import { readFileSync } from 'node:fs';
import { inspect } from 'node:util';

import { Schema, Spec } from 'fudokit';
import type { Checker } from 'fudokit';
import { CaseError, assert, check, canonical, validate } from 'fudokit/testing';
import type { Driver } from 'fudokit/testing';
import { expect, test } from 'vitest';

import { pay, transactional } from './billing.ts';
import { bounds, Client, Payment } from './payment.ts';
import { bookingBounds, Guest, Reservation, reservations } from './reservation.ts';
import { sqlitePayments } from './sqlite.ts';

const saved = readFileSync(new URL('../fixtures/payment/scenario.json', import.meta.url), 'utf8');

export function workflow(checker: Checker) {
  const options = { checker, projection: Client, driver: sqlitePayments(transactional) };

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
    const checking = assert(Door(), { checker, projection, driver, signal, generate: { maxCommands: 1, maxCases: 1 } });
    await expect(checking).rejects.toThrow('Unreachable: Opens');
    await expect(checking).rejects.toMatchObject({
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

  test('distinguishes invalid observations from an initial mismatch', { timeout: 30_000 }, async ({ signal }) => {
    let opened = 0;
    const driver: Driver<typeof Client> = {
      ...options.driver,
      async setup(ctx) {
        const session = await options.driver.setup(ctx);
        if (++opened === 1) {
          return session;
        }
        return {
          ...session,
          async observe(completion) {
            const snapshot = await session.observe(completion);
            return completion?.attempt === 2 ? { ...snapshot, commits: -1 } : snapshot;
          },
        };
      },
    };
    const report = await check(Payment(), { ...options, signal, driver, cases: [saved, saved, saved] });
    expect(report).toMatchObject({
      _tag: 'InvalidInput',
      cases: [{ status: 'Matched' }, { status: 'Error' }, { status: 'Unattempted' }],
      queries: { history: 1, localization: 0 },
      cause: {
        issues: [{ path: ['attempts', 1, 'observed', 'commits'] }],
        attempts: [{ attempt: 1, fired: 'dropReply' }],
        pending: { attempt: 2 },
      },
    });
    expect(report.cause).toBeInstanceOf(Spec.InputError);
    expect(new CaseError(report).message).toMatch(/case 2.*commits.*observation 2.*outside the observed domain/u);

    const history = report.cases[0]?.history;
    if (!history) {
      throw new Error('Expected a completed first case');
    }
    const invalid = await validate(Payment(), {
      ...options,
      signal,
      scenario: saved,
      history: { ...history, initial: { ...history.initial, receipt: 'private' } },
    });
    expect(invalid).toMatchObject({
      _tag: 'InvalidInput',
      queries: { history: 0 },
      cause: { issues: [{ path: ['initial', 'receipt'] }] },
    });
    expect(invalid.cause).toBeInstanceOf(Spec.InputError);
    const message = new CaseError(invalid).message;
    expect(message).toMatch(/case 1.*receipt.*observation 0/u);
    expect(message).not.toContain('private');

    const mismatch = await validate(Payment(), {
      ...options,
      signal,
      scenario: saved,
      history: { ...history, initial: { ...history.initial, commits: 1, receipt: 'r1' } },
    });
    const error = new CaseError(mismatch);
    expect(error.message).toBe('Case 1: initial state mismatch at observation 0. Sequence: Pay [dropReply] → Pay');
    expect(error.report.cases[0]?.validation).toMatchObject({
      _tag: 'Mismatch',
      index: 0,
      observed: { receipt: 'r1' },
    });
  });

  test('finds a split write, reproduces it and replays against the fix', { timeout: 60_000 }, async ({ signal }) => {
    const broken = { ...options, signal, driver: sqlitePayments(pay) };
    const report = await check(Payment(), { ...broken, generate: bounds });
    expect(report._tag).toBe('Mismatch');
    const failure = report.cases.find(result => result.status === 'Mismatch');
    if (!failure) {
      throw new Error('No mismatch to replay');
    }
    expect(failure.validation).toMatchObject({ index: 1 });
    const error = new CaseError(report);
    expect(error.message).toBe('Case 2: Pay mismatch at observation 1. Sequence: Pay [afterMutation] → Pay');
    expect(error.report).toBe(report);
    expect(inspect(error, { depth: null })).not.toMatch(/payload|commits/u);
    expect(error.toJSON()).toEqual({ name: 'CaseError', message: error.message });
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
    const repeated = replay.cases[0];
    expect(repeated?.validation).toMatchObject({ _tag: 'Mismatch', index, reason, observed });
    expect(repeated?.history?.attempts.slice(0, index)).toEqual(failure.history?.attempts.slice(0, index));

    // A transaction that returns a different receipt fails later, not at the interrupted write.
    const inconsistent = sqlitePayments((db, store, payment) => ({
      ...transactional(db, store, payment),
      id: 'unrelated',
    }));
    const changed = await check(Payment(), { ...options, signal, driver: inconsistent, cases });
    expect(changed.cases[0]?.validation).toMatchObject({ _tag: 'Mismatch', index: 2 });
    expect(new CaseError(changed).message).toBe(
      'Case 1: Pay mismatch at observation 2. Sequence: Pay [afterMutation] → Pay',
    );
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
}
