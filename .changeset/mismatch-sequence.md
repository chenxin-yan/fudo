---
'fudokit': patch
---

Show the full command sequence and selected controls in TypeScript and Rust mismatch messages. Identify the failing command or initial state and the observation index without printing payloads, observed values or replay instructions.

`CaseError.report` is now non-enumerable so Node does not print it on uncaught errors. JSON serialization returns only the name and message, keeping the report out of Vitest's GitHub Actions annotations. Read `error.report` directly for full evidence.
