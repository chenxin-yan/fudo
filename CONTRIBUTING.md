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

Use a changeset for every SDK change. The [release workflow](.github/workflows/release.yml) collects them in one release PR, with an independent version and changelog for each affected package. For example, a Rust-only fix needs just this entry in `.changeset/<name>.md`:

```md
---
'@fudo/rust': patch
---

Describe the fix for Rust users.
```

Use `'fudokit': patch` for npm, or list both packages for a coordinated release. Choose the bump for each package separately. `@fudo/rust` is a private workspace package, never an npm upload. The [version command](.github/version-packages.sh) copies its new version to `crates/fudokit/Cargo.toml` and updates `Cargo.lock`. Review the generated versions and changelogs instead of bumping the manifests by hand.

Merging the release PR runs CI on `main` before publication:

- **Rust only:** With no npm release pending, a Rust version bump publishes the crate without publishing npm or deploying the website.
- **npm only:** Publish npm, confirm the crate version already exists, and deploy the website.
- **Both:** Publish npm first, then the missing crate version from the same commit. Deploy only after both versions are available.

The crate job checks the registry again before requesting a short-lived token, including on retries. A yanked version or failed lookup stops the release. Docs-only changes wait for the next npm release unless you trigger the manual [Deploy Web](.github/workflows/deploy-web.yml) workflow on `main`, which still verifies that both released package versions exist before deploying. Don't connect Workers Builds to `main`: that would deploy pushes independently of npm releases.

The [Wrangler action](https://github.com/cloudflare/wrangler-action) uses the `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` GitHub Actions secrets. Scope the token to the account that owns the active `fudokit.com` zone and to that zone only. [Wrangler](apps/web/wrangler.jsonc) attaches the custom domain to `fudo-website` and disables `workers.dev`.

To check the bundle without deploying, run `pnpm --filter web build` followed by `pnpm -C apps/web exec wrangler deploy --dry-run`. Don't pass `--config wrangler.jsonc`: Wrangler uses the Vite plugin's generated config.

**Trusted publishing:** Authorize `release.yml` for `chenxin-yan/fudokit` and the `crates-io` environment on [crates.io](https://crates.io/docs/trusted-publishing). Keep the GitHub environment restricted to `main`. If the environment requires reviewers, approve the pending deployment. Without that rule, merging the release PR is the last human step. No manual workflow dispatch is needed.

**Recovery:** Check the exact registry versions and the latest successful deployment before retrying. Allow for registry propagation. GitHub reruns use the original commit. If a newer release has deployed, don't rerun an older deployment over it.

- For a Rust-only failure, fix the cause and rerun the failed jobs on the same release commit. The registry check skips an already published version.
- If the npm `publish` job succeeded, fix the downstream failure and rerun only failed jobs. If only the registry check or website deployment failed, rerun just `deploy-web`.
- If `publish` failed but the npm version exists, don't retry the upload. Check its provenance against the release commit and repair any missing tag or GitHub release. The Rust and web jobs may have been skipped. The next successful npm release checks for an unpublished crate and deploys the site. Review any pending Rust changes before merging it.
- Never republish an existing version. A yanked crate requires a new version.

### Tests and tooling

Vite+ runs each project's `:task` definitions from its own `vite.config.ts` (`packages/fudokit/vite.config.ts`, `crates/fudokit/vite.config.ts`, and `apps/web/vite.config.ts`). Shared type checks and cache inputs live in `vite.shared.ts`. From the root, run `pnpm --filter fudokit pack` to prepare a library tarball.

CI runs these jobs in parallel. All must pass:

- **Checks** runs `pnpm check` and `pnpm build`, then checks the generated route tree.
- **Tests (tlc)** and **Tests (tla-ts)** both run `pnpm --filter fudokit test`. CI sets `FUDOKIT_TEST_PROVIDER` to select the provider. Only the TLC job builds the standalone Rust payment fixture.
- **Tests (Rust SDK)** runs `pnpm --filter @fudo/rust test` with TLC. It builds the TypeScript bridge and runs the live Rust integration tests on a separate runner.
- **Packages** runs `pnpm verify:packages` without restoring a Cargo cache.

Checks and the Rust-backed test jobs reuse Cargo dependencies, not test results. Only successful jobs on pushes to `main` save caches. Local `pnpm test` still runs the workspace suites sequentially.

In `packages/fudokit/test/`, group tests by feature. Use `*.test.ts` for Vitest and `*.test-d.ts` for compiler-only checks. Put shared helpers in `support/` and test inputs and child programs in `fixtures/`. Reserve `consumer/` for the separate TypeScript project that checks the built package with both `exactOptionalPropertyTypes` settings.

The TLA-ts job runs `verification/`, `conformance/` and `package/` plus any `*tla-ts*.test.ts` file under `test/`. The TLC job runs all tests except those named `*tla-ts*.test.ts`. Use `conformance/` for implementation checks that exercise both providers and `testing/` for the driver, wire format and artifact identities. `pnpm test` fails if it finds no tests.

Run `pnpm test` locally without Java to exercise TLA-ts (`tla@0.0.24`, installed as a workspace dev dependency) and the non-ignored Rust unit tests. Without `TLA2TOOLS_JAR`, the JVM and live Rust bridge cases are skipped.

To run the TLC integration, consumer implementation and live Rust bridge suites too, install Java 21 and set `TLA2TOOLS_JAR` to the absolute path of a [trusted JAR](apps/web/content/docs/tlc.mdx#official-tlc-reference-checker). Set `TLC_JAVA` if `java` on your `PATH` is not Java 21.

**Upgrading from FudoKit 0.1.0?** Its TLC build (`2026.12.16.022133`) can pass ordinary checks but fails the [fair-cycle test](packages/fudokit/test/verification/tlc.test.ts) with `Invalid TLC liveness loop`. Point `TLA2TOOLS_JAR` at [the build CI uses](.github/actions/setup-tlc/action.yml) (`2026.12.24.201134`) or another build with the [upstream fix](https://github.com/tlaplus/tlaplus/issues/1559). Only CI pins an exact build.

When updating the CI fixture, verify the upstream extension archive and extracted JAR checksums independently and run both provider suites, the live Rust bridge and the packed consumers.

To run the standalone cross-language Rust fixture checks locally, build `packages/fudokit/test/fixtures/payment/rust` with Cargo and set `FUDOKIT_PAYMENT_FIXTURE` to the absolute binary path before running `pnpm test`. CI builds and wires this fixture automatically. Ordinary TypeScript consumers do not need Cargo.

`pnpm verify:packages` requires Java 21 and an exported `TLA2TOOLS_JAR` (it fails immediately if `TLA2TOOLS_JAR` is unset). It runs `packages/fudokit/test/verify-package.sh` — packing `fudokit`, checking both `exactOptionalPropertyTypes` settings, and running the installed consumer suite twice (first with TLC and no `tla` peer, then with `tla@0.0.24` and no TLC configuration) — plus `cargo publish --registry crates-io --locked --dry-run` in `crates/fudokit`.

To change a tool version, edit `package.json`, then run `mise lock` and commit both files.
