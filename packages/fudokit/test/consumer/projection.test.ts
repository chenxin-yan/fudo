import { Expr, Schema, Spec } from 'fudokit';
import { expect, expectTypeOf, it } from 'vite-plus/test';

const Store = Spec.fragment({
  state: { saved: Schema.natural() },
  rules: ({ saved }) => [Spec.init(Expr.eq(saved, 0)), Spec.action('Clear', { updates: [Spec.set(saved, 0)] })],
  expose: ({ saved }) => ({ count: Spec.read(saved), save: () => Spec.set(saved, Expr.add(saved, 1)) }),
});
const Job = Spec.define('Job', {
  state: { phase: Schema.literals('queued', 'running', 'done') },
  parts: () => ({ store: Store }),
  rules: ({ phase }, _, { store }) => [
    Spec.init(Expr.eq(phase, 'queued')),
    Spec.action('Start', { when: Expr.eq(phase, 'queued'), updates: [Spec.set(phase, 'running')] }),
    Spec.action('Finish', { when: Expr.eq(phase, 'running'), updates: [Spec.set(phase, 'done'), store.save()] }),
    Spec.terminal(Expr.eq(phase, 'done')),
    Spec.reachable('Finished', Expr.eq(phase, 'done')),
  ],
});
const Client = Spec.project(Job, { commands: [Spec.command('Start')], observations: ['phase'] });
const Inspector = Spec.project(Job, { commands: [], observations: ['phase', 'store.count'] });

it('selects two independent boundaries without exposing private fields or operations', async () => {
  type ClientCommand = Spec.Command<typeof Client>;
  type Public = Spec.Observation<typeof Client>;
  type Internal = Spec.Observation<typeof Inspector>;
  expectTypeOf<ClientCommand['name']>().toEqualTypeOf<'Start'>();
  expectTypeOf<Spec.Command<typeof Inspector>>().toBeNever();
  expectTypeOf<Public>().toEqualTypeOf<{ readonly phase: 'queued' | 'running' | 'done' }>();
  expectTypeOf<Public>().not.toExtend<Internal>();
  expectTypeOf<Internal['store.count']>().toBeNumber();
  expectTypeOf<Spec.StateOf<typeof Job>['store']['saved']>().toBeNumber();
  expectTypeOf<Spec.ActionOf<typeof Job>>().toEqualTypeOf<'Start' | 'Finish' | 'store.Clear'>();
  const state = await Spec.build(Job());
  const client = await Client.bind(state);
  const inspector = await Inspector.bind(state);
  await expect(client.decodeCommand({ name: 'Start' })).resolves.toEqual({ name: 'Start' });
  await expect(client.decodeCommand({ name: 'Finish' })).rejects.toBeInstanceOf(Spec.InputError);
  await expect(client.decodeCommand({ name: 'Start', payload: undefined })).rejects.toThrow('payload');
  await expect(inspector.decodeCommand({ name: 'Start' })).rejects.toThrow('name');
  const data = { phase: 'done', 'store.count': 1 };
  await expect(client.decodeObservation(data)).rejects.toThrow('store.count');
  await expect(inspector.decodeObservation(data)).resolves.toEqual(data);
  await expect(inspector.decodeObservation({ phase: 'done' })).rejects.toThrow('store.count');
  await expect(inspector.decodeObservation({ ...data, 'store.count': -1 })).rejects.toThrow('store.count');
  await expect(client.decodeObservation({ phase: 'don' })).rejects.toThrow('phase');
});

