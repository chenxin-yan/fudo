# Fudo

Fudo is a formal verification toolkit in TypeScript. Describe a finite model of your system and the properties it must satisfy, check an instance with an explicitly selected checker, and test real implementations against the same model without changing production code or depending on Effect.

The library supports finite model checking (safety, reachability, and progress), conformance projections, bounded test case generation, constrained history validation, and v1 portable replay artifacts (`scenario/1` and `history/1`). Official TLC is the reference checker. The optional [TLA-ts preview](packages/fudokit/README.md#java-free-tla-ts-preview) runs the same generated queries without Java. Seeded simulation, trace minimization and CLI workflows remain future work.

The private workspace root manages two projects:

- [`packages/fudokit`](packages/fudokit) — the published `fudokit` library.
- [`apps/web`](apps/web) — the private `web` app for `fudokit.com`.

## Development

`package.json` declares the Node version (`devEngines.runtime`) and the pnpm version (`packageManager`). With [mise](https://mise.jdx.dev/), `mise install` installs exactly those versions, as pinned with checksums in `mise.lock`. Without mise, use the same Node version; pnpm switches to the declared version itself.

```sh
mise install
pnpm install
pnpm check       # every static check: format, lint, types, peers, unused code
pnpm check:fix   # apply format and lint fixes, then check
pnpm test
pnpm build       # build the library and web app
pnpm build:pkgs  # build only the publishable packages
```

### Library layout

In [`packages/fudokit/src`](packages/fudokit/src), `index.ts` exposes the `Expr`, `Schema` and `Spec` namespaces and the `Checker` type. Named imports are available from `fudokit/expr`, `fudokit/schema` and `fudokit/spec`. `testing.ts` is the `fudokit/testing` entry point for implementation testing and portable artifacts. `checker-public.ts` exposes the checker contract and the `Tlc` and `TlaTs` namespaces at `fudokit/checker`. Keep Node, test, and JVM dependencies out of the authoring entry points.

- `model/` builds and validates the symbolic model, private fragment state, and decode-only or conformance projections.
- `tla/` translates that model into TLA+ and a configuration for each query.
- `tlc/` runs official TLC and decodes its output into a query result.
- `tla-ts/` runs the optional TLA-ts engine in an isolated worker and decodes its native result.
- `verification/` runs queries through `Checker` and selects the overall verdict and evidence. A provider reports what happened in one run; it does not decide whether the whole spec passed.
- `testing/` implements v1 portable wire parsing and canonical SHA-256 identities (`scenario/1`, `history/1`, `model-evidence/1`), bounded case generation, driver execution, and constrained history validation.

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

### Tests, interoperability, and release gates

Vite+ runs each project's `:task` definitions from its own `vite.config.ts`. Shared type checks and cache inputs live in `vite.shared.ts`. From the root, run `pnpm --filter fudokit pack` to prepare a library tarball.

In `packages/fudokit`, name tests `*.test.ts` and put them in `test/unit/`, `test/runtime/` or `test/consumer/`. Vitest also discovers tests next to the code in `src/`. `pnpm test` fails if it finds no tests.

Run `pnpm test` to exercise TLA-ts without Java. To run the same checker and implementation suites with **both** engines, [provision Java 21 and the JAR](packages/fudokit/README.md#operator-setup-and-timeouts) and run `TLA2TOOLS_JAR="$PWD/tla2tools.jar" pnpm test`. Set `TLC_JAVA` to select a Java executable instead of `java` on `PATH`. CI requires both engines and reports their tests independently. The TLC job also runs the Rust tests. Local runs without `TLA2TOOLS_JAR` skip the JVM cases.

Run `TLA2TOOLS_JAR="$PWD/tla2tools.jar" pnpm verify:packages` to check the npm tarball and Cargo package. The installed Node consumer runs the same suite twice: first with TLC and no `tla` peer, then with the pinned peer and no TLC configuration.

To also run the cross-language Rust interoperability checks (Stage A saved pair and Stage B generated suite validation), build [`packages/fudokit/test/fixtures/payment/rust`](packages/fudokit/test/fixtures/payment/README.md) with Cargo and pass the absolute binary path in `FUDOKIT_PAYMENT_FIXTURE`. Ordinary TypeScript consumers do not need Cargo.

Release readiness requires all static checks and tests, live TLC and locked Rust interchange checks in CI, bounded checker query counts (`report.queries`) passing within per-test timeouts, clean packed-tarball verification outside workspace resolution (under both `exactOptionalPropertyTypes` settings, with no implicit Effect dependency and no Node/JVM imports in authoring bundles), and synchronized package README, website, and examples.

To change a tool version, edit `package.json`, then run `mise lock` and commit both files.

## License

[MIT](LICENSE)
