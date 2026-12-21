import { expect, it } from 'vite-plus/test';

import { Expr, Schema, Spec } from '../../src/index.ts';
import { build, modelOf } from '../../src/model/builder.ts';
import type { Boundary } from '../../src/model/projection.ts';
import { generateCases } from '../../src/testing/generate.ts';
import { modelEvidence } from '../../src/testing/model-evidence.ts';
import { checkModel } from '../../src/verification/check.ts';
import { conformance } from './providers.ts';

const Pick = Spec.define('Pick', {
  state: { picked: Schema.boolean() },
  rules: ({ picked }) => [
    Spec.init(Expr.eq(picked, false)),
    Spec.action('Pick', { updates: [Spec.set(picked, true)] }),
    Spec.reachable('Initial', Expr.not(picked)),
    Spec.reachable('Picked', picked),
  ],
});

const atomic: Boundary = {
  outcomes: { Pick: 'atomic' },
  payloads: ['Pick'],
  hidden: [],
  excluded: [],
  fields: new Map(),
  observeAt: 'outcome',
  async decodeCommand() {
    throw new Error('Generation cannot run a decoder');
  },
  async decodeObservation() {
    throw new Error('Generation cannot run a decoder');
  },
};

const Replica = Spec.fragment({
  state: { ready: Schema.boolean() },
  rules: ({ ready }) => [Spec.init(Expr.eq(ready, false)), Spec.action('Start', { updates: [Spec.set(ready, true)] })],
  expose: ({ ready }) => ({ ready: Spec.read(ready) }),
});

const Send = Spec.define('Send', {
  input: Schema.boolean(),
  state: { pending: Schema.boolean() },
  parts: () => ({ nodes: Spec.each(2, Replica) }),
  rules: ({ pending }, canFail, { nodes }) => [
    Spec.init(Expr.eq(pending, false)),
    Spec.action('Send', { when: Expr.not(pending), updates: [Spec.set(pending, true)] }),
    Spec.action('Fail', { when: Expr.and(pending, canFail), updates: [Spec.set(pending, false)] }),
    Spec.action('Done', { when: Expr.and(pending, nodes[1]!.ready), updates: [Spec.set(pending, false)] }),
  ],
});

const sender: Boundary = {
  ...atomic,
  outcomes: { Send: ['Fail', 'Done'] },
  payloads: [],
  hidden: ['nodes[1].Start'],
  excluded: ['nodes[0].Start'],
};
const fault = { command: 'Send', attempts: [1], aim: 'Fail', required: false };
const driver = { revision: '1', controls: { fail: fault }, supportedControls: ['fail'] };
const bounds = { maxCommands: 2, maxCases: 3, endOn: ['Done'] };

