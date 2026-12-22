import { expect, it } from 'vite-plus/test';

import { Schema, Spec } from '../../src/index.ts';
import { selectableField } from '../../src/model/builder.ts';
import type { Boundary } from '../../src/model/projection.ts';
import { canonical, makeScenario, parse, prepare, readHistory, scenarioId } from '../../src/testing/wire.ts';

it('canonicalizes by UTF-16 key order, including integer-like keys and ordinary __proto__ fields', () => {
  const json = '{"10":"\\n","2":false,"__proto__":null,"z":[2,1],"💳":0,"\ue000":true}';
  const data = parse(new TextEncoder().encode(json));
  expect(canonical(data)).toBe(json);
  expect(canonical({ z: [2, 1], '\ue000': true, '💳': -0, 2: false, 10: '\n', ['__proto__']: null })).toBe(json);
});

it('rejects lossy JSON before keys disappear or numbers round', () => {
  expect(() => parse(String.raw`{"x":[{"id":0,"\u0069d":1}]}`)).toThrow(/input.x.0.id: Duplicate key/u);
  for (const bad of [
    String.raw`"\udc00"`,
    '"\ud800"',
    '"\ud800\\udc00"',
    String.raw`{"\uffff":1}`,
    String.raw`"\x41"`,
    '"\n"',
    '[0,]',
    '{"x":1,}',
    '01',
    '1e-400',
    '1.00000000000000001',
    '-9007199254740992',
    'null[]',
    '\ufeff{}',
    new Uint8Array([34, 0xc0, 0x80, 34]),
  ]) {
    expect(() => parse(bad)).toThrow(Spec.InputError);
  }
});

it('never silently drops unsupported object data or executes a getter', () => {
  const cyclic: Array<object> = [];
  cyclic.push(cyclic);
  let calls = 0;
  const getter = {
    get value() {
      calls++;
      return 1;
    },
  };
  for (const payload of [
    getter,
    cyclic,
    new Date(),
    Array<number>(1),
    { [Symbol()]: true },
    { hidden: undefined },
    Object.defineProperty({}, 'hidden', { value: 1 }),
    1n,
    Number.NaN,
    0.5,
    '\udc00',
  ]) {
    expect(() => canonical({ payload })).toThrow(/input.payload/u);
  }
  expect(calls).toBe(0);
});

const Payment = Spec.define('Payment', {
  state: { count: Schema.natural() },
  rules: ({ count }) => [Spec.init(count.eq(0)), Spec.action('Pay', { updates: [Spec.set(count, count.add(1))] })],
});

async function client(payload: Schema.Validator): Promise<Boundary> {
  const built = await Spec.build(Payment());
  const projection = Spec.project(Payment, { commands: [{ name: 'Pay', payload }], observations: ['count'] });
  const count = selectableField(built, 'count');
  if (!count) {
    throw new Error('Expected count');
  }
  return {
    ...(await projection(built)),
    fields: new Map([['count', count]]),
    outcomes: { Pay: ['Respond', 'LostReply'] },
    payloads: ['Pay'],
    hidden: [],
    excluded: [],
    observeAt: 'outcome',
  };
}

const id = { instanceId: 'a'.repeat(64), projectionId: 'b'.repeat(64), revision: 'mapping/1' };
const command = { name: 'Pay', payload: '42' };
const scenario = makeScenario(id, [
  { command, control: 'lose' },
  { command, control: null },
]);
const first = { command, attempt: 1, outcome: 'LostReply', fired: 'lose', observed: { count: 1 } };
const last = { command, attempt: 2, outcome: 'Respond', fired: null, observed: { count: 2 } };
const history = {
  ...id,
  format: 'history/1',
  scenarioId: 'c68056a2a232d314cfc1e59a3403b896fdf8d2568521d1c06668ed0f48468f6f',
  initial: { count: 0 },
  attempts: [first, last],
};

it('stops waiting for an asynchronous payload decoder and never starts the next one after abort', async () => {
  const started = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<{ value: number }>();
  let calls = 0;
  const boundary = await client({
    '~standard': {
      version: 1,
      vendor: 'test',
      validate() {
        calls++;
        started.resolve();
        return pending.promise;
      },
    },
  });
  const controller = new AbortController();
  const reason = new Error('cancel payload');
  const result = prepare(scenario, id, boundary, controller.signal);
  await started.promise;
  controller.abort(reason);
  await expect(result).rejects.toBe(reason);
  pending.reject(new Error('late rejection'));
  expect(calls).toBe(1);
});

