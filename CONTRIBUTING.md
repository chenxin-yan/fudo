# Contributing to FudoKit

Run commands from the repository root. The workspace contains three projects:

- [`packages/fudokit`](packages/fudokit) — the `fudokit` npm library.
- [`crates/fudokit`](crates/fudokit) — the `fudokit` Rust adapter crate.
- [`apps/web`](apps/web) — the `fudokit.com` site and documentation handbook.

## Development

`package.json` declares the Node version (`devEngines.runtime`) and the pnpm version (`packageManager`). With [mise](https://mise.jdx.dev/), `mise install` installs exactly those versions, as pinned with checksums in `mise.lock`. Without mise, use the same Node version; pnpm switches to the declared version itself.

Install [Rust via rustup](https://rustup.rs/) as well: `crates/fudokit/rust-toolchain.toml` pins the Rust toolchain (`1.99.1` with `clippy` and `rustfmt`), and `pnpm check`, `pnpm test`, and `pnpm build` invoke Cargo alongside the TypeScript tasks.

All three workspace projects — including [`crates/fudokit`](crates/fudokit) via `pnpm-workspace.yaml` — define their own Vite+ tasks, so the root commands run both TypeScript and Rust checks:

```sh
mise install
pnpm install
pnpm check            # format, lint, types, peers, unused code, cargo fmt & clippy
pnpm check:fix        # apply format and lint fixes, then check
pnpm test             # TypeScript and Rust suites (runs live TLC/bridge tests when TLA2TOOLS_JAR is set)
pnpm build            # build the library, Rust crate and web app
pnpm build:pkgs       # build only the publishable npm packages
pnpm verify:packages  # requires Java 21 and exported TLA2TOOLS_JAR; packed tarball + cargo publish --dry-run
```

### Library layout

In [`packages/fudokit/src`](packages/fudokit/src), `index.ts` exposes the `Expr`, `Schema` and `Spec` namespaces and the `Checker` type. Named imports are available from `fudokit/expr`, `fudokit/schema` and `fudokit/spec`. `checker-public.ts` is the single `fudokit/checker` entry point, exporting `Tlc`, `TlaTs`, `Checker` and `CheckerError`. `testing.ts` is the `fudokit/testing` entry point for implementation testing and portable artifacts, and `bridge.ts` is the `fudokit/testing/bridge` entry point for running external-language adapters over stdio. Keep Node, test and JVM dependencies out of the authoring entry points.

- `model/` builds and validates the symbolic model, private fragment state, and decode-only or conformance projections.
- `tla/` translates that model into TLA+ and a configuration for each query.
- `tlc/` runs official TLC and decodes its output into a query result.
- `tla-ts/` runs the Java-free TLA-ts worker (backed by the optional `tla@0.0.24` peer) and decodes its output into a query result.
- `verification/` runs queries through `Checker` and selects the overall verdict and evidence. A provider reports what happened in one run; it does not decide whether the whole spec passed.
- `testing/` implements v1 portable wire parsing and canonical SHA-256 identities (`scenario/1`, `history/1`, `model-evidence/1`), bounded case generation, driver execution and constrained history validation.
- `bridge.ts` connects `Cases.external` suites to external adapter processes over stdio (`run/1` and `report/1`).
- [`crates/fudokit`](crates/fudokit) implements the Rust adapter crate (`src/lib.rs`, `src/runner.rs`, `src/wire.rs`) that drives Rust implementations against FudoKit models and replays portable scenarios natively.

### Web

The web app uses [TanStack Start](https://tanstack.com/start) and [Fumadocs](https://www.fumadocs.dev/docs/tanstack-start), targeting `fudokit.com` on [Cloudflare Workers](https://developers.cloudflare.com/workers/framework-guides/web-apps/tanstack-start/). Run these commands from the repository root:

```sh
pnpm dev                        # http://localhost:3000
pnpm --filter web build         # build only the web app
pnpm --filter web preview       # run the built Worker locally
```

Keep both READMEs short: purpose, availability and links. Keep one runnable example in the package README so it works without the site. Put user guidance in [Fumadocs](apps/web/content/docs) and contributor instructions here.

Follow [DESIGN.md](DESIGN.md) when writing or editing pages. Give each page one purpose. Use a descriptive title and summary in frontmatter, then start with the task or question. Show prerequisites before commands and the expected result after them. Check examples against the built package. Add new pages to [the sidebar](apps/web/content/docs/meta.json). Check the rendered page and its Markdown export so people and agents get the same information.

When you add or rename routes in `apps/web/src/routes/`, run `pnpm dev` or `pnpm build` and commit the regenerated `apps/web/src/routeTree.gen.ts`.

#### Deployment

The [release workflow](.github/workflows/release.yml) coordinates npm, crates.io and `https://fudokit.com` at one commit. Keep their versions independent. Use a changeset for npm. To ship a Rust change, bump the version in `crates/fudokit/Cargo.toml` and update its lockfile. An npm-only release does not need a crate bump.

1. After CI and a new npm publication, the [Rust workflow](.github/workflows/release-crate.yml) checks the exact crate version in the crates.io index. An existing version needs no approval or upload. A yanked version or a failed lookup stops the release.
2. For a missing version, review the commit and approve the `crates-io` environment. The job checks again before requesting a short-lived token. It uses the same revision that passed CI, including the Rust SDK tests and Cargo dry run.
3. The site deploys only after both manifest versions are visible in their registries. Docs-only changes wait for the next npm release. Don't connect Workers Builds to `main`: that would deploy pushes independently of npm releases.

The [Wrangler action](https://github.com/cloudflare/wrangler-action) uses the `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` GitHub Actions secrets. Scope the token to the account that owns the active `fudokit.com` zone and to that zone only. [Wrangler](apps/web/wrangler.jsonc) attaches the custom domain to `fudo-website` and disables `workers.dev`.

To check the bundle without deploying, run `pnpm --filter web build` followed by `pnpm -C apps/web exec wrangler deploy --dry-run`. Don't pass `--config wrangler.jsonc`: Wrangler uses the Vite plugin's generated config.

**Trusted publishing:** In the [crates.io trusted publisher settings](https://crates.io/docs/trusted-publishing), authorize both `release.yml` (the caller for coordinated releases) and `release-crate.yml` (manual releases) for `chenxin-yan/fudokit` and the protected `crates-io` environment. Keep the environment restricted to `main` with reviewer approval.

**Rust alone:** Run **Release Rust adapter** from `main` with the exact Cargo version. This runs CI independently. Leave `publish` off for verification only. Enable it and approve the environment to publish a missing crate without publishing npm or deploying the site.

**Recovery:** Check the exact registry versions and the latest successful deployment before retrying. Allow for registry propagation. GitHub reruns use the original commit. If a newer release has deployed, don't rerun an older deployment over it.

- If the npm `publish` job succeeded, fix the downstream failure and rerun only failed jobs. If only the registry check or website deployment failed, rerun just `deploy-web`.
- If `publish` failed but the npm version exists, don't retry the upload. Check its provenance against the release commit and repair any missing tag or GitHub release. The Rust and web jobs may have been skipped. Verify the intended crate revision before using the manual Rust workflow on `main`. Once both versions are available, deploy the site separately from the verified release commit or wait for the next release.
- Never republish an existing version. A yanked crate requires a new version.

### Tests and tooling

Vite+ runs each project's `:task` definitions from its own `vite.config.ts` (`packages/fudokit/vite.config.ts`, `crates/fudokit/vite.config.ts`, and `apps/web/vite.config.ts`). Shared type checks and cache inputs live in `vite.shared.ts`. From the root, run `pnpm --filter fudokit pack` to prepare a library tarball.

CI runs these jobs in parallel. All must pass:

- **Checks** runs `pnpm check` and `pnpm build`, then checks the generated route tree.
- **Tests (tlc)** and **Tests (tla-ts)** both run `pnpm --filter fudokit test`. CI sets `FUDOKIT_TEST_PROVIDER` to select the provider. Only the TLC job builds the standalone Rust payment fixture.
- **Tests (Rust SDK)** runs `pnpm --filter @fudo/rust test` with TLC. It builds the TypeScript bridge and runs the live Rust integration tests on a separate runner.
- **Packages** runs `pnpm verify:packages` without restoring a Cargo cache.

Checks and the Rust-backed test jobs reuse Cargo dependencies, not test results. Only successful jobs on pushes to `main` save caches. Local `pnpm test` still runs the workspace suites sequentially.

In `packages/fudokit`, name tests `*.test.ts` and put them in `test/unit/`, `test/runtime/` or `test/consumer/`. Vitest also discovers tests next to the code in `src/`. `pnpm test` fails if it finds no tests.

Run `pnpm test` locally to exercise TLA-ts (`tla@0.0.24` is an optional peer installed as a workspace dev dependency) and non-ignored Rust unit tests without Java. To run the official TLC integration, consumer implementation and live Rust bridge suites as well, install Java 21 and download the official `tla2tools.jar` release as described in the [checker setup guide](apps/web/content/docs/tlc.mdx#official-tlc-reference-checker). Set `TLA2TOOLS_JAR` to its absolute path before running `pnpm test`. Set `TLC_JAVA` to the Java executable if `java` on your `PATH` is not Java 21. `Tlc.checker()` resolves explicit `{ java, jar }` options first, then `TLC_JAVA` and `TLA2TOOLS_JAR`, and finally defaults to `java` and `./tla2tools.jar`. Local runs without `TLA2TOOLS_JAR` skip the JVM and live Rust bridge cases.

To run the standalone cross-language Rust fixture checks locally, build `packages/fudokit/test/fixtures/payment/rust` with Cargo and set `FUDOKIT_PAYMENT_FIXTURE` to the absolute binary path before running `pnpm test`. CI builds and wires this fixture automatically. Ordinary TypeScript consumers do not need Cargo.

`pnpm verify:packages` requires Java 21 and an exported `TLA2TOOLS_JAR` (it fails immediately if `TLA2TOOLS_JAR` is unset). It runs `packages/fudokit/test/verify-package.sh` — packing `fudokit`, checking both `exactOptionalPropertyTypes` settings, and running the installed consumer suite twice (first with TLC and no `tla` peer, then with `tla@0.0.24` and no TLC configuration) — plus `cargo publish --registry crates-io --locked --dry-run` in `crates/fudokit`.

To change a tool version, edit `package.json`, then run `mise lock` and commit both files.
