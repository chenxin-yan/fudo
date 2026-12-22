---
'fudokit': minor
---

Define models with `Spec.define(name, { input, state, rules })`. Use Fudo domains for state, Standard Schema for inputs and `await Spec.check(instance, { checker: createTlcChecker({ java, jar }) })` for verification. This replaces the prerelease generator and Effect Layer API.