it('requires a matching model, not just a matching display name', async () => {
  // @ts-expect-error misspelled action
  const stale = Spec.project(Job, { commands: [Spec.command('Strat')], observations: [] });
  // @ts-expect-error a private action is not a root command
  const privateAction = Spec.project(Job, { commands: [Spec.command('store.Clear')], observations: [] });
  // @ts-expect-error private field, not the read alias
  const hidden = Spec.project(Job, { commands: [], observations: ['store.saved'] });
  // @ts-expect-error an operation is not an observation
  const update = Spec.project(Job, { commands: [], observations: ['store.save'] });
  await expect(stale.bind(Job())).rejects.toThrow('Strat');
  await expect(privateAction.bind(Job())).rejects.toThrow('store.Clear');
  await expect(hidden.bind(Job())).rejects.toThrow('store.saved');
  await expect(update.bind(Job())).rejects.toThrow('store.save');
  const Other = Spec.define('Job', {
    state: { phase: Schema.literals('queued') },
    rules: ({ phase }) => [Spec.init(Expr.eq(phase, 'queued'))],
  });
  // @ts-expect-error incompatible definitions
  await expect(Client.bind(Other())).rejects.toBeInstanceOf(Spec.InvalidModel);
  expect(() =>
    Spec.project(Job, { commands: [Spec.command('Start'), Spec.command('Start')], observations: [] }),
  ).toThrow('Start');
  expect(() => Spec.project(Job, { commands: [], observations: ['phase', 'phase'] })).toThrow('Duplicate');
});

type Dispatch<C extends { readonly name: string }> = { [B in C as B['name']]: (command: B) => void };
type Id = number & { readonly requestId: unique symbol };
function isId(value: number): value is Id {
  return Number.isSafeInteger(value) && value >= 0;
}
it('keeps async decoding at the command boundary and preserves a branded payload', async () => {
  let calls = 0;
  const payload: Schema.Validator<string, Id> = {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate: async raw => {
        calls++;
        const value = Number(raw);
        return typeof raw === 'string' && isId(value)
          ? { value }
          : { issues: [{ message: 'Expected decimal digits' }] };
      },
    },
  };
  const Api = Spec.project(Job, {
    commands: [Spec.command('Start', payload), Spec.command('Finish')],
    observations: [],
  });
  type Command = Spec.Command<typeof Api>;
  expectTypeOf<Extract<Command, { name: 'Start' }>['payload']>().toEqualTypeOf<Id>();
  expectTypeOf<{ name: 'Start' }>().not.toExtend<Command>();
  expectTypeOf<{ name: 'Start'; payload: number }>().not.toExtend<Command>();
  expectTypeOf<{ name: 'Finish'; payload: Id }>().not.toExtend<Command>();
  expectTypeOf<Pick<Dispatch<Command>, 'Start'>>().not.toExtend<Dispatch<Command>>();
  const api = await Api.bind(Job());
  expect(calls).toBe(0);
  await expect(api.decodeCommand({ name: 'Start', payload: '3' })).resolves.toEqual({ name: 'Start', payload: 3 });
  expect(calls).toBe(1);
  await expect(api.decodeCommand({ name: 'Start' })).rejects.toThrow('payload');
  await expect(api.decodeCommand({ name: 'Start', payload: 'no' })).rejects.toMatchObject({
    issues: [{ path: ['payload'] }],
  });
  await expect(api.decodeCommand({ name: 'Finish', unexpected: true })).rejects.toThrow('unexpected');
  await expect(api.decodeObservation({ phase: 'done' })).rejects.toThrow('phase');
  await expect(api.decodeObservation({})).resolves.toEqual({});
});

it('preserves non-enumerable issue messages and does not assimilate thenable payloads', async () => {
  const id = Promise.resolve(5);
  const payload: Schema.Validator<string, Promise<number>> = {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate: value => (value === 'valid' ? { value: id } : { issues: [new Error('Bad ID')] }),
    },
  };
  const Api = Spec.project(Job, { commands: [Spec.command('Start', payload)], observations: [] });
  const client = await Api.bind(Job());
  const command = await client.decodeCommand({ name: 'Start', payload: 'valid' });
  expectTypeOf(command.payload).toEqualTypeOf<Promise<number>>();
  expect(command.payload).toBe(id);
  await expect(client.decodeCommand({ name: 'Start', payload: 'wrong' })).rejects.toThrow('payload: Bad ID');
});

