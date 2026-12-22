---
'fudokit': minor
---

TLC and TLA-ts now default to 30 seconds per query. Pass `timeoutMs` to override the budget. A timed-out query is inconclusive. On POSIX, TLC now preserves `..` after a directory symlink when opening the JAR and recording its path.
