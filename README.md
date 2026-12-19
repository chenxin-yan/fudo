# Fudo

**Correctness as code.**

Fudo is a TypeScript toolkit for saying how a system may behave and what must always hold. From one typed specification, Fudo simulates the system deterministically, checks it with the TLA+ model checker and replays traces from real implementations, in any language, against it.

The npm package is `fudokit`. Fudo is in early development: nothing is usable yet.

## Development

`package.json` declares the Node version (`devEngines.runtime`) and the pnpm version (`packageManager`). With [mise](https://mise.jdx.dev/), `mise install` installs exactly those versions, as pinned with checksums in `mise.lock`. Without mise, use the same Node version; pnpm switches to the declared version itself.

```sh
mise install
pnpm install
pnpm check       # every static check: format, lint, types, Effect, peers, unused code
pnpm check:fix   # apply format and lint fixes, then check
pnpm test
pnpm build       # dist/ for publishing
```

Name tests `*.test.ts` and put them in `test/unit/` or `test/runtime/`. Vitest also discovers tests next to the code in `src/`. `pnpm test` fails if it finds no tests.

To change a tool version, edit `package.json`, then run `mise lock` and commit both files.

## License

[MIT](LICENSE)
