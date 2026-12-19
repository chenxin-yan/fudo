# Fudo

**Correctness as code.**

Fudo (不動, "immovable") is a TypeScript toolkit for saying how a system may behave and what must always hold. From one typed specification, Fudo simulates the system deterministically, checks it with the TLA+ model checker and replays traces from real implementations, in any language, against it.

The npm package is `fudokit`. Fudo is in early development: nothing is usable yet.

## Development

The Nix flake supplies Node and pnpm. With [direnv](https://direnv.net/), `cd` into the repository to enter the shell; otherwise run `nix develop`.

```sh
pnpm install
pnpm check         # format and lint
pnpm check:types   # TypeScript
pnpm check:effect  # Effect diagnostics
pnpm knip          # unused files and dependencies
pnpm test
pnpm build         # dist/ for publishing
```

## License

[MIT](LICENSE)
