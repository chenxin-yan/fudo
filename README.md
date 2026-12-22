# FudoKit

**One spec. Check the design. Test the implementation.**

Describe a finite protocol in TypeScript. Check its design with official TLC or TLA-ts. Then drive a real TypeScript or Rust implementation and check its observed histories against the same rules. The application does not need a FudoKit dependency.

## Try it

Install the TypeScript package with `npm install -D fudokit`. For Rust tests, also run `cargo add --dev fudokit`.

- [Quickstart: find a double discount](https://fudokit.com/docs/checkout)
- [Test a ticket checkout](https://fudokit.com/docs/tickets)
- [Test an implementation](https://fudokit.com/docs/testing)
- [Rust adapter](https://fudokit.com/docs/rust)

[Contributing](CONTRIBUTING.md) · [Roadmap](https://github.com/chenxin-yan/fudokit/issues/3) · [MIT](LICENSE)

## Workspace

- [`packages/fudokit`](packages/fudokit) — TypeScript library.
- [`crates/fudokit`](crates/fudokit) — Rust test adapter.
- [`apps/web`](apps/web) — website and documentation handbook.
