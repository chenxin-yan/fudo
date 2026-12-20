import { spawnSync } from 'node:child_process';

import { Effect, Schema } from 'effect';
import { Expr, Spec } from 'fudokit';
import { expect, expectTypeOf, it } from 'vite-plus/test';

it('shows what JavaScript discards before Fudo can see it', () => {
  const Flags = Spec.define('Flags', function* () {
    const on = yield* Spec.state('on', Schema.Boolean);
    const p = Expr.eq(on, false);
    const q = Expr.eq(on, true);
    yield* Spec.init(q);
    expect(p && q).toBe(q);
    expect(p || q).toBe(p);
    expect(!p).toBe(false);
    expectTypeOf(!p).not.toExtend<Parameters<typeof Spec.init>[0]>();
    expect(Expr.and(p, q)).not.toEqual(q);
    expect(p.pipe(Expr.and(q), Expr.and(p))).toEqual(Expr.and(Expr.and(p, q), p));
    yield* Spec.invariant('And', p && q);
    yield* Spec.invariant('Or', p || q);
    Spec.invariant('Discarded', Expr.and(p, q));
  });
  expect(Effect.runSync(Flags()).name).toBe('Flags');
});

it('reports just the missing yield*, not the dropped operands', () => {
  const result = spawnSync(
    'effect-tsgo',
    ['diagnostics', '--file', import.meta.filename, '--lspconfig', '{}', '--format', 'text', '--severity', 'error'],
    { encoding: 'utf8' },
  );
  expect(result.status, result.stderr).toBe(1);
  expect(result.stdout.match(/error effect\(\w+\)/gu)).toEqual(['error effect(floatingEffect)']);
});
