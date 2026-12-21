import { expect, it } from 'vite-plus/test';

import { Expr, Schema, Spec } from '../../src/index.ts';
import { check } from '../../src/testing.ts';
import { identity, makeScenario } from '../../src/testing/wire.ts';
import { conformance } from './providers.ts';

const Switch = Spec.define('Switch', {
  state: { on: Schema.boolean() },
  rules: ({ on }) => [
    Spec.init(Expr.eq(on, false)),
    Spec.action('Set', { updates: [Spec.set(on, true)] }),
    Spec.action('Clear', { updates: [Spec.set(on, false)] }),
  ],
});
const projection = Spec.project(Switch, {
  commands: [{ name: 'Set', payload: Schema.boolean() }, 'Clear'],
  observations: ['on'],
  outcomes: { Set: 'atomic', Clear: 'atomic' },
  hidden: [],
  excluded: [],
  observeAt: 'outcome',
});

class SwitchCommands {
  on = false;
  Set(value: boolean) {
    this.on = value;
    return 'Set' as const;
  }
  Clear() {
    this.on = false;
    return 'Clear' as const;
  }
}

conformance('method dispatch', (_, checker) => {
  it.each(['class', 'object'])('preserves the %s receiver for payload and bare commands', async kind => {
    const built = await Spec.build(Switch());
    const scenario = makeScenario(identity(built, await projection.bind(built), '1'), [
      { command: { name: 'Set', payload: true }, control: null },
      { command: { name: 'Clear' }, control: null },
    ]);
    const result = await check(built, {
      projection,
      checker,
      cases: [scenario],
      driver: {
        revision: '1',
        inputs: { Set: [true] },
        setup() {
          const commands =
            kind === 'class'
              ? new SwitchCommands()
              : {
                  on: false,
                  Set: SwitchCommands.prototype.Set,
                  Clear: SwitchCommands.prototype.Clear,
                };
          return { commands, observe: () => ({ on: commands.on }), close: () => {} };
        },
      },
    });
    expect(result._tag).toBe('Passed');
    expect(result.cases[0]?.history?.attempts.map(a => a.observed.on)).toEqual([true, false]);
  });
});
