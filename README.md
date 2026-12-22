# FudoKit

**One spec. Check the design. Test the implementation.**

Describe a finite protocol in TypeScript. Check its design with official TLC or the Java-free TLA-ts preview. Then drive a real TypeScript or Rust implementation and check its observed histories against the same rules. The application does not need a FudoKit dependency.

## Try it

The `0.0.0` registry packages are placeholders. [Build a local package](apps/web/content/docs/tlc.mdx#install-fudokit), then [find and fix a double discount](apps/web/content/docs/checkout.mdx). The example uses two requests, one order and one rule.

To read the handbook locally, follow [development setup](CONTRIBUTING.md#development), run `pnpm dev` from the repository root and open [the docs](http://localhost:3000/docs).

- [Test an implementation](apps/web/content/docs/testing.mdx) · [Replay a saved case](apps/web/content/docs/retries.mdx) · [Rust adapter](apps/web/content/docs/rust.mdx)
- [Contributing](CONTRIBUTING.md) · [Roadmap](https://github.com/chenxin-yan/fudokit/issues/3) · [MIT](LICENSE)

## Workspace

- [`packages/fudokit`](packages/fudokit) — TypeScript library.
- [`crates/fudokit`](crates/fudokit) — Rust test adapter.
- [`apps/web`](apps/web) — website and documentation handbook.
