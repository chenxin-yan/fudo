---
'fudokit': patch
---

Report invalid observations consistently as `InvalidInput`, with the source, observation index and field. Keep an observer that throws distinct from an invalid snapshot and a well-formed mismatch. When a later query fails, inspect `ModelCheckError.partial` or `HistoryCheckError.partial` for completed searches. A failed query still fails the check.
