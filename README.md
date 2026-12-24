# FudoKit

**One spec. Check the design. Test the implementation.**

Describe a finite protocol in TypeScript. Check its design with TLA-ts or official TLC. Then drive a real TypeScript or Rust implementation and check its observed histories against the same rules. The application does not need a FudoKit dependency.

## Try it

Start with TLA-ts, the recommended checker for Node.js. Run `npm install -D --save-exact fudokit tla@0.0.24`. No Java installation is needed. For Rust tests, also run `cargo add --dev fudokit`.

- [Quickstart: find a double discount](https://fudokit.com/docs/checkout)
- [Test a ticket checkout](https://fudokit.com/docs/tickets)
- [Test an implementation](https://fudokit.com/docs/testing)
- [Rust adapter](https://fudokit.com/docs/rust)

[Contributing](CONTRIBUTING.md) · [Roadmap](https://github.com/chenxin-yan/fudokit/issues/3) · [MIT](LICENSE)

## Workspace

- [`packages/fudokit`](packages/fudokit) — TypeScript library.
- [`crates/fudokit`](crates/fudokit) — Rust test adapter.
- [`apps/web`](apps/web) — website and documentation handbook.