conformance('bounded case generation', (_, checker) => {
  it('reuses a compatible named witness and enumerates wire choices and repeats even at the exact cap', async () => {
    const model = modelOf(await build(Pick()));
    const { reachability } = await checkModel(model, { checker });
    const result = await generateCases(
      model,
      atomic,
      { revision: '1', inputs: { Pick: ['b', 'a', 'a'] } },
      { maxCommands: 2, maxCases: 6 },
      { checker },
      reachability,
    );
    expect(result._tag).toBe('Complete');
    expect(result.seeds).toEqual([
      { target: 'Picked', sequence: [{ command: { name: 'Pick', payload: 'b' }, control: null }] },
    ]);
    expect(result.sequences.map(steps => steps.map(step => step.command.payload))).toEqual([
      ['a'],
      ['b'],
      ['a', 'a'],
      ['a', 'b'],
      ['b', 'a'],
      ['b', 'b'],
    ]);
    expect(result.searches).toHaveLength(6);
    expect(result.searches.at(-1)?._tag).toBe('Passed');
  });

  it('retains hidden scope in model evidence and applies control positions and endOn to completed attempts', async () => {
    const built = await build(Send(true));
    const model = modelOf(built);
    const result = await generateCases(model, sender, driver, bounds, { checker }, []);
    for (const run of result.searches.filter(r => r._tag === 'Witness')) {
      expect(run.trace[0].state).toEqual({ pending: false, nodes: [{ ready: false }, { ready: false }] });
      expect(modelEvidence(built, { witness: run.trace }).paths).toContainEqual(['nodes', 1, 'ready']);
    }
    expect(result._tag).toBe('Complete');
    const send = { command: { name: 'Send' }, control: null };
    expect(result.sequences).toEqual([[send], [{ ...send, control: 'fail' }, send], [send, send]]);
    expect(result.searches).toHaveLength(4);
    const paths = result.searches.flatMap(query =>
      query._tag === 'Witness' ? [query.trace.map(step => step.action)] : [],
    );
    for (const path of paths) {
      expect(path).toContain('nodes[1].Start');
      expect(path).not.toContain('nodes[0].Start');
      expect(path.at(-1)).toBe('Done');
    }
    expect(paths.some(path => path.includes('Fail'))).toBe(true);
  });

  it.each([1, 2])('permits the aimed outcome without the control outside attempt %i', async attempt => {
    const Room = Spec.define('Room', {
      state: { asking: Schema.boolean(), taken: Schema.boolean() },
      rules: ({ asking, taken }) => [
        Spec.init(Expr.eq(asking, false)),
        Spec.init(Expr.eq(taken, attempt === 2)),
        Spec.action('Reserve', { when: Expr.not(asking), updates: [Spec.set(asking, true)] }),
        Spec.action('Held', { when: Expr.and(asking, Expr.not(taken)), updates: [Spec.set(asking, false)] }),
        Spec.action('Rejected', { when: Expr.and(asking, taken), updates: [Spec.set(asking, false)] }),
        Spec.action('Compete', { when: Expr.not(taken), updates: [Spec.set(taken, true)] }),
      ],
    });
    const built = await build(Room());
    const boundary = await Spec.project(Room, {
      commands: ['Reserve'],
      observations: ['taken'],
      outcomes: { Reserve: ['Held', 'Rejected'] },
      hidden: ['Compete'],
      excluded: [],
      observeAt: 'outcome',
    }).bind(built);
    const caps = {
      revision: '1',
      supportedControls: ['compete'],
      controls: { compete: { command: 'Reserve', attempts: [attempt], aim: 'Rejected' } },
    };
    const result = await generateCases(
      modelOf(built),
      boundary,
      caps,
      { maxCommands: 2, maxCases: 8 },
      { checker },
      [],
    );
    expect(result._tag).toBe('Complete');
    expect(result.controls[0]?.reachable).toBe(true);
    const inputs = result.sequences.map(s => s.map(c => c.control));
    expect(inputs).toEqual(
      attempt === 1
        ? [['compete'], [null], ['compete', null], [null, null]]
        : [[null], [null, 'compete'], [null, null]],
    );
  });

  it('distinguishes an optional proven miss from an enabled path with no hook', async () => {
    const missing = { ...driver, supportedControls: [] };
    const disabled = await generateCases(modelOf(await build(Send(false))), sender, missing, bounds, { checker }, []);
    expect(disabled).toMatchObject({
      _tag: 'Complete',
      controls: [{ name: 'fail', supported: false, reachable: false }],
    });
    expect(disabled.sequences).toHaveLength(2);
    const enabled = await generateCases(modelOf(await build(Send(true))), sender, missing, bounds, { checker }, []);
    expect(enabled).toMatchObject({
      _tag: 'Incomplete',
      controls: [{ name: 'fail', supported: false, reachable: true }],
    });
    expect(enabled.gaps).toContain('Unsupported control: fail');
    expect(enabled.sequences).toEqual(disabled.sequences);
  });

  it('does not silently drop a required control or invent hidden work from a different replica', async () => {
    const model = modelOf(await build(Send(true)));
    const other = { ...sender, hidden: sender.excluded, excluded: sender.hidden };
    const required = { revision: '1', controls: { fail: { command: 'Send', attempts: [1], aim: 'Fail' } } };
    const result = await generateCases(model, other, required, bounds, { checker }, []);
    expect(result).toMatchObject({
      _tag: 'Incomplete',
      sequences: [],
      controls: [{ name: 'fail', required: true, supported: false, reachable: false }],
    });
    expect(result.gaps).toContain('Unsupported control: fail');
    expect(result.gaps).toContain('Required control unreachable within the requested bounds: fail');
  });

  it('does not turn a truncated or timed-out search into a proof of absence', async () => {
    const model = modelOf(await build(Send(false)));
    const capped = await generateCases(model, sender, driver, { ...bounds, maxCases: 1 }, { checker }, []);
    expect(capped).toMatchObject({ _tag: 'Incomplete', controls: [{ reachable: undefined }] });
    expect(capped.sequences).toHaveLength(1);
    expect(capped.searches).toHaveLength(2);
    const timeout = await generateCases(model, sender, driver, bounds, { checker, timeoutMs: 1 }, []);
    expect(timeout).toMatchObject({
      _tag: 'Inconclusive',
      searches: [{ reason: 'timeout' }],
      controls: [{ reachable: undefined }],
    });
    await expect(generateCases(model, sender, driver, { ...bounds, maxCases: 0 }, { checker }, [])).rejects.toThrow(
      /maxCases/u,
    );
    await expect(
      generateCases(model, sender, driver, { ...bounds, maxCommands: 1.5 }, { checker }, []),
    ).rejects.toThrow(/maxCommands/u);
  });
});
