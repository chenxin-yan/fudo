import { Context, Effect, Schema, SchemaGetter, Unify } from 'effect';
import type { Checker } from 'fudokit';
import { Expr, Spec } from 'fudokit';
import { Tlc } from 'fudokit/checker/tlc';
import { expect, expectTypeOf, it } from 'vite-plus/test';

const Id = Schema.Natural.pipe(Schema.brand('RequestId'));
const encodedId = Schema.NumberFromString.pipe(Schema.decodeTo(Id));
class Enabled extends Context.Service<Enabled, boolean>()('test/Enabled') {}

const request = Effect.fn('request')(function* (id: typeof Id.Type) {
  if (!(yield* Enabled)) {
    return yield* Effect.fail('Disabled' as const);
  }
  const key = yield* Spec.state('key', Id);
  const phase = yield* Spec.state('phase', Schema.Literals(['ready', 'sent']));
  yield* Spec.init(Expr.eq(key, id));
  yield* Spec.init(Expr.eq(phase, 'ready'));
  yield* Spec.action('Expire', { updates: [Spec.set(phase, 'ready')] });
  return { key, phase };
});

const Submit = Spec.define('Submit', encodedId, function* (id) {
  const { key, phase } = yield* request(id);
  const send = yield* Spec.action('Send', { fairness: 'weak', updates: [Spec.set(phase, 'sent')] });
  const cancel = yield* Spec.action('Cancel', { updates: [Spec.set(phase, 'ready')] });
  return { commands: [{ action: send, payload: encodedId }, { action: cancel }], observations: [key, phase] };
});

const Retry = Spec.define('Retry', function* () {
  const { phase } = yield* request(Id.make(1));
  const resend = yield* Spec.action('Resend', { updates: [Spec.set(phase, 'sent')] });
  return { commands: [{ action: resend, payload: encodedId }], observations: [phase] };
});

type Dispatch<C extends { readonly name: string }> = { [Op in C as Op['name']]: (command: Op) => void };

it('carries only projected names and decoded types to case data, dispatch and observations', () => {
  type Command = Spec.Command<typeof Submit>;
  type Observation = Spec.Observation<typeof Submit>;
  expectTypeOf(Submit).parameter(0).toEqualTypeOf<string>();
  expectTypeOf<Effect.Error<ReturnType<typeof Submit>>>().toEqualTypeOf<
    'Disabled' | Spec.InvalidModel | Schema.SchemaError
  >();
  expectTypeOf<Command>().toEqualTypeOf<
    { readonly name: 'Send'; readonly payload: typeof Id.Type } | { readonly name: 'Cancel' }
  >();
  expectTypeOf<Observation>().toEqualTypeOf<{ readonly key: typeof Id.Type; readonly phase: 'ready' | 'sent' }>();
  const calls: Array<typeof Id.Type> = [];
  const handlers: Dispatch<Command> = {
    Send: command => calls.push(command.payload),
    Cancel: () => calls.pop(),
  };
  const model = Effect.runSync(Submit('3').pipe(Effect.provideService(Enabled, true)));
  expectTypeOf(Submit.name).toEqualTypeOf<'Submit'>();
  expectTypeOf(model.name).toEqualTypeOf<'Submit'>();
  expect(model.name).toBe(Submit.name);
  const command = Effect.runSync(model.decodeCommand({ name: 'Send', payload: '3' }));
  if (command.name === 'Send') {
    handlers.Send(command);
  }
  expect(calls).toEqual([3]);
  const observe = (key: typeof Id.Type): Observation => ({ key, phase: 'sent' });
  expect(Effect.runSync(model.decodeObservation({ key: 3, phase: 'sent' }))).toEqual(observe(Id.make(3)));
  expectTypeOf<{ name: 'Expire' }>().not.toExtend<Command>();
  expectTypeOf<{ name: 'Send' }>().not.toExtend<Command>();
  expectTypeOf<{ name: 'Send'; payload: number }>().not.toExtend<Command>();
  expectTypeOf<Pick<typeof handlers, 'Send'>>().not.toExtend<Dispatch<Command>>();
  expectTypeOf(handlers).not.toExtend<Dispatch<Spec.Command<typeof Retry>>>();
  expectTypeOf<{ phase: 'ready' }>().not.toExtend<Observation>();
  expectTypeOf<{ phase: 'redy'; key: typeof Id.Type }>().not.toExtend<Observation>();
  expectTypeOf<Spec.Observation<typeof Retry>>().toEqualTypeOf<{ readonly phase: 'ready' | 'sent' }>();
  expectTypeOf<Spec.Command<typeof Retry>['name']>().toEqualTypeOf<'Resend'>();
  expect(Effect.runSync(Effect.flip(model.decodeCommand({ name: 'Send', payload: '-1' }))).message).toContain(
    'payload',
  );
  expect(Effect.runSync(Effect.flip(model.decodeObservation({ phase: 'ready' }))).message).toContain('key');
});

