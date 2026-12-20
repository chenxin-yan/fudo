import { Context, Effect, Schema, SchemaGetter } from 'effect';
import { expect, expectTypeOf, it } from 'vite-plus/test';

import { Expr, Spec } from '../../src/index.ts';
import { assignment, declarations } from '../../src/internal/model.ts';

it('allocates fresh state each time the same build effect runs', () => {
  const Counter = Spec.define('Counter', Schema.Void, function* () {
    yield* Spec.init(Expr.eq(yield* Spec.state('count', Schema.Natural), 0));
  });
  expect(Counter.name).toBe('Counter');
  expect(Counter.inputSchema).toBe(Schema.Void);
  const build = Counter(undefined);
  const first = Effect.runSync(build);
  const second = Effect.runSync(build);
  expect(first.name).toBe('Counter');
  expect(second).not.toBe(first);
  expect(first[declarations].states).toHaveLength(1);
  expect(second[declarations].states).toHaveLength(1);
  expect(second[declarations].states[0]).not.toBe(first[declarations].states[0]);
});

it('isolates overlapping runs of a reusable fragment', async () => {
  const fragment = Effect.fnUntraced(function* (name: string) {
    yield* Spec.init(Expr.eq(yield* Spec.state('sharedName', Schema.Boolean), false));
    yield* Effect.yieldNow;
    yield* Spec.init(Expr.eq(yield* Spec.state(name, Schema.Int), 0));
  });
  const Pair = Spec.define('Pair', Schema.String, function* (name) {
    yield* fragment(name);
  });
  const models = await Effect.runPromise(Effect.all([Pair('left'), Pair('right')], { concurrency: 2 }));
  expect(models.map(model => model[declarations].states.map(state => state.name))).toEqual([
    ['sharedName', 'left'],
    ['sharedName', 'right'],
  ]);
});

it('preserves encoded input, decoding services, fragment errors and requirements', () => {
  class Scale extends Context.Service<Scale, number>()('test/Scale') {}
  class Limit extends Context.Service<Limit, number>()('test/Limit') {}
  const input = Schema.NumberFromString.pipe(
    Schema.decodeTo(Schema.Natural),
    Schema.decode({
      decode: SchemaGetter.transformEffect((n: number) => Effect.map(Scale, scale => scale * n)),
      encode: SchemaGetter.passthrough<number>(),
    }),
  );
  const fragment = Effect.fn('fragment')(function* (n: number) {
    if (n > (yield* Limit)) {
      return yield* Effect.fail('TooLarge' as const);
    }
  });
  const Counter = Spec.define('Counter', input, function* (n) {
    yield* fragment(n);
    yield* Spec.state('count', Schema.Int);
  });
  expectTypeOf(Counter).parameter(0).toEqualTypeOf<string>();
  expectTypeOf<Effect.Services<ReturnType<typeof Counter>>>().toEqualTypeOf<Scale | Limit>();
  expectTypeOf<Effect.Error<ReturnType<typeof Counter>>>().toEqualTypeOf<
    Schema.SchemaError | Spec.InvalidModel | 'TooLarge'
  >();
  const failure = (value: string) =>
    Effect.runSync(Counter(value).pipe(Effect.provideService(Scale, 2), Effect.provideService(Limit, 5), Effect.flip));
  expect(failure('3')).toBe('TooLarge');
  expect(failure('bad')).toBeInstanceOf(Schema.SchemaError);
});

