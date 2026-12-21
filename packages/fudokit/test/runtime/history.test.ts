import { expect, it } from 'vite-plus/test';

import { Expr, Schema, Spec } from '../../src/index.ts';
import { modelOf } from '../../src/model/builder.ts';
import { validateHistory } from '../../src/testing/history.ts';
import type { History, Observation, Request } from '../../src/testing/types.ts';
import { conformance } from './providers.ts';

// At this seam the wire reader has already correlated each attempt to its scenario.
function history(initial: Observation, ...steps: Array<[Request, string, Observation]>): History {
  return {
    format: 'history/1',
    instanceId: 'instance',
    projectionId: 'projection',
    revision: '1',
    scenarioId: 'scenario',
    initial,
    attempts: steps.map(([command, outcome, observed], i) => ({
      attempt: i + 1,
      command,
      outcome,
      observed,
      fired: null,
    })),
  };
}

const Gate = Spec.define('Gate', {
  input: Schema.boolean(),
  state: { open: Schema.boolean(), primed: Schema.boolean() },
  rules: ({ open, primed }, empty) => [
    Spec.init(Expr.eq(open, false)),
    Spec.init(Expr.eq(primed, false)),
    Spec.action('Prime', { when: Expr.not(open), updates: [Spec.set(primed, true)] }),
    Spec.action('Open', { updates: [Spec.set(open, true)] }),
    Spec.action('Use', { when: Expr.and(open, primed), updates: [Spec.set(primed, false)] }),
    ...(empty ? [Spec.init(open)] : []),
  ],
});
const gate = Spec.project(Gate, {
  commands: ['Open', 'Use'],
  outcomes: { Open: 'atomic', Use: 'atomic' },
  observations: ['open'],
  hidden: ['Prime'],
  excluded: [],
  observeAt: 'outcome',
});

const Reservation = Spec.define('Reservation', {
  input: Schema.boolean(),
  state: {
    phase: Schema.literals('idle', 'reserving', 'held', 'confirming', 'done'),
    owner: Schema.literals('free', 'mine', 'other'),
  },
  rules: ({ phase, owner }, expiry) => {
    const free = Expr.eq(owner, 'free');
    const mine = Expr.eq(owner, 'mine');
    const reserving = Expr.eq(phase, 'reserving');
    const held = Expr.eq(phase, 'held');
    const confirming = Expr.eq(phase, 'confirming');
    const finish = [Spec.set(phase, 'done')];
    return [
      Spec.init(Expr.eq(phase, 'idle')),
      Spec.init(free),
      Spec.action('Reserve', { when: Expr.eq(phase, 'idle'), updates: [Spec.set(phase, 'reserving')] }),
      Spec.action('Held', {
        when: Expr.and(reserving, free),
        updates: [Spec.set(phase, 'held'), Spec.set(owner, 'mine')],
      }),
      Spec.action('Rejected', { when: Expr.and(reserving, Expr.not(free)), updates: finish }),
      Spec.action('Confirm', { when: held, updates: [Spec.set(phase, 'confirming')] }),
      Spec.action('Booked', { when: Expr.and(confirming, mine), updates: finish }),
      Spec.action('Denied', { when: Expr.and(confirming, Expr.not(mine)), updates: finish }),
      Spec.action('Expire', { when: expiry ? held : Expr.gt(0, 1), updates: [Spec.set(owner, 'free')] }),
      Spec.action('TakeOther', { when: Expr.and(free, Expr.not(confirming)), updates: [Spec.set(owner, 'other')] }),
      Spec.action('AdminCancel', { when: held, updates: [Spec.set(owner, 'free')] }),
      Spec.terminal(Expr.and(Expr.eq(phase, 'done'), Expr.not(free))),
    ];
  },
});

async function reservation(expiry: boolean, observeAt: 'outcome' | 'after' = 'outcome') {
  const model = await Spec.build(Reservation(expiry));
  const boundary = await Spec.project(Reservation, {
    commands: [{ name: 'Reserve', payload: Schema.literals('A') }, 'Confirm'],
    outcomes: { Reserve: ['Held', 'Rejected'], Confirm: ['Booked', 'Denied'] },
    observations: ['owner'],
    hidden: ['Expire', 'TakeOther'],
    excluded: ['AdminCancel'],
    observeAt,
  }).bind(model);
  return (record: History, run: Spec.RunOptions) => validateHistory(modelOf(model), boundary, record, run);
}

const reserve = { name: 'Reserve', payload: 'A' };
const confirm = { name: 'Confirm' };
const free = { owner: 'free' };
const mine = { owner: 'mine' };
const other = { owner: 'other' };
const denial = history(free, [reserve, 'Held', mine], [confirm, 'Denied', other]);

