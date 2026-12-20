# Fudo

Fudo is a formal verification toolkit in TypeScript and Effect. From one typed specification of how a system may behave and what must always hold, Fudo simulates the system deterministically, checks it with the TLA+ model checker and replays traces from real implementations, in any language, against it.

Fudo is in early development: nothing is usable yet. The private workspace root manages two projects:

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

### Web

The web app uses [TanStack Start](https://tanstack.com/start) and [Fumadocs](https://www.fumadocs.dev/docs/tanstack-start), targeting `fudokit.com` on [Cloudflare Workers](https://developers.cloudflare.com/workers/framework-guides/web-apps/tanstack-start/). Run these commands from the repository root:

```sh
pnpm dev                        # http://localhost:3000
pnpm --filter web build         # build only the web app
pnpm --filter web preview       # run the built Worker locally
```

Edit pages in `apps/web/content/docs/`. When you add or rename routes in `apps/web/src/routes/`, run `pnpm dev` or `pnpm build` and commit the regenerated `apps/web/src/routeTree.gen.ts`.

For [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/), make sure `fudokit.com` is an active zone in your Cloudflare account (`apps/web/wrangler.jsonc` attaches the custom domain and disables `workers.dev`), then connect the repository with:

| Setting                                                                                  | Value                                                                                   |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Worker                                                                                   | `fudo-website`                                                                          |
| Production branch                                                                        | `main`                                                                                  |
| Root directory                                                                           | `apps/web`                                                                              |
| Build variables                                                                          | `NODE_VERSION=26.14.0`, `SKIP_DEPENDENCY_INSTALL=1`                                     |
| Build command                                                                            | `pnpm install --frozen-lockfile && pnpm build`                                          |
| Deploy command                                                                           | `pnpm exec wrangler deploy`                                                             |
| [Watch paths](https://developers.cloudflare.com/workers/ci-cd/builds/build-watch-paths/) | `apps/web/*`, `vite.shared.ts`, `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml` |

To inspect the built Worker without publishing, run `pnpm -C apps/web exec wrangler deploy --dry-run` after building. Don't pass `--config wrangler.jsonc`: Wrangler uses the Vite plugin's generated config. Keep `NODE_VERSION` in sync with `package.json` when updating Node. Leave preview builds off unless you [configure Worker Previews](https://developers.cloudflare.com/workers/previews/configuration/) in `apps/web/wrangler.jsonc`.

### Tests and tooling

Vite+ runs each project's `:task` definitions from its own `vite.config.ts`. Shared type checks and cache inputs live in `vite.shared.ts`. From the root, run `pnpm --filter fudokit pack` to prepare a library tarball.

In `packages/fudokit`, name tests `*.test.ts` and put them in `test/unit/` or `test/runtime/`. Vitest also discovers tests next to the code in `src/`. `pnpm test` fails if it finds no tests.

To change a tool version, edit `package.json`, then run `mise lock` and commit both files.

## License

[MIT](LICENSE)
