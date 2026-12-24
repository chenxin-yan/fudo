import { expect, expectTypeOf, it, vi } from 'vite-plus/test';

import { Schema, Spec } from '../../src/index.ts';
import type { Driver, RuntimeDriver } from '../../src/testing/driver.ts';
import { execute } from '../../src/testing/driver.ts';
import { mismatch } from '../../src/testing/mismatch.ts';
import type { Prepared } from '../../src/testing/types.ts';
import { scenarioId } from '../../src/testing/wire.ts';

const Store = Spec.define('Store', {
  state: { count: Schema.natural() },
  rules: ({ count }) => [
    Spec.init(count.eq(0)),
    Spec.action('Add', { updates: [Spec.set(count, count)] }),
    Spec.action('Saved', { updates: [Spec.set(count, count.add(1))] }),
    Spec.action('Interrupted', { updates: [Spec.set(count, count)] }),
    Spec.action('close', { updates: [Spec.set(count, 0)] }),
  ],
});

const decimal: Schema.Validator<string, number> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: value =>
      typeof value === 'string' ? { value: Number(value) } : { issues: [{ message: 'Expected string' }] },
  },
};
const Client = Spec.project(Store, {
  commands: [{ name: 'Add', payload: decimal }, 'close'],
  outcomes: { Add: ['Saved', 'Interrupted'], close: 'atomic' },
  observations: ['count'],
  observeAt: 'outcome',
  hidden: [],
  excluded: [],
});
type Adapter = Driver<typeof Client>;
type Session = Awaited<ReturnType<Adapter['setup']>>;

const scenario = {
  format: 'scenario/1',
  instanceId: 'a'.repeat(64),
  projectionId: 'b'.repeat(64),
  revision: 'store/1',
  steps: [
    { command: { name: 'Add', payload: '42' }, control: 'delay' },
    { command: { name: 'close' }, control: null },
  ],
} as const;

it('names the failed command and distinguishes labels from sequence separators', () => {
  const steps = [
    { command: { name: 'Send → Retry', payload: 'private' }, control: 'delay]\n' },
    { command: { name: 'Confirm' }, control: null },
  ];
  expect(mismatch(1, { ...scenario, steps }, 2)).toBe(
    String.raw`Case 1: Confirm mismatch at observation 2. Sequence: "Send → Retry" ["delay]\n"] → Confirm`,
  );
});

async function run(setup: RuntimeDriver['setup'], signal = new AbortController().signal) {
  const boundary = await Client();
  const plan: Prepared = {
    scenario,
    commands: await Promise.all(scenario.steps.map(step => boundary.decodeCommand(step.command))),
  };
  return execute({ setup }, plan, boundary, signal);
}

it('types wire choices, per-command arguments, outcomes and observations independently', () => {
  type Commands = Session['commands'];
  expectTypeOf<Adapter>().toExtend<RuntimeDriver>();
  expectTypeOf<Adapter['inputs']['Add'][number]>().toBeString();
  expectTypeOf<Omit<Adapter, 'inputs'>>().not.toExtend<Adapter>();
  expectTypeOf<{ Add: [number] }>().not.toExtend<Adapter['inputs']>();
  expectTypeOf<Parameters<Commands['Add']>[0]>().toBeNumber();
  expectTypeOf<Parameters<Commands['close']>>().toEqualTypeOf<[Parameters<Commands['Add']>[1]]>();
  expectTypeOf<Pick<Commands, 'Add'>>().not.toExtend<Commands>();
  expectTypeOf<() => 'close'>().not.toExtend<Commands['Add']>();
  expectTypeOf<() => Promise<'Saved'>>().not.toExtend<Commands['close']>();
  expectTypeOf<() => { count: string }>().not.toExtend<Session['observe']>();
});

it('keeps a fired delay independent from a normal reply and close independent from cleanup', async () => {
  const cleanup = vi.fn<Session['close']>();
  const observe = vi.fn<(completion: Parameters<Session['observe']>[0]) => void>();
  const signal = new AbortController().signal;
  const adapter = {
    revision: scenario.revision,
    inputs: { Add: ['42'] },
    controls: { delay: { command: 'Add', attempts: [1], aim: 'Interrupted' } },
    supportedControls: ['delay'],
    setup(options) {
      expect(options.signal).toBe(signal);
      const state = { count: 0 };
      return {
        commands: {
          async Add(id, context) {
            expect(id).toBe(42);
            expect(context.signal).toBe(signal);
            expect(context.control).toBe('delay');
            expect(context.attempt).toBe(1);
            context.fired();
            state.count++;
            return 'Saved' as const;
          },
          close(context) {
            expect(context.attempt).toBe(2);
            expect(context.control).toBeNull();
            state.count = 0;
            return 'close';
          },
        },
        observe(completion) {
          observe(completion);
          return state;
        },
        close: cleanup,
      };
    },
  } satisfies Adapter;
  const history = await run(adapter.setup, signal);
  expect(observe.mock.calls).toEqual([[null], [{ attempt: 1, outcome: 'Saved' }], [{ attempt: 2, outcome: 'close' }]]);
  expect(history).toEqual({
    format: 'history/1',
    revision: scenario.revision,
    instanceId: scenario.instanceId,
    projectionId: scenario.projectionId,
    scenarioId: scenarioId(scenario),
    initial: { count: 0 },
    attempts: [
      { attempt: 1, command: scenario.steps[0].command, fired: 'delay', outcome: 'Saved', observed: { count: 1 } },
      { attempt: 2, command: scenario.steps[1].command, fired: null, outcome: 'close', observed: { count: 0 } },
    ],
  });
  expect(cleanup).toHaveBeenCalledOnce();
});

