#!/usr/bin/env bash
# The crate already exists. Only a valid sparse index without this version means "pending".
set -euo pipefail

curl --fail --silent --show-error --retry 3 --max-time 30 https://index.crates.io/fu/do/fudokit |
  jq --slurp --exit-status --raw-output --arg version "${1:?expected a crate version}" '
    if length == 0 or any(.[]; .name != "fudokit" or (.vers | type) != "string" or (.yanked | type) != "boolean")
    then error("Invalid crates.io index for fudokit")
    elif any(.[]; .vers == $version and .yanked)
    then error("This version of fudokit was yanked; release a new version")
    elif any(.[]; .vers == $version) then "published"
    else "pending"
    end'
