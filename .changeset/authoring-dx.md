---
'fudokit': minor
---

Replace standalone value operators and expression pipes with methods: write `count.add(1).lte(limit)` instead of `Expr.lte(Expr.add(count, 1), limit)`. Use `Expr.and(p, q, ...rest)` and `Expr.or(p, q, ...rest)` for two or more conditions, grouped from the left. Pass both arguments to `Expr.implies` directly.