function session() {
  return {
    commands: {
      Add: vi.fn<Session['commands']['Add']>((_, context) => {
        context.fired();
        return 'Saved';
      }),
      close: vi.fn<Session['commands']['close']>(() => 'close'),
    },
    observe: vi.fn<Session['observe']>(() => ({ count: 0 })),
    close: vi.fn<Session['close']>(),
  };
}

it('rejects a missed hook even if the handler reports the targeted interruption', async () => {
  const opened = session();
  opened.commands.Add.mockReturnValue('Interrupted');
  await expect(run(() => opened)).rejects.toThrow(/delay.*fired 0/);
  expect(opened.commands.close).not.toHaveBeenCalled();
  expect(opened.close).toHaveBeenCalledOnce();
});

it.each(['return', 'resolve'])('does not credit a hook queued after handler %s', async phase => {
  const opened = session();
  opened.commands.Add.mockImplementation((_, context) => {
    if (phase === 'return') {
      queueMicrotask(context.fired);
      return 'Saved';
    }
    const pending = Promise.withResolvers<'Saved'>();
    queueMicrotask(() => {
      pending.resolve('Saved');
      queueMicrotask(context.fired);
    });
    return pending.promise;
  });
  await expect(run(() => opened)).rejects.toThrow(/late control/i);
  expect(opened.observe).toHaveBeenCalledOnce();
  expect(opened.close).toHaveBeenCalledOnce();
});

it.each(['observe', 'invalid read', 'close'])('rejects a late hook recorded during %s', async phase => {
  const opened = session();
  let fire: (() => void) | undefined;
  opened.commands.Add.mockImplementation((_, context) => {
    context.fired();
    fire = context.fired;
    return 'Saved';
  });
  if (phase !== 'close') {
    opened.observe.mockImplementation(completion => {
      fire?.();
      return { count: completion && phase === 'invalid read' ? -1 : 0 };
    });
  } else {
    opened.close.mockImplementation(() => fire?.());
  }
  await expect(run(() => opened)).rejects.toThrow(/late control/i);
  expect(opened.close).toHaveBeenCalledOnce();
});

it('calls the selected handler, not a function property named call', async () => {
  const opened = session();
  const replacement = vi.fn<() => 'close'>(() => 'close');
  const close = Object.assign(opened.commands.close, { call: replacement });
  await run(() => ({ ...opened, commands: { ...opened.commands, close } }));
  expect(close).toHaveBeenCalledOnce();
  expect(replacement).not.toHaveBeenCalled();
});

it('never substitutes a handler via a changing inherited bind getter', async () => {
  const opened = session();
  let calls = 0;
  let reads = 0;
  function close() {
    calls++;
    return 'close' as const;
  }
  const prototype = Object.create(Function.prototype, {
    bind: { get: () => (++reads === 1 ? Function.prototype.bind : () => () => 'close') },
  });
  Object.setPrototypeOf(close, prototype);
  await run(() => ({ ...opened, commands: { ...opened.commands, close } }));
  expect(calls).toBe(1);
  expect(reads).toBeLessThanOrEqual(1);
});

it('does not dispatch inherited Object methods as commands', async () => {
  const boundary = await Client();
  const command = { name: 'valueOf' };
  const plan = { scenario: { ...scenario, steps: [{ command, control: null }] }, commands: [command] };
  await expect(execute({ setup: session }, plan, boundary, new AbortController().signal)).rejects.toThrow(
    'Missing command handler: valueOf',
  );
});

it.each([undefined, { finally: () => 'close' }])(
  'rejects invalid synchronous results from untyped handlers: %j',
  async result => {
    const opened = session();
    const commands = { ...opened.commands, close: () => result };
    // @ts-expect-error An untyped caller can supply a missing return or a non-Promise object.
    await expect(run(() => ({ ...opened, commands }))).rejects.toThrow(/close.*invalid outcome/);
    expect(opened.close).toHaveBeenCalledOnce();
  },
);

it('checks the actual returned outcome against this command, even from untyped handlers', async () => {
  const opened = session();
  await expect(run(() => ({ ...opened, commands: { ...opened.commands, close: () => 'Saved' } }))).rejects.toThrow(
    /close.*invalid outcome/,
  );
  expect(opened.observe).toHaveBeenCalledTimes(2);
  expect(opened.close).toHaveBeenCalledOnce();
});

