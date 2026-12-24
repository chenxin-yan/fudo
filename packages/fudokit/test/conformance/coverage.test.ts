import { expect, it } from 'vite-plus/test';

import { Expr, Schema, Spec } from '../../src/index.ts';
import { CaseError, check, external, scenarioId } from '../../src/testing.ts';
import type { Driver } from '../../src/testing.ts';
import { conformance } from '../support/providers.ts';

const Request = Spec.define('Request', {
  state: { busy: Schema.boolean() },
  rules: ({ busy }) => [
    Spec.init(busy.eq(false)),
    Spec.action('Send', { when: Expr.not(busy), updates: [Spec.set(busy, true)] }),
    Spec.action('Reply', { when: busy, updates: [Spec.set(busy, false)] }),
    Spec.action('Late', { when: busy, updates: [Spec.set(busy, false)] }),
  ],
});
const projection = Spec.project(Request, {
  commands: ['Send'],
  observations: ['busy'],
  outcomes: { Send: ['Late', 'Reply'] },
  observeAt: 'outcome',
  hidden: [],
  excluded: [],
});
const driver: Driver<typeof projection> = {
  revision: '1',
  controls: { delay: { command: 'Send', attempts: [1], aim: 'Late' } },
  supportedControls: ['delay'],
  setup() {
    return {
      commands: {
        Send(ctx) {
          if (ctx.control) {
            ctx.fired();
          }
          // Only the uncontrolled request happens to get a late reply.
          return ctx.control ? 'Reply' : 'Late';
        },
      },
      observe: () => ({ busy: false }),
      close: () => {},
    };
  },
};
const generate = { maxCommands: 1, maxCases: 2 };

conformance('required control coverage', (_, checker) => {
  it('requires the aimed outcome on the controlled attempt, not on replay', { timeout: 30_000 }, async ({ signal }) => {
    const options = { checker, projection, driver, signal };
    const report = await check(Request(), { ...options, generate });
    expect(report.cases.map(c => c.status)).toEqual(['Matched', 'Matched']);
    expect(report._tag).toBe('Incomplete');
    expect(new CaseError(report).message).toContain('delay');
    expect(report.gaps).toEqual(['No verified attempt with control delay produced Late']);
    const replay = await check(Request(), { ...options, cases: report.scenarios });
    expect(replay._tag).toBe('Passed');
    expect(replay.queries.generation).toBe(0);
  });

  it('credits a matched control before a later unavailable request', { timeout: 30_000 }, async ({ signal }) => {
    const Lease = Spec.define('Lease', {
      state: { phase: Schema.literals('free', 'held', 'done') },
      rules: ({ phase }) => [
        Spec.init(phase.eq('free')),
        Spec.action('Hold', { when: phase.eq('free'), updates: [Spec.set(phase, 'held')] }),
        Spec.action('Expire', { when: phase.eq('held'), updates: [Spec.set(phase, 'done')] }),
        Spec.action('Use', { when: phase.eq('held'), updates: [Spec.set(phase, 'done')] }),
        Spec.terminal(phase.eq('done')),
      ],
    });
    const client = Spec.project(Lease, {
      commands: ['Hold', 'Use'],
      observations: ['phase'],
      outcomes: { Hold: 'atomic', Use: 'atomic' },
      hidden: ['Expire'],
      excluded: [],
      observeAt: 'after',
    });
    const result = await check(Lease(), {
      checker,
      signal,
      projection: client,
      generate: { maxCommands: 2, maxCases: 2, endOn: ['Use'] },
      driver: {
        revision: '1',
        controls: { pause: { command: 'Hold', attempts: [1], aim: 'Hold' } },
        supportedControls: ['pause'],
        setup() {
          let expired = false;
          return {
            commands: {
              Hold(ctx) {
                if (ctx.control) {
                  ctx.fired();
                  expired = true;
                }
                return 'Hold' as const;
              },
              Use() {
                return 'Use' as const;
              },
            },
            observe: result => ({ phase: !result ? 'free' : expired || result.outcome === 'Use' ? 'done' : 'held' }),
            close() {},
          };
        },
      } satisfies Driver<typeof client>,
    });
    expect(result._tag).toBe('Incomplete');
    expect(result.gaps).toHaveLength(1);
    expect(result.gaps[0]).toContain('request 2 unavailable');
  });

  it.for([true, false])(
    'checks external outcomes when required is %s',
    { timeout: 30_000 },
    async (required, { signal }) => {
      const suite = external(Request(), {
        checker,
        projection,
        generate,
        driver: { ...driver, controls: { delay: { command: 'Send', attempts: [1], aim: 'Late', required } } },
      });
      const result = await suite(
        async input => {
          const scenario = JSON.parse(input);
          const { instanceId, projectionId, revision, steps } = scenario;
          return JSON.stringify({
            format: 'history/1',
            instanceId,
            projectionId,
            revision,
            scenarioId: scenarioId(scenario),
            initial: { busy: false },
            attempts: [
              {
                attempt: 1,
                command: steps[0].command,
                outcome: 'Reply',
                fired: steps[0].control,
                observed: { busy: false },
              },
            ],
          });
        },
        { signal },
      );
      expect(result._tag).toBe(required ? 'Incomplete' : 'Passed');
    },
  );
});
