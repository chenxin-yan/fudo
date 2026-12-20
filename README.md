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

The private `website/` workspace uses [TanStack Start](https://tanstack.com/start) and [Fumadocs](https://www.fumadocs.dev/docs/tanstack-start). Run these commands from the repository root:

```sh
pnpm --filter fudo-website dev    # http://localhost:3000
pnpm --filter fudo-website build
pnpm --filter fudo-website preview  # run the built Worker locally
pnpm --filter fudo-website check:deploy  # validate the build without publishing
```

Edit pages in `website/content/docs/`. When you add or rename routes in `website/src/routes/`, run the dev server or build and commit the regenerated `website/src/routeTree.gen.ts`.

#### Cloudflare Workers Builds

The site runs on [Cloudflare Workers](https://developers.cloudflare.com/workers/framework-guides/web-apps/tanstack-start/). The Vite plugin builds the Worker and client assets together. Use the plugin's 1.x line with `wrangler.jsonc`; [2.x uses a different configuration format](https://github.com/cloudflare/workers-sdk/blob/main/packages/vite-plugin-cloudflare/CHANGELOG.md#200).

When ready to publish, connect the repository to [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) with these settings. Connecting a production branch can publish the site.

| Setting           | Value                                               |
| ----------------- | --------------------------------------------------- |
| Worker            | `fudo-website`                                      |
| Production branch | `main`                                              |
| Root directory    | `website`                                           |
| Build variables   | `NODE_VERSION=26.14.0`, `SKIP_DEPENDENCY_INSTALL=1` |
| Build command     | `pnpm install --frozen-lockfile && pnpm build`      |
| Deploy command    | `pnpm exec wrangler deploy`                         |

To avoid deploying on library-only updates, include `website/*`, `package.json`, `pnpm-workspace.yaml` and `pnpm-lock.yaml` in [build watch paths](https://developers.cloudflare.com/workers/ci-cd/builds/build-watch-paths/).

Keep the dashboard's `NODE_VERSION` in sync with the root `package.json` when updating the toolchain. Run the build and deploy commands in the same checkout. Wrangler follows the Vite plugin's generated configuration; do not pass `--config wrangler.jsonc` to the deploy command.

Leave preview builds off until you want branch previews. The first deployment can make the site public on `workers.dev` even if the repository is private. Attach `fudokit.com` separately and set `workers_dev: false` in the Wrangler config if you only want the custom domain.

### Tests and tooling

Name tests `*.test.ts` and put them in `test/unit/` or `test/runtime/`. Vitest also discovers tests next to the code in `src/`. `pnpm test` fails if it finds no tests.

To change a tool version, edit `package.json`, then run `mise lock` and commit both files.

## License

[MIT](LICENSE)