it('records symbolic predicates and snapshots action updates before the caller reuses the list', () => {
  const Counter = Spec.define('Counter', Schema.Struct({ limit: Schema.Natural }), function* ({ limit }) {
    const count = yield* Spec.state('count', Schema.Natural);
    yield* Spec.init(Expr.eq(count, 0));
    const updates = [Spec.set(count, Expr.add(count, 1))];
    yield* Spec.action('Increment', { when: Expr.lt(count, limit), updates });
    updates.length = 0;
    updates.push(Spec.set(count, 0));
    yield* Spec.action('Reset', { when: Expr.eq(count, limit), updates });
    yield* Spec.invariant('WithinLimit', Expr.lte(count, limit));
  });

  const model = Effect.runSync(Counter({ limit: 10 }));
  const data = model[declarations];
  expect(data.init).toEqual([{ _tag: 'Eq', left: data.states[0], right: 0 }]);
  expect(data.actions.map(action => action.name)).toEqual(['Increment', 'Reset']);
  const increment = data.actions[0]?.updates[0]?.[assignment];
  expect(increment?.value).toEqual({ _tag: 'Add', left: increment?.target, right: 1 });
  expect(data.actions[1]?.updates[0]?.[assignment].value).toBe(0);
  expect(data.invariants).toEqual([
    {
      name: 'WithinLimit',
      predicate: { _tag: 'Lte', left: increment?.target, right: 10 },
    },
  ]);
  expect(Object.isFrozen(model)).toBe(true);
  expect(Object.isFrozen(data.actions)).toBe(true);
  expect(Object.isFrozen(data.actions[0]?.updates)).toBe(true);
});

it('keeps the validated assignment when a copied update is reused', () => {
  const Counter = Spec.define('Counter', function* () {
    const n = yield* Spec.state('n', Schema.Int);
    yield* Spec.init(Expr.eq(n, 0));
    const write = { ...Spec.set(n, 1) };
    yield* Spec.action('One', { updates: [write] });
    Object.assign(write, Spec.set(n, 2));
    yield* Spec.action('Two', { updates: [write] });
  });
  const { actions } = Effect.runSync(Counter())[declarations];
  expect(actions.map(action => action.updates[0]?.[assignment].value)).toEqual([1, 2]);
});

it('rejects a nested reference from a prior run even when the state has the same name', () => {
  let previous: Spec.State<number> | undefined;
  const Counter = Spec.define('Counter', Schema.Void, function* () {
    const count = yield* Spec.state('count', Schema.Int);
    yield* Spec.init(Expr.eq(count, 0));
    const value = Expr.add(previous ?? count, 1);
    previous = count;
    yield* Spec.action('Increment', { updates: [Spec.set(count, value)] });
  });
  const build = Counter(undefined);
  Effect.runSync(build);
  expect(Effect.runSync(Effect.flip(build))).toMatchObject({
    _tag: 'InvalidModel',
    path: 'actions.Increment.updates[0].value.left',
  });
});

it.each(['commands', 'observations'] as const)('rejects a foreign handle in %s', kind => {
  let previous: { action: Spec.ActionRef; state: Spec.State<boolean> } | undefined;
  const Switch = Spec.define('Switch', function* () {
    const state = yield* Spec.state('on', Schema.Boolean);
    yield* Spec.init(Expr.eq(state, false));
    const action = yield* Spec.action('Enable', { updates: [Spec.set(state, true)] });
    const saved = previous;
    previous = { action, state };
    return {
      commands: [{ action: kind === 'commands' && saved ? saved.action : action }],
      observations: [kind === 'observations' && saved ? saved.state : state],
    };
  });
  const build = Switch();
  Effect.runSync(build);
  expect(Effect.runSync(Effect.flip(build))).toMatchObject({ _tag: 'InvalidModel', path: kind + '[0]' });
});

it('checks ownership of update targets separately from their values', () => {
  let previous: Spec.State<boolean> | undefined;
  const Switch = Spec.define('Switch', Schema.Void, function* () {
    const on = yield* Spec.state('on', Schema.Boolean);
    yield* Spec.init(Expr.eq(on, false));
    const target = previous ?? on;
    previous = on;
    yield* Spec.action('Enable', { updates: [Spec.set(target, true)] });
  });
  Effect.runSync(Switch(undefined));
  expect(Effect.runSync(Effect.flip(Switch(undefined)))).toMatchObject({
    _tag: 'InvalidModel',
    path: 'actions.Enable.updates[0].target',
  });
});

