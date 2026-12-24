import { expect, it } from 'vite-plus/test';

import { Expr, Schema, Spec } from '../../src/index.ts';
import { build, modelOf } from '../../src/model/builder.ts';
import { generateCases } from '../../src/testing/generate.ts';
import { validateHistory } from '../../src/testing/history.ts';
import { instanceId } from '../../src/testing/identity.ts';
import { compile } from '../../src/tla/compile.ts';
import { conformance } from '../support/providers.ts';

const Gate = Spec.define('Gate', {
  state: { open: Schema.boolean() },
  rules: ({ open }) => [
    Spec.init(open.eq(false)),
    Spec.action('Open', { when: Expr.value(false), updates: [Spec.set(open, true)] }),
    Spec.action('Stay', { when: Expr.value(true), updates: [Spec.set(open, open)] }),
    Spec.terminal(Expr.value(false)),
    Spec.invariant('Closed', open.neq(true)),
    Spec.reachable('CanOpen', open),
  ],
});

const client = Spec.project(Gate, {
  commands: ['Open'],
  outcomes: { Open: 'atomic' },
  observations: ['open'],
  hidden: [],
  excluded: ['Stay'],
  observeAt: 'outcome',
});

conformance('value expressions', (check, checker) => {
  it('neither generates nor accepts a command with a lifted false guard', async () => {
    const built = await build(Gate());
    const boundary = await client(built);
    const model = modelOf(built);
    const generated = await generateCases(
      model,
      boundary,
      { revision: '1' },
      { maxCommands: 1, maxCases: 1 },
      { checker },
      [],
    );
    expect(generated).toMatchObject({
      _tag: 'Incomplete',
      sequences: [],
      gaps: ['No completed input sequence within the requested bounds'],
    });
    const validation = await validateHistory(
      model,
      boundary,
      {
        format: 'history/1',
        instanceId: instanceId(built),
        projectionId: 'client',
        revision: '1',
        scenarioId: 'open',
        initial: { open: false },
        attempts: [{ attempt: 1, command: { name: 'Open' }, outcome: 'Open', fired: null, observed: { open: true } }],
      },
      { checker },
    );
    expect(validation).toMatchObject({ _tag: 'Unavailable', index: 1 });
  });

  it('never treats a lifted false guard as an omitted guard', async () => {
    const report = await check(Gate());
    expect(report.safety._tag).toBe('Passed');
    expect(report.reachability).toMatchObject([{ _tag: 'Unreachable', name: 'CanOpen' }]);
  });
});

async function id(guard?: boolean, terminal = false) {
  const Model = Spec.define('Gate', {
    state: { open: Schema.boolean() },
    rules: ({ open }) => [
      Spec.init(open.eq(false)),
      Spec.action('Open', {
        ...(guard !== undefined && { when: Expr.value(guard) }),
        updates: [Spec.set(open, true)],
      }),
      ...(terminal ? [Spec.terminal(Expr.value(false))] : []),
    ],
  });
  return instanceId(await build(Model()));
}
it('distinguishes false guards and terminals from omitted conditions in saved model identities', async () => {
  expect(new Set([await id(), await id(false), await id(true), await id(undefined, true)]).size).toBe(4);
});

it('does not erase a false terminal condition when checking for duplicates', async () => {
  const Duplicate = Spec.define('Duplicate', {
    state: { done: Schema.boolean() },
    rules: ({ done }) => [Spec.init(done.eq(false)), Spec.terminal(Expr.value(false)), Spec.terminal(done)],
  });
  await expect(Spec.build(Duplicate())).rejects.toThrow(/one model-wide terminal/u);
});

it('preserves operand order, scoped reads, emitted artifacts and identity', async () => {
  const Ledger = Spec.fragment({
    state: { balance: Schema.natural() },
    rules: ({ balance }) => [Spec.init(balance.eq(10))],
    expose: ({ balance }) => ({ total: Spec.read(balance) }),
  });
  const contract = (shorthand: boolean) =>
    Spec.define('Accounts', {
      state: { remaining: Schema.natural() },
      parts: () => ({ ledger: Ledger }),
      rules: ({ remaining }, _, { ledger }) => [
        Spec.init(remaining.eq(Expr.value(100).sub(ledger.total))),
        Spec.invariant('Nonzero', shorthand ? ledger.total.neq(0) : Expr.not(ledger.total.eq(0))),
        Spec.invariant('Conserved', ledger.total.add(remaining).eq(100)),
      ],
    });
  const a = await build(contract(true)());
  const b = await build(contract(false)());
  expect(instanceId(a)).toBe(instanceId(b));
  expect(compile(modelOf(a))).toEqual(compile(modelOf(b)));
});