it('requires narrowing when choosing between a fixed and an empty projection', async () => {
  const empty = Spec.project(Job, { commands: [Spec.command('Start')], observations: [] });
  const select = (show: boolean) => (show ? Client : empty);
  const obs = await (await select(false).bind(Job())).decodeObservation({});
  expectTypeOf(obs.phase).toEqualTypeOf<'queued' | 'running' | 'done' | undefined>();
  expect(obs.phase).toBeUndefined();
});

it('distinguishes a selected constructor field from the inherited Object constructor', async () => {
  const Model = Spec.define('Property', {
    state: { constructor: Schema.literals('open', 'closed'), phase: Schema.boolean() },
    rules: ({ constructor: status, phase }) => [Spec.init(Expr.eq(status, 'open')), Spec.init(Expr.eq(phase, true))],
  });
  const selected = Spec.project(Model, { commands: [], observations: ['constructor'] });
  const empty = Spec.project(Model, { commands: [], observations: [] });
  const choose = (enabled: boolean) => (enabled ? selected : empty);
  const obs = await (await choose(false).bind(Model())).decodeObservation({});
  expectTypeOf(obs.constructor).not.toExtend<string | undefined>();
  expect(Object.hasOwn(obs, 'constructor')).toBe(false);
  expect(typeof obs.constructor).toBe('function');
  const present = await (await choose(true).bind(Model())).decodeObservation({ constructor: 'open' });
  expectTypeOf<'open' | 'closed'>().toExtend<typeof present.constructor>();
  expect(typeof present.constructor).toBe('string');
  const value = await (await selected.bind(Model())).decodeObservation({ constructor: 'open' });
  expect(value.constructor.toUpperCase()).toBe('OPEN');

  const both = Spec.project(Model, { commands: [], observations: ['phase', 'constructor'] });
  const phaseOnly = Spec.project(Model, { commands: [], observations: ['phase'] });
  const withSharedField = (enabled: boolean) => (enabled ? both : phaseOnly);
  const full = await (
    await withSharedField(true).bind(Model())
  ).decodeObservation({ phase: true, constructor: 'open' });
  const partial = await (await withSharedField(false).bind(Model())).decodeObservation({ phase: true });
  expectTypeOf(full.phase).toBeBoolean();
  expectTypeOf(full.constructor).toEqualTypeOf<typeof Object.prototype.constructor | 'open' | 'closed'>();
  expect(full.constructor).toBe('open');
  expect(partial.constructor).toBe(Object);
});

it('keeps inherited legacy methods distinct from selected scalar values', async () => {
  const Model = Spec.define('Legacy', {
    state: { __lookupGetter__: Schema.literals('open', 'closed') },
    rules: ({ __lookupGetter__: phase }) => [Spec.init(Expr.eq(phase, 'open'))],
  });
  const selected = Spec.project(Model, { commands: [], observations: ['__lookupGetter__'] });
  const empty = Spec.project(Model, { commands: [], observations: [] });
  const choose = (enabled: boolean) => (enabled ? selected : empty);
  const absent = await (await choose(false).bind(Model())).decodeObservation({});
  expectTypeOf(absent.__lookupGetter__).not.toExtend<string | undefined>();
  expect(Object.hasOwn(absent, '__lookupGetter__')).toBe(false);
  const value = await (await selected.bind(Model())).decodeObservation({ __lookupGetter__: 'open' });
  expect(value.__lookupGetter__.toUpperCase()).toBe('OPEN');
});

it('rejects selecting the same underlying field via two different read aliases', async () => {
  const Part = Spec.fragment({
    state: { n: Schema.natural() },
    rules: ({ n }) => [Spec.init(Expr.eq(n, 0))],
    expose: ({ n }) => ({ a: Spec.read(n), b: Spec.read(n) }),
  });
  const Model = Spec.define('Alias', { state: {}, parts: () => ({ store: Part }), rules: () => [] });
  const Both = Spec.project(Model, { commands: [], observations: ['store.a', 'store.b'] });
  await expect(Both.bind(Model())).rejects.toThrow('store.b');
});