it.each([
  ['empty', 'actions.Move.updates'],
  ['duplicate', 'actions.Move.updates[1].target'],
])('rejects %s updates', (kind, path) => {
  const Move = Spec.define('Move', Schema.Void, function* () {
    const x = yield* Spec.state('x', Schema.Int);
    yield* Spec.action('Move', { updates: kind === 'empty' ? [] : [Spec.set(x, 1), Spec.set(x, 2)] });
  });
  expect(Effect.runSync(Effect.flip(Move(undefined)))).toMatchObject({ _tag: 'InvalidModel', path });
});

it('retains literal domains and the left operand in pipes', () => {
  const Build = Spec.define('Phases', Schema.Void, function* () {
    const phase = yield* Spec.state('phase', Schema.Literals(['ready', 'down']));
    const count = yield* Spec.state('count', Schema.Natural);
    const ready = phase.pipe(Expr.eq('ready'));
    expect(ready).toEqual(Expr.eq(phase, 'ready'));
    expect(count.pipe(Expr.sub(3))).toEqual(Expr.sub(count, 3));
    expectTypeOf<Readonly<typeof phase>>().not.toExtend<Spec.State<string>>();
    expectTypeOf(phase).toEqualTypeOf<Spec.State<'ready' | 'down', 'phase'>>();
    expectTypeOf(ready).not.toExtend<Parameters<typeof Expr.add>[0]>();
    expectTypeOf<boolean>().not.toExtend<Parameters<typeof Spec.init>[0]>();
    expectTypeOf<boolean | number>().not.toExtend<Spec.ActionOptions['when']>();
    expectTypeOf<'redy'>().not.toExtend<Parameters<typeof Spec.set<'ready' | 'down'>>[1]>();
    yield* Spec.init(ready);
    yield* Spec.init(Expr.eq(count, 0));
  });
  expect(Effect.runSync(Build(undefined))[declarations].init).toHaveLength(2);
});

it('fails an empty definition without launching a checker', () => {
  const Empty = Spec.define('Empty', Schema.Void, function* () {
    yield* Effect.void;
  });
  expect(Effect.runSync(Effect.flip(Empty(undefined)))).toMatchObject({ _tag: 'InvalidModel', path: 'states' });
});

it('does not retain a caller-owned range object in the model', () => {
  const bounds = { ...Expr.range(0, 10) };
  const Build = Spec.define('Bounds', Schema.Void, function* () {
    const n = yield* Spec.state('n', Schema.Natural);
    yield* Spec.init(Expr.inSet(n, bounds));
  });
  const model = Effect.runSync(Build(undefined));
  Object.assign(bounds, { to: 20 });
  expect(model[declarations].init).toMatchObject([{ set: { from: 0, to: 10 } }]);
});

it('validates deep predicates with shared subexpressions without recursive expansion', () => {
  const Build = Spec.define('Deep', Schema.Void, function* () {
    const n = yield* Spec.state('n', Schema.Natural);
    yield* Spec.init(Expr.eq(n, 0));
    let predicate = Expr.eq(n, 0);
    for (let i = 0; i < 10_000; i++) {
      predicate = Expr.or(predicate, predicate);
    }
    yield* Spec.invariant('Zero', predicate);
  });
  expect(Effect.runSync(Build(undefined))[declarations].invariants).toHaveLength(1);
});

it('rejects unknown fairness from JavaScript rather than assuming strong fairness', () => {
  const Build = Spec.define('Build', Schema.Void, function* () {
    const n = yield* Spec.state('n', Schema.Int);
    yield* Spec.init(Expr.eq(n, 0));
    const options = { updates: [Spec.set(n, 1)] };
    Object.assign(options, { fairness: 'none' });
    yield* Spec.action('Run', options);
  });
  expect(Effect.runSync(Effect.flip(Build(undefined)))).toMatchObject({
    _tag: 'InvalidModel',
    path: 'actions.Run.fairness',
  });
});
