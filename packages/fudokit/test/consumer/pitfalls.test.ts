import { Expr, Schema, Spec } from 'fudokit';
import { expect, it } from 'vite-plus/test';

it('shows what JavaScript discards before Fudo can see it', async () => {
  const Flags = Spec.define('Flags', {
    state: { on: Schema.boolean() },
    rules: ({ on }) => {
      const p = on.eq(false);
      const q = on.eq(true);
      expect(Expr.and(p, q)).not.toBe(q);
      expect(p && q).toBe(q);
      expect(p || q).toBe(p);
      expect(!p).toBe(false);
      expect(Expr.and(p, q, p)).toEqual(Expr.and(Expr.and(p, q), p));
      expect(Expr.or(p, q, p)).toEqual(Expr.or(Expr.or(p, q), p));
      return [Spec.init(q), Spec.invariant('And', Expr.and(p, q))];
    },
  });
  expect((await Spec.build(Flags())).name).toBe('Flags');
});
