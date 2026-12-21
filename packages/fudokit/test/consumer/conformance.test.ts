import { Expr, Schema, Spec } from 'fudokit';
import { expect, expectTypeOf, it } from 'vite-plus/test';

const Reservation = Spec.define('Reservation', {
  state: { owner: Schema.literals('none', 'me', 'other') },
  rules: ({ owner }) => [
    Spec.init(Expr.eq(owner, 'none')),
    Spec.action('Reserve', { updates: [Spec.set(owner, 'me')] }),
    Spec.action('Held', { updates: [Spec.set(owner, 'me')] }),
    Spec.action('Confirm', { updates: [Spec.set(owner, 'me')] }),
    Spec.action('Expire', { updates: [Spec.set(owner, 'none')] }),
    Spec.action('TakeOther', { updates: [Spec.set(owner, 'other')] }),
    Spec.action('AdminCancel', { updates: [Spec.set(owner, 'none')] }),
  ],
});
const room: Schema.Validator<string, number> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: value => (value === '42' ? { value: Number(value) } : { issues: [{ message: 'Expected room 42' }] }),
  },
};
const mapping = {
  commands: [{ name: 'Reserve', payload: room }, 'Confirm'],
  observations: ['owner'],
  outcomes: { Reserve: ['Held'], Confirm: 'atomic' },
  hidden: ['Expire', 'TakeOther'],
  excluded: ['AdminCancel'],
  observeAt: 'after',
} as const;

export const Guest = Spec.project(Reservation, mapping);
function select<T extends { commands: ReadonlyArray<'Confirm'>; observations: ReadonlyArray<'owner'> }>(options: T) {
  return Spec.project(Reservation, options);
}
const Reader = select({ commands: [], observations: ['owner'] });

// Declaration emit must be able to name the results of both bind methods.
export const guest = Guest.bind(Reservation());
export const reader = Reader.bind(Reservation());

it('keeps the wire input, handler argument and bare command distinct', async () => {
  type Wire = Spec.Encoded<typeof Guest>;
  type Command = Spec.Command<typeof Guest>;
  expectTypeOf<Extract<Wire, { name: 'Reserve' }>['payload']>().toBeString();
  expectTypeOf<Extract<Command, { name: 'Reserve' }>['payload']>().toBeNumber();
  expectTypeOf<{ name: 'Confirm'; payload: string }>().not.toExtend<Wire>();
  expectTypeOf<{ name: 'Reserve' }>().not.toExtend<Command>();
  expectTypeOf<Spec.Outcomes<typeof Guest>>().toEqualTypeOf<typeof mapping.outcomes>();
  expectTypeOf<Spec.Observation<typeof Guest>>().toEqualTypeOf<{ readonly owner: 'none' | 'me' | 'other' }>();
  expectTypeOf(Reader).not.toExtend<Spec.Conformance>();

  const client = await guest;
  expect(client.payloads).toEqual(['Reserve']);
  expect(client.observeAt).toBe('after');
  await expect(client.decodeCommand({ name: 'Reserve', payload: '42' })).resolves.toEqual({
    name: 'Reserve',
    payload: 42,
  });
  await expect(client.decodeCommand({ name: 'Reserve', payload: '43' })).rejects.toThrow('room 42');
  await expect(client.decodeCommand({ name: 'Confirm', payload: undefined })).rejects.toThrow('payload');
  await expect(client.decodeCommand({ name: 'AdminCancel' })).rejects.toThrow('Unknown command');
  expect(await reader).not.toHaveProperty('outcomes');
});

it('checks a computed command and its non-atomic completion at binding', async () => {
  const Job = Spec.define('Job', {
    input: Schema.natural(),
    state: { busy: Schema.boolean() },
    rules: ({ busy }, id) => [
      Spec.init(Expr.eq(busy, false)),
      Spec.action('Start' + id, { updates: [Spec.set(busy, true)] }),
      Spec.action('Done', { updates: [Spec.set(busy, false)] }),
    ],
  });
  const worker = (id: number) => {
    const name = 'Start' + id;
    return Spec.project(Job, {
      commands: [name],
      observations: ['busy'],
      outcomes: { [name]: ['Done'] },
      hidden: [],
      excluded: [],
      observeAt: 'outcome',
    });
  };
  expect((await worker(1).bind(Job(1))).outcomes).toEqual({ Start1: ['Done'] });
  await expect(worker(2).bind(Job(1))).rejects.toThrow('Start2');
});

