import { getEventListeners } from 'node:events';
import { Worker } from 'node:worker_threads';

import { describe, expect, it, vi } from 'vite-plus/test';

import { TlaTs } from '../../src/checker-public.ts';
import { Schema, Spec } from '../../src/index.ts';

const checker = TlaTs.checker();
const Counter = Spec.define('Counter', {
  input: Schema.natural(),
  state: { count: Schema.natural() },
  rules: ({ count }, limit) => [
    Spec.init(count.eq(0)),
    Spec.action('Increment', { when: count.lt(limit), updates: [Spec.set(count, count.add(1))] }),
    Spec.terminal(count.eq(limit)),
  ],
});

describe.skipIf(process.env.FUDOKIT_TLA_TS !== '1')('TLA-ts worker', () => {
  it('keeps native evidence and explicit search settings', async () => {
    const result = await Spec.check(Counter(3), { checker });
    expect(result).toMatchObject({ _tag: 'Passed', initialStates: 1, distinctStates: 4 });
    const { evidence } = result;
    expect(evidence).toMatchObject({
      _tag: 'TlaTs',
      timedOut: false,
      checker: { version: '0.0.24', workers: 1, seed: '1', fingerprintPolynomial: 0, livenessCheck: 'final' },
    });
    if (evidence._tag !== 'TlaTs' || !evidence.native) {
      throw new Error('Missing native TLA-ts evidence');
    }
    expect(JSON.parse(evidence.native)).toMatchObject({ status: 'success', queuedStates: 0, distinctStates: 4 });
    expect(evidence.artifacts.config).toContain('INVARIANT TypeOK');
  });

  it('awaits worker termination on cancellation without stopping a concurrent check', async () => {
    const controller = new AbortController();
    const send = vi.spyOn(Worker.prototype, 'postMessage');
    try {
      const running = Spec.check(Counter(1_000_000), { checker, signal: controller.signal, timeoutMs: 10_000 });
      await vi.waitFor(() => expect(send).toHaveBeenCalled());
      const [worker] = send.mock.contexts;
      expect(worker).not.toMatchObject({ threadId: -1 });
      const other = Spec.check(Counter(3), { checker });
      const reason = new Error('cancel the long search');
      controller.abort(reason);
      await expect(running).rejects.toBe(reason);
      expect(worker).toMatchObject({ threadId: -1 });
      expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
      await expect(other).resolves.toMatchObject({ _tag: 'Passed', distinctStates: 4 });
    } finally {
      controller.abort();
      send.mockRestore();
    }
  });

  it('stops a search at the deadline and records no fabricated result', async () => {
    const send = vi.spyOn(Worker.prototype, 'postMessage');
    try {
      const report = await Spec.check(Counter(10_000_000), { checker, timeoutMs: 250 });
      expect(report).toMatchObject({
        _tag: 'Inconclusive',
        reason: 'timeout',
        evidence: { _tag: 'TlaTs', timedOut: true, native: undefined, checker: { timeoutMs: 250 } },
      });
      expect(send.mock.contexts[0]).toMatchObject({ threadId: -1 });
    } finally {
      send.mockRestore();
    }
  });

  it('rejects bad budgets and pre-aborted requests before launching a worker', async () => {
    const send = vi.spyOn(Worker.prototype, 'postMessage');
    try {
      const reason = new Error('cancelled');
      await expect(Spec.check(Counter(1), { checker, signal: AbortSignal.abort(reason) })).rejects.toBe(reason);
      for (const timeoutMs of [0, -1, 0.5, Number.NaN, 2_147_483_648]) {
        await expect(Spec.check(Counter(1), { checker, timeoutMs })).rejects.toThrow('timeoutMs');
      }
      expect(send).not.toHaveBeenCalled();
    } finally {
      send.mockRestore();
    }
  });
});
