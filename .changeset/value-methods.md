---
'fudokit': minor
---

Use typed methods on state handles, read-only views and expressions: `count.add(1).lte(limit)`, `phase.eq('busy')` and `receipt.neq('none')`. Use `Expr.value(100).sub(balance)` for a literal on the left. Updates still use `Spec.set` and read the same pre-state.
