## Agent skills

### Issue tracker

Issues live in GitHub Issues for `chenxin-yan/fudokit` (via the `gh` CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.

### Effect

- Before writing Effect code, read `node_modules/effect/AGENTS.md` in full. Follow relevant examples in `node_modules/effect/ai-docs/src/` and check `node_modules/effect/src/` for exact APIs.
- `effect` is a peer dependency: consumers supply it. Never bundle it or depend on a second copy.
