---
'fudokit': minor
---

Replace the prerelease `Tlc.make` namespace with the named `createTlcChecker({ java, jar })` factory from `fudokit/checker/tlc`. The factory still takes explicit paths and does not start Java until a check runs.
