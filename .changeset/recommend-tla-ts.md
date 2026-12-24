---
'fudokit': minor
---

Start with TLA-ts: install `tla@0.0.24` and pass `TlaTs.checker()`. Checker selection remains explicit.

For official TLC, supply a trusted JAR with `Tlc.checker({ jar })` or `TLA2TOOLS_JAR`. FudoKit no longer searches for `./tla2tools.jar` or enforces one JAR digest. Verify your JAR before use. For replay, use `evidence.checker.sha256` and the reported `version` instead of the removed `release` field.
