# FudoKit

**One spec. Check the design. Test the implementation.**

Describe a finite protocol in TypeScript. Check its design with official TLC or the Java-free TLA-ts preview. Then drive a real TypeScript or Rust implementation and check its observed histories against the same rules. The application does not need a FudoKit dependency.

## Try it

[Install FudoKit and check a counter](packages/fudokit/README.md#try-a-model). The package guide works before publication and does not require a running website.

To read the handbook locally, follow [development setup](CONTRIBUTING.md#development), run `pnpm dev` from the repository root and open [the docs](http://localhost:3000/docs). The quickstart shows how two requests can apply a discount twice.

- [Local quickstart](http://localhost:3000/docs/checkout) · [Test an implementation](http://localhost:3000/docs/testing) · [Rust adapter](http://localhost:3000/docs/rust)
- [Contributing](CONTRIBUTING.md) · [Roadmap](https://github.com/chenxin-yan/fudokit/issues/3) · [MIT](LICENSE)

## Workspace

- [`packages/fudokit`](packages/fudokit) — TypeScript library.
- [`crates/fudokit`](crates/fudokit) — Rust test adapter.
- [`apps/web`](apps/web) — website and documentation handbook.
