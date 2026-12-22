---
'fudokit': minor
---

Generated implementation suites now report `Incomplete` if a required control never produces its declared `aim` on a matching attempt. Other legal outcomes are not mismatches. Optional aims, generation without execution and replay of specific saved cases do not require suite-wide outcome coverage.
