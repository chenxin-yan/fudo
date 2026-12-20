# Fudo

Fudo is a formal verification toolkit in TypeScript and Effect. Describe the behavior of a system and the properties it must satisfy. Fudo translates the model to TLA+ and checks a finite instance with an explicitly supplied checker.

Fudo is in early development. The library supports scalar model checking. Simulation and implementation trace validation are planned. The private workspace root manages two projects:

- [`packages/fudokit`](packages/fudokit) — the published `fudokit` library.
- [`apps/web`](apps/web) — the private `web` app for `fudokit.com`.

## Development

`package.json` declares the Node version (`devEngines.runtime`) and the pnpm version (`packageManager`). With [mise](https://mise.jdx.dev/), `mise install` installs exactly those versions, as pinned with checksums in `mise.lock`. Without mise, use the same Node version; pnpm switches to the declared version itself.

```sh
mise install
pnpm install
pnpm check       # every static check: format, lint, types, Effect, peers, unused code
pnpm check:fix   # apply format and lint fixes, then check
pnpm test
pnpm build       # build the library and web app
pnpm build:pkgs  # build only the publishable packages
```

### Library layout

In [`packages/fudokit/src`](packages/fudokit/src), `index.ts` exposes the `Expr` and `Spec` namespaces and the `Checker` service. `Expr.ts` and `Spec.ts` also provide named imports via `fudokit/expr` and `fudokit/spec`. `Tlc.ts` is the separate `fudokit/checker/tlc` entry point. Keep Node and JVM dependencies out of the authoring entry points.

- `model/` builds and validates the symbolic model, including the commands and observations a spec exposes.
- `tla/` translates that model into TLA+ and a configuration for each query.
- `tlc/` runs official TLC and decodes its output into a query result.
- `verification/` runs queries through `Checker` and selects the overall verdict and evidence. A provider reports what happened in one run; it does not decide whether the whole spec passed.

### Web

The web app uses [TanStack Start](https://tanstack.com/start) and [Fumadocs](https://www.fumadocs.dev/docs/tanstack-start), targeting `fudokit.com` on [Cloudflare Workers](https://developers.cloudflare.com/workers/framework-guides/web-apps/tanstack-start/). Run these commands from the repository root:

```sh
pnpm dev                        # http://localhost:3000
pnpm --filter web build         # build only the web app
pnpm --filter web preview       # run the built Worker locally
```

Edit pages in `apps/web/content/docs/`. When you add or rename routes in `apps/web/src/routes/`, run `pnpm dev` or `pnpm build` and commit the regenerated `apps/web/src/routeTree.gen.ts`.

#### Deployment

The [release workflow](.github/workflows/release.yml) deploys the site to `https://fudokit.com` only after Changesets publishes a package to npm. Docs-only changes wait for the next release. Don't connect Workers Builds to `main`: that would deploy pushes independently of npm releases.

The [Wrangler action](https://github.com/cloudflare/wrangler-action) uses the `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` GitHub Actions secrets. Scope the token to the account that owns the active `fudokit.com` zone and to that zone only. [Wrangler](apps/web/wrangler.jsonc) attaches the custom domain to `fudo-website` and disables `workers.dev`.

To check the bundle without deploying, run `pnpm --filter web build` followed by `pnpm -C apps/web exec wrangler deploy --dry-run`. Don't pass `--config wrangler.jsonc`: Wrangler uses the Vite plugin's generated config.

### Tests and tooling

Vite+ runs each project's `:task` definitions from its own `vite.config.ts`. Shared type checks and cache inputs live in `vite.shared.ts`. From the root, run `pnpm --filter fudokit pack` to prepare a library tarball.

In `packages/fudokit`, name tests `*.test.ts` and put them in `test/unit/` or `test/runtime/`. Vitest also discovers tests next to the code in `src/`. `pnpm test` fails if it finds no tests.

To run the official TLC integration suite, [provision Java 21 and the JAR](packages/fudokit/README.md#check-a-model) and run `TLA2TOOLS_JAR="$PWD/tla2tools.jar" pnpm test`. Set `TLC_JAVA` to select a Java executable instead of `java` on `PATH`. The test suite passes these settings to `Tlc.layer`; the library does not read them. CI runs the JVM cases. Local runs without `TLA2TOOLS_JAR` skip them.

To change a tool version, edit `package.json`, then run `mise lock` and commit both files.

## License

[MIT](LICENSE)
