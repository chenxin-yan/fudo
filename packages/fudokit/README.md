# FudoKit

**One spec. Check the design. Test the implementation.**

`fudokit` is the FudoKit TypeScript package for formal verification and model-based testing. Write a finite model in plain TypeScript, verify safety, reachability and progress properties with official TLC or the Java-free TLA-ts preview, and generate bounded test cases to check TypeScript or external and Rust implementation histories against the same spec.

## Install

```sh
npm install -D fudokit
```

Checking models and validating histories require either official TLC (Java 21 and the official `tla2tools.jar` release) or the Java-free TLA-ts preview (`npm install -D tla@0.0.24`). See the [checker setup guide](https://fudokit.com/docs/tlc).

## Links

- [Documentation](https://fudokit.com/docs)
- [Quickstart](https://fudokit.com/docs/checkout)
- [Testing implementations](https://fudokit.com/docs/testing)
- [TLC setup](https://fudokit.com/docs/tlc)
- [GitHub](https://github.com/chenxin-yan/fudokit) · [Issues](https://github.com/chenxin-yan/fudokit/issues)