it('allows either participant to select one request from a union', async () => {
  const Link = Spec.define('Link', {
    state: { sent: Schema.boolean() },
    rules: ({ sent }) => [
      Spec.init(Expr.eq(sent, false)),
      Spec.action('Ping', { updates: [Spec.set(sent, true)] }),
      Spec.action('Pong', { updates: [Spec.set(sent, false)] }),
    ],
  });
  const participant = (command: 'Ping' | 'Pong') =>
    Spec.project(Link, {
      commands: [command],
      observations: ['sent'],
      outcomes: { [command]: [command === 'Ping' ? 'Pong' : 'Ping'] },
      hidden: [],
      excluded: [],
      observeAt: 'outcome',
    });
  type Name = 'Ping' | 'Pong';
  const ping = { Ping: ['Pong'] } as const;
  const pong = { Pong: ['Ping'] } as const;
  for (const command of ['Ping', 'Pong'] as const) {
    const options = {
      commands: [command],
      observations: ['sent'],
      hidden: [],
      excluded: [],
      observeAt: 'outcome',
    } as const;
    const outcomes = command === 'Ping' ? ping : pong;
    const alternate = Spec.project(Link, { ...options, outcomes });
    const optional: Partial<Record<Name, ReadonlyArray<Name>>> = outcomes;
    const partial = Spec.project(Link, { ...options, outcomes: optional });
    expect((await alternate.bind(Link())).outcomes).toEqual(outcomes);
    expect((await partial.bind(Link())).outcomes).toEqual(outcomes);
  }
  const invalid = (command: 'Ping' | 'Pong') => {
    const roles = { observations: ['sent'], hidden: [], excluded: [], observeAt: 'outcome' } as const;
    // @ts-expect-error Pong cannot be classified merely by appearing in the union.
    const partial = Spec.project(Link, { ...roles, commands: [command], outcomes: { Ping: 'atomic' } });
    const commands: Array<'Ping'> = ['Ping'];
    // @ts-expect-error Ping is a request by virtue of its explicit outcome entry.
    const overlap = Spec.project(Link, { ...roles, commands, outcomes: { Ping: ['Ping', 'Pong'] } });
    return { partial, overlap };
  };
  const { partial, overlap } = invalid('Ping');
  await expect(partial.bind(Link())).rejects.toThrow('Unclassified action');
  await expect(overlap.bind(Link())).rejects.toThrow('Duplicate classification');
  expect((await participant('Ping').bind(Link())).outcomes).toEqual({ Ping: ['Pong'] });
  expect((await participant('Pong').bind(Link())).outcomes).toEqual({ Pong: ['Ping'] });
});

it('checks literal names and fixed coverage both statically and for untyped callers', async () => {
  const mixed = (key: string) => {
    const outcomes = { Reserve: ['Reserve', 'Held'], [key]: 'atomic' } as const;
    // @ts-expect-error An index signature must not turn a literal request into a completion.
    return Spec.project(Reservation, { ...mapping, outcomes });
  };
  await expect(mixed('Confirm').bind(Reservation())).rejects.toThrow('Duplicate classification');
  // @ts-expect-error A renamed completion makes the old mapping stale.
  const stale = Spec.project(Reservation, { ...mapping, outcomes: { Reserve: ['Reserved'], Confirm: 'atomic' } });
  await expect(stale.bind(Reservation())).rejects.toThrow('Reserved');
  // @ts-expect-error Every selected command needs a completion or explicit atomic marker.
  const missing = Spec.project(Reservation, { ...mapping, outcomes: { Reserve: ['Held'] } });
  await expect(missing.bind(Reservation())).rejects.toThrow('Confirm');
  // @ts-expect-error Only the selected commands can own outcomes.
  const extra = Spec.project(Reservation, { ...mapping, outcomes: { ...mapping.outcomes, TakeOther: 'atomic' } });
  await expect(extra.bind(Reservation())).rejects.toThrow('TakeOther');
  // @ts-expect-error AdminCancel is always present, not implicitly hidden.
  const incomplete = Spec.project(Reservation, { ...mapping, excluded: [] });
  await expect(incomplete.bind(Reservation())).rejects.toThrow('AdminCancel');
  // @ts-expect-error A partial mapping must not silently fall back to decoder-only mode.
  expect(() => Spec.project(Reservation, { commands: ['Reserve'], observations: [], hidden: [] })).toThrow('observeAt');
});
