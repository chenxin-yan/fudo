---
'fudokit': patch
---

Use native cancellation and explicit process cleanup when invoking the pinned TLC checker. Preserve the distinction between an interrupted call, a timeout and a checker failure.
