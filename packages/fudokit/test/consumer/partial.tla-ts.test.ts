import { Schema, Spec } from 'fudokit';
import { TlaTs } from 'fudokit/checker';
import { HistoryCheckError, ModelCheckError, validate } from 'fudokit/testing';
import { expect, it } from 'vite-plus/test';

import recorded from '../fixtures/payment/history.json' with { type: 'json' };
import scenario from '../fixtures/payment/scenario.json' with { type: 'json' };
import { capabilities, Client, Payment } from './payment.ts';

const checker = TlaTs.checker();

it.each(['reachability', 'progress'])('retains the counterexample when %s overflows', async kind => {
  const Doubling = Spec.define('Doubling', {
    state: { n: Schema.natural() },
    rules: ({ n }) => [
      Spec.init(n.eq(1)),
      Spec.action('Double', { updates: [Spec.set(n, n.mul(2))] }),
      Spec.invariant('Small', n.lte(4)),
      Spec.reachable('Two', n.eq(2)),
      kind === 'reachability' ? Spec.reachable('Three', n.eq(3)) : Spec.eventually('Big', n.gte(4)),
    ],
  });
  const result = Spec.check(Doubling(), { checker });
  await expect(result).rejects.toBeInstanceOf(ModelCheckError);
  await expect(result).rejects.toMatchObject({
    _tag: 'CheckerError',
    message: expect.stringContaining(kind === 'reachability' ? 'Three' : 'Big'),
    cause: expect.objectContaining({ message: expect.stringContaining('Overflow') }),
    partial: {
      safety: {
        _tag: 'Violation',
        property: 'Small',
        trace: [1, 2, 4, 8].map(n => ({ state: { n } })),
      },
      reachability: [{ _tag: 'Reached', name: 'Two' }],
      progress: [],
    },
  });
});

function diagnose(target: string, fail: () => never, signal?: AbortSignal) {
  const attempts = recorded.attempts.map(a =>
    a.attempt === 2 ? { ...a, observed: { ...a.observed, commits: 2 } } : a,
  );
  return validate(Payment(), {
    scenario: JSON.stringify(scenario),
    history: JSON.stringify({ ...recorded, attempts }),
    projection: Client,
    driver: capabilities,
    signal,
    checker: {
      run(artifacts, options) {
        return artifacts.names.invariants.NoWitness === target ? fail() : checker.run(artifacts, options);
      },
    },
  });
}

it.each(['observation 1', 'request 2'])('retains only completed searches when %s fails', async target => {
  const failure = new Error('disconnected');
  const report = await diagnose(target, () => {
    throw failure;
  });
  const diagnostics =
    target === 'observation 1' ? [] : [{ index: 1, through: 'observation', result: { _tag: 'Witness' } }];
  expect(report).toMatchObject({
    _tag: 'Error',
    queries: { model: 1, generation: 0, history: 1, localization: diagnostics.length + 1 },
    cases: [{ status: 'Error', history: { initial: recorded.initial } }],
  });
  expect(report.cases[0]).not.toHaveProperty('validation');
  expect(report.cause).toBeInstanceOf(Spec.CheckerError);
  if (!(report.cause instanceof HistoryCheckError)) {
    throw new Error('Expected a failed history diagnostic');
  }
  expect(report.cause.cause).toBe(failure);
  expect(report.cause.message).toContain(target);
  expect(report.cause.partial).toMatchObject({
    full: { _tag: 'Passed' },
    diagnostics,
  });
  expect(report.cause.partial.full.evidence.artifacts.names.invariants.NoWitness).toBe('observation 2');
  expect(report.cause.partial).not.toHaveProperty('index');
  expect(report.cause.partial).not.toHaveProperty('_tag');
});

it('preserves the cancellation reason during localization', async () => {
  const controller = new AbortController();
  const reason = new Error('cancelled');
  const report = await diagnose(
    'observation 1',
    () => {
      controller.abort(reason);
      throw reason;
    },
    controller.signal,
  );
  expect(report).toMatchObject({ _tag: 'Cancelled', cases: [{ status: 'Cancelled' }] });
  expect(report.cause).toBe(controller.signal.reason);
});
