---
'fudokit': minor
---

Call a projection directly: replace `await Client.bind(payment)` with `await Client(payment)`. Pass an instance from the matching specification or an existing `Spec.build` snapshot. Use `await Client()` only for parameterless specifications. Pass inputs to the specification, not the projection. In implementation tests, keep passing `projection: Client` to the runner.
