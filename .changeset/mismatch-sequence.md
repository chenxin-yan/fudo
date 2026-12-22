---
'fudokit': patch
---

Show the full command sequence and selected controls in TypeScript and Rust mismatch messages. Identify the failing command or initial state and the observation index without printing payloads, observed values or replay instructions.

`CaseError.report` is now non-enumerable so Node does not print it on uncaught errors. Read `error.report` directly for full evidence; spreading or JSON-serializing the error omits the report.
