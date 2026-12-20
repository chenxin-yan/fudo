# Fudo

Fudo is a formal verification toolkit in TypeScript and Effect. From one typed specification of how a system may behave and what must always hold, Fudo simulates the system deterministically, checks it with the TLA+ model checker and replays traces from real implementations, in any language, against it.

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

### Website

The private `website/` workspace uses [TanStack Start](https://tanstack.com/start) and [Fumadocs](https://www.fumadocs.dev/docs/tanstack-start), deployed to `fudokit.com` on [Cloudflare Workers](https://developers.cloudflare.com/workers/framework-guides/web-apps/tanstack-start/). Run these commands from the repository root:

```sh
pnpm --filter fudo-website dev           # http://localhost:3000
pnpm --filter fudo-website build
pnpm --filter fudo-website preview       # run the built Worker locally
pnpm --filter fudo-website check:deploy  # validate the Worker without publishing
```

Edit pages in `website/content/docs/`. When you add or rename routes in `website/src/routes/`, run `dev` or `build` and commit the regenerated `website/src/routeTree.gen.ts`.

For [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/), make sure `fudokit.com` is an active zone in your Cloudflare account (`website/wrangler.jsonc` attaches the custom domain and disables `workers.dev`), then connect the repository with:

| Setting                                                                                  | Value                                                                |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Worker                                                                                   | `fudo-website`                                                       |
| Production branch                                                                        | `main`                                                               |
| Root directory                                                                           | `website`                                                            |
| Build variables                                                                          | `NODE_VERSION=26.14.0`, `SKIP_DEPENDENCY_INSTALL=1`                  |
| Build command                                                                            | `pnpm install --frozen-lockfile && pnpm build`                       |
| Deploy command                                                                           | `pnpm exec wrangler deploy`                                          |
| [Watch paths](https://developers.cloudflare.com/workers/ci-cd/builds/build-watch-paths/) | `website/*`, `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml` |

Do not pass `--config wrangler.jsonc` to `wrangler deploy`; Wrangler uses the Vite plugin's generated config. Keep `NODE_VERSION` in sync with `package.json` when updating Node, and leave preview builds off unless you also enable `preview_urls` in `website/wrangler.jsonc`.

### Tests and tooling

Name tests `*.test.ts` and put them in `test/unit/` or `test/runtime/`. Vitest also discovers tests next to the code in `src/`. `pnpm test` fails if it finds no tests.

To change a tool version, edit `package.json`, then run `mise lock` and commit both files.

## License

[MIT](LICENSE)