it('rejects unexpected controls and preserves completed observations', async () => {
  const opened = session();
  opened.commands.close.mockImplementation(context => {
    context.fired();
    return 'close';
  });
  await expect(run(() => opened)).rejects.toMatchObject({
    message: expect.stringContaining('no control'),
    initial: { count: 0 },
    attempts: [{ attempt: 1, fired: 'delay' }],
  });
  expect(opened.close).toHaveBeenCalledOnce();
});

it.each(['threw', 'rejected'])('retains application and secondary teardown errors if a handler %s', async mode => {
  const opened = session();
  const application = new Error('offline');
  const cleanup = new Error('busy');
  opened.commands.Add.mockImplementation((_, context) => {
    context.fired();
    if (mode === 'threw') {
      throw application;
    }
    return Promise.reject(application);
  });
  opened.close.mockRejectedValue(cleanup);
  await expect(run(() => opened)).rejects.toMatchObject({
    message: expect.stringContaining(mode),
    cause: application,
    pending: { attempt: 1, control: 'delay', calls: 1 },
    cleanup: { cause: cleanup },
  });
  expect(opened.observe).toHaveBeenCalledOnce();
  expect(opened.close).toHaveBeenCalledOnce();
});

it('fails on cleanup alone and still retains the complete record', async () => {
  const opened = session();
  const cleanup = new Error('busy');
  opened.close.mockRejectedValue(cleanup);
  await expect(run(() => opened)).rejects.toMatchObject({
    cause: cleanup,
    attempts: [{ attempt: 1 }, { attempt: 2 }],
  });
  expect(opened.close).toHaveBeenCalledOnce();
});

it.each([-1, 2_147_483_648])('stops before the next command on an invalid count of %i', async count => {
  const opened = session();
  const cleanup = new Error('busy');
  opened.close.mockRejectedValue(cleanup);
  opened.observe.mockReturnValueOnce({ count: 0 }).mockReturnValueOnce({ count });
  const result = run(() => opened);
  await expect(result).rejects.toBeInstanceOf(Spec.InputError);
  await expect(result).rejects.toMatchObject({
    issues: [{ path: ['attempts', 0, 'observed', 'count'] }],
    cause: expect.any(Spec.InputError),
    initial: { count: 0 },
    attempts: [],
    pending: { attempt: 1, control: 'delay', calls: 1 },
    cleanup: { cause: cleanup },
  });
  expect(opened.commands.close).not.toHaveBeenCalled();
  expect(opened.close).toHaveBeenCalledOnce();
});

it('treats an exception from the observer as a driver failure even if it throws an InputError', async () => {
  const opened = session();
  const cause = new Spec.InputError([{ message: 'application error' }]);
  opened.observe.mockRejectedValue(cause);
  await expect(run(() => opened)).rejects.toMatchObject({
    _tag: 'DriverError',
    message: 'Observation 0 rejected',
    cause,
  });
  expect(opened.close).toHaveBeenCalledOnce();
});

it('leaves partial setup cleanup to the adapter and preserves the original error', async () => {
  const cause = new Error('connection failed');
  await expect(run(() => Promise.reject(cause))).rejects.toMatchObject({ cause, message: 'Setup rejected' });
});

it('stops before setup on cancellation and closes a session acquired during cancellation', async () => {
  const controller = new AbortController();
  const reason = new Error('stop');
  const opened = session();
  const setup = vi.fn<Adapter['setup']>(() => {
    controller.abort(reason);
    return Promise.resolve(opened);
  });
  await expect(run(setup, AbortSignal.abort(reason))).rejects.toBe(reason);
  expect(setup).not.toHaveBeenCalled();
  await expect(run(setup, controller.signal)).rejects.toBe(reason);
  expect(opened.observe).not.toHaveBeenCalled();
  expect(opened.close).toHaveBeenCalledOnce();
});

it('preserves the observed prefix on mid-handler cancellation', async () => {
  const controller = new AbortController();
  const reason = new Error('stop');
  const opened = session();
  opened.commands.close.mockImplementation(() => {
    controller.abort(reason);
    return 'close';
  });
  await expect(run(() => opened, controller.signal)).rejects.toMatchObject({
    cause: reason,
    initial: { count: 0 },
    attempts: [{ attempt: 1 }],
    pending: { attempt: 2 },
  });
  expect(opened.close).toHaveBeenCalledOnce();
});

it('awaits in-flight work and teardown after cancellation without losing either error', async () => {
  const controller = new AbortController();
  const reason = new Error('stop');
  const cleanup = new Error('busy');
  const opened = session();
  const started = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<'Saved'>();
  const closing = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  opened.commands.Add.mockImplementation(() => {
    started.resolve();
    return pending.promise;
  });
  opened.close.mockImplementation(() => {
    closing.resolve();
    return closed.promise;
  });
  const result = run(() => opened, controller.signal);
  await started.promise;
  controller.abort(reason);
  expect(opened.close).not.toHaveBeenCalled();
  pending.resolve('Saved');
  await closing.promise;
  closed.reject(cleanup);
  await expect(result).rejects.toMatchObject({ cause: reason, cleanup: { cause: cleanup } });
  expect(opened.observe).toHaveBeenCalledOnce();
  expect(opened.commands.close).not.toHaveBeenCalled();
  expect(opened.close).toHaveBeenCalledOnce();
});
