---
'fudokit': minor
---

Import `Tlc` from `fudokit/checker` and call `Tlc.checker()` for official TLC. Explicit `java` and `jar` options override `TLC_JAVA` and `TLA2TOOLS_JAR`, which default to `java` on PATH and `./tla2tools.jar`. Checks still verify the pinned JAR and never download it.