it('preserves the guarantees of each report variant in the public types', () => {
  expectTypeOf<Extract<Spec.Report, { reason: 'schema' }>['property']>().toEqualTypeOf<'TypeOK'>();
  expectTypeOf<Extract<Spec.Report, { reason: 'invariant' }>['property']>().toEqualTypeOf<string>();
  expectTypeOf<Extract<Spec.Report, { reason: 'terminal-overlap' }>['property']>().toEqualTypeOf<'terminal'>();
  type Misses = Extract<Spec.Report, { _tag: 'Unreachable' }>['targets'];
  expectTypeOf<Misses>().toEqualTypeOf<readonly [string, ...Array<string>]>();
  expectTypeOf<Extract<Spec.Report, { reason: 'temporal' }>['property']>().toEqualTypeOf<string>();
});

it('requires an explicit provider without erasing projected builds or fragment services', () => {
  const program = Spec.check(Submit('3'));
  expectTypeOf<Effect.Services<typeof program>>().toEqualTypeOf<Checker | Enabled>();
  const supplied = program.pipe(Effect.provide(Tlc.layer({ java: 'java', jar: './tla2tools.jar' })));
  expectTypeOf<Effect.Services<typeof supplied>>().toEqualTypeOf<Enabled>();
  expectTypeOf<Effect.Error<typeof supplied>>().toEqualTypeOf<
    'Disabled' | Schema.SchemaError | Spec.InvalidModel | Spec.CheckerError
  >();
  expectTypeOf<Effect.Success<typeof supplied>>().toEqualTypeOf<Spec.Report>();
});

it('keeps fragment errors and services with or without an input', () => {
  expectTypeOf(Retry.name).toEqualTypeOf<'Retry'>();
  expectTypeOf<Effect.Success<ReturnType<typeof Retry>>['name']>().toEqualTypeOf<'Retry'>();
  expect(Retry.name).toBe('Retry');
  expect(Retry.inputSchema).toBe(Schema.Void);
  expectTypeOf(Retry).parameters.toEqualTypeOf<[]>();
  expectTypeOf<Effect.Services<ReturnType<typeof Retry>>>().toEqualTypeOf<Enabled>();
  expectTypeOf<Effect.Services<ReturnType<typeof Submit>>>().toEqualTypeOf<Enabled>();
  expectTypeOf<Effect.Error<ReturnType<typeof Retry>>>().toEqualTypeOf<
    'Disabled' | Spec.InvalidModel | Schema.SchemaError
  >();
  expect(Effect.runSync(Retry().pipe(Effect.provideService(Enabled, false), Effect.flip))).toBe('Disabled');
});

it('does not invent a literal name for a runtime string', () => {
  const name: string = 'Runtime';
  const build = Spec.define(name, function* () {
    const flag = yield* Spec.state('flag', Schema.Boolean);
    yield* Spec.init(Expr.eq(flag, false));
  });
  const model = Effect.runSync(build());
  expectTypeOf(build.name).toEqualTypeOf<string>();
  expectTypeOf(model.name).toEqualTypeOf<string>();
  expect(model.name).toBe(name);
});