it('reads actual command and observation values when a getter shadows call', async () => {
  const client = await Client.bind(Job());
  const name = Object.assign(() => 'Finish', { call: () => 'Start' });
  const phase = Object.assign(() => 'queued', { call: () => 'done' });
  await expect(client.decodeCommand(Object.defineProperty({}, 'name', { get: name }))).rejects.toThrow('name');
  await expect(client.decodeObservation(Object.defineProperty({}, 'phase', { get: phase }))).resolves.toEqual({
    phase: 'queued',
  });
});

it('reads a command name once and keeps paths when accessors throw', async () => {
  const client = await Client.bind(Job());
  let reads = 0;
  await expect(
    client.decodeCommand({
      get name() {
        reads++;
        return 'Start';
      },
    }),
  ).resolves.toEqual({ name: 'Start' });
  expect(reads).toBe(1);
  await expect(
    client.decodeCommand({
      get name() {
        throw new Error('bad');
      },
    }),
  ).rejects.toMatchObject({ _tag: 'InputError', issues: [{ path: ['name'] }] });
  await expect(
    client.decodeObservation({
      get phase() {
        throw new Error('bad');
      },
    }),
  ).rejects.toMatchObject({ _tag: 'InputError', issues: [{ path: ['phase'] }] });
});

it('uses string identities for numeric field and mount keys', async () => {
  const Part = Spec.fragment({
    state: { n: Schema.natural() },
    rules: ({ n }) => [Spec.init(Expr.eq(n, 0))],
    expose: ({ n }) => ({ 0: Spec.read(n) }),
  });
  const Model = Spec.define('Numbers', {
    state: { 1: Schema.boolean() },
    parts: () => ({ 2: Part }),
    rules: state => [Spec.init(Expr.eq(state[1], false))],
  });
  const View = Spec.project(Model, { commands: [], observations: ['1', '2.0'] });
  const obs = await (await View.bind(Model())).decodeObservation({ '1': false, '2.0': 5 });
  expectTypeOf(obs['2.0']).toBeNumber();
  expect(obs).toEqual({ '1': false, '2.0': 5 });
});

it('does not promise a conditional action or observation', async () => {
  const Switch = Spec.define('Switch', {
    input: Schema.boolean(),
    state: { on: Schema.boolean() },
    rules: ({ on }, enabled) => {
      const init = Spec.init(Expr.eq(on, false));
      const flip = Spec.action('Flip', { updates: [Spec.set(on, Expr.not(on))] });
      if (enabled) {
        return [init, flip];
      }
      return [init];
    },
  });
  // @ts-expect-error Flip can be absent; still validate untyped callers at binding
  const choose = Spec.project(Switch, { commands: [Spec.command('Flip')], observations: ['on'] });
  await expect(choose.bind(Switch(false))).rejects.toThrow('Flip');
  await expect((await choose.bind(Switch(true))).decodeCommand({ name: 'Flip' })).resolves.toEqual({ name: 'Flip' });
  const maybe = (flag: boolean) =>
    Spec.project(Job, {
      commands: [flag ? Spec.command('Start', Schema.natural()) : Spec.command('Start')],
      observations: flag ? ['phase'] : [],
    });
  type Possible = Spec.Command<ReturnType<typeof maybe>>;
  expectTypeOf<{ name: 'Start' }>().toExtend<Possible>();
  expectTypeOf<{ name: 'Start'; payload: number }>().toExtend<Possible>();
  expectTypeOf<{ name: 'Start'; payload: string }>().not.toExtend<Possible>();
  expectTypeOf<Spec.Observation<ReturnType<typeof maybe>>>().toBeUnknown();
  const empty = await (await maybe(false).bind(Job())).decodeObservation({});
  // @ts-expect-error The empty branch has no phase. Narrow before reading it.
  expect(empty.phase).toBeUndefined();
  await expect((await maybe(true).bind(Job())).decodeCommand({ name: 'Start' })).rejects.toThrow('payload');
  await expect((await maybe(false).bind(Job())).decodeCommand({ name: 'Start' })).resolves.toEqual({ name: 'Start' });
});
