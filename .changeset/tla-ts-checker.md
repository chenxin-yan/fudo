---
'fudokit': minor
---

Check generated TLA+ without Java using the opt-in `TlaTs.checker()` from `fudokit/checker` and the exact optional peer `tla@0.0.24`. Each query runs in its own cancellable Node worker. Narrow `evidence._tag` to `'Tlc'` or `'TlaTs'` before reading provider-specific details. Official TLC remains the reference; no provider falls back to another.