it('rejects unexpected JavaScript arguments before running a no-input body', () => {
  let ran = false;
  const Switch = Spec.define('Switch', function* () {
    ran = true;
    const on = yield* Spec.state('on', Schema.Boolean);
    yield* Spec.init(Expr.eq(on, false));
  });
  const fromJavaScript: (...args: Array<unknown>) => ReturnType<typeof Switch> = Switch;
  for (const extra of [undefined, { limit: 10 }]) {
    expect(Effect.runSync(Effect.flip(fromJavaScript(extra)))).toMatchObject({ _tag: 'InvalidModel', path: 'input' });
  }
  expect(ran).toBe(false);
  expect(Effect.runSync(Switch()).name).toBe('Switch');
});

it('retains the fixed half of a conditional projection', () => {
  const Flags = Spec.define('Flags', Schema.Boolean, function* (enabled) {
    const on = yield* Spec.state('on', Schema.Boolean);
    yield* Spec.init(Expr.eq(on, false));
    const action = yield* Spec.action('Flip', { updates: [Spec.set(on, Expr.not(on))] });
    if (enabled) {
      return { commands: [{ action }], observations: [on] };
    }
    return { commands: [], observations: [on] };
  });
  expectTypeOf<Spec.Command<typeof Flags>>().toBeUnknown();
  expectTypeOf<Spec.Observation<typeof Flags>>().toEqualTypeOf<{ readonly on: boolean }>();
  expect(Effect.runSync(Flags(false).pipe(Effect.flatMap(model => model.decodeObservation({ on: true }))))).toEqual({
    on: true,
  });
});

it('does not promise a static payload when its presence depends on the build', () => {
  const Optional = Spec.define('Optional', Schema.Boolean, function* (optional) {
    const on = yield* Spec.state('on', Schema.Boolean);
    yield* Spec.init(Expr.eq(on, false));
    const action = yield* Spec.action('Start', { updates: [Spec.set(on, true)] });
    const command: { action: typeof action; payload?: typeof Schema.Natural } = optional
      ? { action }
      : { action, payload: Schema.Natural };
    return { commands: [command], observations: [on] };
  });
  const Variable = Spec.define('Variable', Schema.Boolean, function* (optional) {
    const on = yield* Spec.state('on', Schema.Boolean);
    yield* Spec.init(Expr.eq(on, false));
    const action = yield* Spec.action('Start', { updates: [Spec.set(on, true)] });
    const payload = optional ? Schema.optionalKey(Schema.String) : Schema.Number;
    return { commands: [{ action, payload }], observations: [on] };
  });
  expectTypeOf<Spec.Command<typeof Optional>>().toBeUnknown();
  expectTypeOf<Spec.Command<typeof Variable>>().toBeUnknown();
  for (const Build of [Optional, Variable]) {
    const optional = Effect.runSync(Unify.unify(Build(true)));
    expect(Effect.runSync(optional.decodeCommand({ name: 'Start' }))).toEqual({ name: 'Start' });
    const required = Effect.runSync(Unify.unify(Build(false)));
    expect(Effect.runSync(Effect.flip(required.decodeCommand({ name: 'Start' }))).message).toContain('payload');
  }
});

