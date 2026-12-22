#!/usr/bin/env bash
set -euo pipefail

# Changesets versions the private workspace package but doesn't edit Cargo files.
pnpm exec changeset version
git diff --quiet -- crates/fudokit/package.json && exit 0

cd crates/fudokit
version=$(jq -er 'select(.name == "@fudo/rust" and .private == true) | .version' package.json)
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 1

# Change only the package version, never a dependency or the minimum Rust version.
sed -i "/^\\[package\\]$/,/^\\[/ s/^version = .*/version = \"$version\"/" Cargo.toml
cargo update --package fudokit
cargo metadata --no-deps --locked --format-version 1 |
  jq -e --arg version "$version" '.packages | any(.name == "fudokit" and .version == $version)'
