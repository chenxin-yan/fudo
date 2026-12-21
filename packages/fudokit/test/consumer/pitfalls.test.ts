import { Expr, Schema, Spec } from 'fudokit';
import { expect, it } from 'vite-plus/test';

it('shows what JavaScript discards before Fudo can see it', async () => {
  const Flags = Spec.define('Flags', {
    state: { on: Schema.boolean() },
    rules: ({ on }) => {
      const p = Expr.eq(on, false);
      const q = Expr.eq(on, true);
      expect(Expr.and(p, q)).not.toBe(q);
      expect(p && q).toBe(q);
      expect(p || q).toBe(p);
      expect(!p).toBe(false);
      expect(p.pipe(Expr.and(q), Expr.and(p))).toEqual(Expr.and(Expr.and(p, q), p));
      return [Spec.init(q), Spec.invariant('And', Expr.and(p, q))];
    },
  });
  expect((await Spec.build(Flags())).name).toBe('Flags');
});