it('keeps payload decoding services separate from model construction', () => {
  const payload = Schema.Boolean.pipe(
    Schema.decode({
      decode: SchemaGetter.transformEffect((value: boolean) => Effect.map(Enabled, enabled => enabled && value)),
      encode: SchemaGetter.passthrough<boolean>(),
    }),
  );
  const Configure = Spec.define('Configure', function* () {
    const on = yield* Spec.state('on', Schema.Boolean);
    yield* Spec.init(Expr.eq(on, false));
    const action = yield* Spec.action('Set', { updates: [Spec.set(on, true)] });
    return { commands: [{ action, payload }], observations: [on] };
  });
  const model = Effect.runSync(Configure());
  const command = model.decodeCommand({ name: 'Set', payload: true });
  expectTypeOf<Effect.Services<typeof command>>().toEqualTypeOf<Enabled>();
  expect(Effect.runSync(command.pipe(Effect.provideService(Enabled, false)))).toEqual({ name: 'Set', payload: false });

  const Conditional = Spec.define('Conditional', Schema.Boolean, function* (flag) {
    const on = yield* Spec.state('on', Schema.Boolean);
    yield* Spec.init(Expr.eq(on, false));
    const action = yield* Spec.action('Set', { updates: [Spec.set(on, true)] });
    const binding = { action, ...(flag && { payload }) };
    return { commands: [binding], observations: [on] };
  });
  expectTypeOf<Spec.Command<typeof Conditional>>().toBeUnknown();
  expectTypeOf<Spec.Observation<typeof Conditional>>().toEqualTypeOf<{ readonly on: boolean }>();
  const withPayload = Effect.runSync(Conditional(true)).decodeCommand({ name: 'Set', payload: true });
  expectTypeOf<Effect.Services<typeof withPayload>>().toEqualTypeOf<Enabled>();
  expect(Effect.runSync(withPayload.pipe(Effect.provideService(Enabled, false)))).toEqual({
    name: 'Set',
    payload: false,
  });
  const plain = Effect.runSync(Conditional(false)).decodeCommand({ name: 'Set' });
  expect(Effect.runSync(plain.pipe(Effect.provideService(Enabled, false)))).toEqual({ name: 'Set' });
});

it('does not turn a single computed name into an index signature', () => {
  const Node = Spec.define('Node', Schema.Natural, function* (index) {
    const online = yield* Spec.state(`online${index}`, Schema.optionalKey(Schema.Boolean));
    yield* Spec.init(Expr.eq(online, false));
    const action = yield* Spec.action('Start' + index, { updates: [Spec.set(online, true)] });
    return { commands: [{ action }], observations: [online] };
  });
  expectTypeOf<Spec.Command<typeof Node>>().toBeUnknown();
  expectTypeOf<Spec.Observation<typeof Node>>().toBeUnknown();
  const model = Effect.runSync(Node(1));
  expect(Effect.runSync(Effect.flip(model.decodeObservation({}))).message).toContain('online1');
  expect(Effect.runSync(Effect.flip(model.decodeObservation({ online0: true }))).message).toContain('online0');
});

it('checks conditional and loop declarations against this build, not a guessed static key set', () => {
  const Nodes = Spec.define('Nodes', Schema.Natural, function* (size) {
    const online = yield* Spec.state('online', Schema.Boolean);
    yield* Spec.init(Expr.eq(online, false));
    const commands = [];
    for (let i = 0; i < size; i++) {
      const action = yield* Spec.action(`Start${i}`, { updates: [Spec.set(online, true)] });
      commands.push({ action });
    }
    return { commands, observations: size ? [online] : [] };
  });
  expectTypeOf<Spec.Command<typeof Nodes>>().toBeUnknown();
  expectTypeOf<Spec.Observation<typeof Nodes>>().toBeUnknown();
  const one = Effect.runSync(Nodes(1));
  expect(Effect.runSync(one.decodeCommand({ name: 'Start0' }))).toEqual({ name: 'Start0' });
  expect(Effect.runSync(Effect.flip(one.decodeCommand({ name: 'Start1' }))).message).toContain('name');
  expect(Effect.runSync(Effect.flip(one.decodeObservation({ online: 1 }))).message).toContain('online');
  const none = Effect.runSync(Nodes(0));
  expect(Effect.runSync(none.decodeObservation({}))).toEqual({});
  expect(Effect.runSync(Effect.flip(none.decodeObservation({ online: true }))).message).toContain('online');
});