it('decodes each selected request once and correlates history against encoded inputs, not predicted values', async () => {
  let calls = 0;
  const boundary = await client({
    '~standard': {
      version: 1,
      vendor: 'test',
      validate(value) {
        calls++;
        return { value: Number(value) };
      },
    },
  });
  const plan = await prepare(new TextEncoder().encode(canonical(scenario)), id, boundary);
  expect(plan.commands).toEqual([
    { name: 'Pay', payload: 42 },
    { name: 'Pay', payload: 42 },
  ]);
  expect(plan.scenario).toEqual(scenario);
  expect(scenarioId(plan.scenario)).toBe(history.scenarioId);
  expect(scenarioId(makeScenario(id, scenario.steps.toReversed()))).not.toBe(history.scenarioId);
  expect(await readHistory(canonical(history), plan.scenario, boundary)).toEqual(history);
  expect(calls).toBe(2);
});

it('isolates the saved request from a mutating validator and an opaque transform result', async () => {
  const boundary = await client({
    '~standard': {
      version: 1,
      vendor: 'test',
      validate(value) {
        if (value && typeof value === 'object' && 'id' in value) {
          value.id = 'changed';
        }
        return { value: 42n };
      },
    },
  });
  const payload = { id: '42' };
  const input = makeScenario(id, [{ command: { name: 'Pay', payload }, control: null }]);
  const plan = await prepare(input, id, boundary);
  payload.id = 'also changed';
  expect(plan.scenario.steps[0]?.command.payload).toEqual({ id: '42' });
  expect(plan.commands[0]?.payload).toBe(42n);
});

it('identifies the observation when a number fails wire parsing before decoding', async () => {
  const boundary = await client(Schema.literals('42'));
  for (const input of [
    { ...history, initial: { count: 1.5 } },
    { ...history, attempts: [first, { ...last, observed: { count: 1.5 } }] },
  ]) {
    const index = input.initial.count === 1.5 ? 0 : 2;
    for (const data of [input, JSON.stringify(input)]) {
      await expect(readHistory(data, scenario, boundary)).rejects.toThrow(`count: History observation ${index}`);
    }
  }
});

it('reports malformed scenario and history fields at typed paths', async () => {
  const boundary = await client(Schema.literals('42'));
  for (const [patch, path] of [
    [{ format: 'scenario/2' }, ['format']],
    [{ revision: 'mapping/2' }, ['revision']],
    [{ instanceId: 'stale' }, ['instanceId']],
    [{ projectionId: 'stale' }, ['projectionId']],
    [{ steps: [] }, ['steps']],
    [{ steps: [{ command }] }, ['steps', 0, 'control']],
    [{ steps: [{ command, control: null, outcome: 'Respond' }] }, ['steps', 0, 'outcome']],
    [{ steps: [{ command: { name: 'Pay', payload: 42 }, control: null }] }, ['steps', 0, 'command', 'payload']],
    [{ steps: [{ command: { name: 'Pay', payload: 42n }, control: null }] }, ['steps', 0, 'command', 'payload']],
  ] as const) {
    await expect(prepare({ ...scenario, ...patch }, id, boundary)).rejects.toMatchObject({ issues: [{ path }] });
  }
  for (const [patch, path] of [
    [{ scenarioId: 'stale' }, ['scenarioId']],
    [{ initial: {} }, ['initial', 'count']],
    [{ initial: { count: -1 } }, ['initial', 'count']],
    [{ initial: { count: 'private' } }, ['initial', 'count']],
    [{ attempts: [first] }, ['attempts']],
    [{ attempts: [first, first] }, ['attempts', 1, 'attempt']],
    [{ attempts: [{ ...first, command: { name: 'Pay', payload: 42 } }, last] }, ['attempts', 0, 'command']],
    [{ attempts: [{ ...first, fired: null }, last] }, ['attempts', 0, 'fired']],
    [{ attempts: [first, { ...last, observed: {} }] }, ['attempts', 1, 'observed', 'count']],
    [{ attempts: [first, { ...last, observed: { count: 2_147_483_648 } }] }, ['attempts', 1, 'observed', 'count']],
    [{ attempts: [first, { ...last, outcome: 'Pay' }] }, ['attempts', 1, 'outcome']],
  ] as const) {
    await expect(readHistory({ ...history, ...patch }, scenario, boundary)).rejects.toMatchObject({
      issues: [{ path }],
    });
  }
  const atomic = { ...boundary, outcomes: { Pay: 'atomic' } } as const;
  const attempts = history.attempts.map(attempt => ({ ...attempt, outcome: 'Pay' }));
  expect((await readHistory({ ...history, attempts }, scenario, atomic)).attempts).toEqual(attempts);
  await expect(readHistory(history, scenario, atomic)).rejects.toThrow(/outcome/u);
});