conformance('history', (_, checker) => {
  it('does not confuse a wrong first read with an empty Init or allow hidden work before it', async () => {
    const validate = await reservation(true);
    const result = await validate(history(other, [reserve, 'Rejected', other]), { checker });
    expect(result).toMatchObject({
      _tag: 'Mismatch',
      index: 0,
      observed: other,
      localization: 1,
      full: { _tag: 'Passed', initialStates: 1 },
      diagnostics: [{ through: 'observation', index: 0, result: { _tag: 'Passed', initialStates: 1 } }],
    });
    const empty = await Spec.build(Gate(true));
    await expect(
      validateHistory(modelOf(empty), await gate.bind(empty), history({ open: false }), { checker }),
    ).rejects.toBeInstanceOf(Spec.InvalidModel);
  });

  it('can choose a different hidden prefix and must consume even an unchanged atomic command', async () => {
    const built = await Spec.build(Gate(false));
    const boundary = await gate.bind(built);
    const validate = (record: History) => validateHistory(modelOf(built), boundary, record, { checker });
    const open: [Request, string, Observation] = [{ name: 'Open' }, 'Open', { open: true }];
    const use: [Request, string, Observation] = [{ name: 'Use' }, 'Use', { open: true }];
    const initial = { open: false };
    const start = { state: { open: false, primed: false } };
    const end = { open: true, primed: false };
    expect(await validate(history(initial, open))).toMatchObject({ witness: [start, { action: 'Open', state: end }] });
    const long = await validate(history(initial, open, use));
    if (long._tag !== 'Matched') {
      throw new Error('Expected a history witness');
    }
    expect(long.witness).toEqual([
      start,
      { action: 'Prime', state: { open: false, primed: true } },
      { action: 'Open', state: { open: true, primed: true } },
      { action: 'Use', state: end },
    ]);
    expect(await validate(history(initial, open, use, use))).toMatchObject({ _tag: 'Unavailable', index: 3 });
  });

  it('permits expiry and a competitor between attempts but never substitutes an excluded cancellation', async () => {
    const enabled = await reservation(true);
    expect(await enabled(denial, { checker })).toMatchObject({
      _tag: 'Matched',
      localization: 0,
      witness: [
        { state: free },
        { action: 'Reserve' },
        { action: 'Held' },
        { action: 'Expire' },
        { action: 'TakeOther' },
        { action: 'Confirm' },
        { action: 'Denied', state: other },
      ],
    });
    const disabled = await reservation(false);
    expect(await disabled(denial, { checker })).toMatchObject({
      _tag: 'Mismatch',
      index: 2,
      localization: 2,
      observed: other,
      previous: [{ state: free }, { action: 'Reserve' }, { action: 'Held', state: mine }],
      diagnostics: [
        { through: 'observation', index: 1, result: { _tag: 'Witness' } },
        { through: 'request', index: 2, result: { _tag: 'Witness' } },
      ],
    });
  });

  it('allows the same delayed read after Held only at the declared timing', async () => {
    const record = history(free, [reserve, 'Held', other]);
    const immediate = await reservation(true);
    const later = await reservation(true, 'after');
    expect(await immediate(record, { checker })).toMatchObject({ _tag: 'Mismatch', index: 1 });
    expect(await later(record, { checker })).toMatchObject({
      _tag: 'Matched',
      witness: [
        { state: free },
        { action: 'Reserve' },
        { action: 'Held', state: mine },
        { action: 'Expire' },
        { action: 'TakeOther', state: other },
      ],
    });
  });

  it('distinguishes a legal rejection disabling Confirm from a legal Confirm with a wrong outcome', async () => {
    const validate = await reservation(false);
    const rejected = history(free, [reserve, 'Rejected', other], [confirm, 'Denied', other]);
    expect(await validate(rejected, { checker })).toMatchObject({
      _tag: 'Unavailable',
      index: 2,
      reason: 'request',
      diagnostics: [{ result: { _tag: 'Witness' } }, { through: 'request', result: { _tag: 'Passed' } }],
    });
    const incorrect = history(free, [reserve, 'Held', mine], [confirm, 'Denied', mine]);
    expect(await validate(incorrect, { checker })).toMatchObject({ _tag: 'Mismatch', index: 2 });
  });

  it.each(['observation 2', 'observation 1', 'request 2'])(
    'does not invent an index after a timeout at %s',
    async target => {
      const validate = await reservation(false);
      const calls: Array<string> = [];
      const signal = new AbortController().signal;
      const result = await validate(denial, {
        signal,
        timeoutMs: 10_000,
        checker: {
          run(artifacts, options) {
            expect(options.signal).toBe(signal);
            expect(options.timeoutMs).toBe(10_000);
            const name = artifacts.names.invariants.NoWitness ?? '';
            calls.push(name);
            return checker.run(artifacts, name === target ? { ...options, timeoutMs: 1 } : options);
          },
        },
      });
      expect(calls.at(-1)).toBe(target);
      expect(result).toMatchObject({
        _tag: 'Inconclusive',
        localization: calls.length - 1,
        stop: { reason: 'timeout' },
        full: { _tag: calls.length === 1 ? 'Inconclusive' : 'Passed' },
      });
      expect(result).not.toHaveProperty('index');
    },
  );
});
