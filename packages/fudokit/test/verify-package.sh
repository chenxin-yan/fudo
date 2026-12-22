#!/usr/bin/env bash
set -euo pipefail

# pnpm enters the package before running this script. Resolve paths from its caller.
caller=${INIT_CWD:-$PWD}
: "${TLA2TOOLS_JAR:?Set TLA2TOOLS_JAR to the official TLC v1.8.0 JAR}"
[[ "$TLA2TOOLS_JAR" = /* ]] || export TLA2TOOLS_JAR="$caller/$TLA2TOOLS_JAR"
if [[ ${TLC_JAVA:-java} == */* && $TLC_JAVA != /* ]]; then
  export TLC_JAVA="$caller/$TLC_JAVA"
fi

consumer=$(mktemp -d)
trap 'rm -rf -- "$consumer"' EXIT
pnpm pack --pack-destination "$consumer"
mkdir -p "$consumer"/{consumer,fixtures/payment,node_modules/fudokit}
cp test/consumer/{billing,payment,reservation,sqlite,workflow.test}.ts "$consumer/consumer/"
cp test/consumer/rules.test.ts "$consumer/rules.ts"
cp test/fixtures/payment/scenario.json "$consumer/fixtures/payment/"

# Smoke-test the exact archive before installing any dev tools.
(
  cd "$consumer"
  npm init --yes
  npm pkg set type=module scripts.test=vitest
  tar -xzf fudokit-*.tgz --strip-components=1 -C node_modules/fudokit
  test ! -e node_modules/vitest
  test ! -L node_modules/fudokit
  node --input-type=module -e 'import { Spec } from "fudokit"; import { Payment } from "./consumer/payment.ts"; await Spec.build(Payment())'
)

pnpm --filter fudokit deploy --optional --ignore-scripts --frozen-lockfile "$consumer/tools"
(
  cd "$consumer"
  ln -s ../tools/node_modules/{@types,typescript,vitest,.bin} node_modules/
  test ! -e node_modules/effect
  for exact in true false; do
    ./node_modules/.bin/tsc --ignoreConfig --noEmit --strict --allowImportingTsExtensions --module nodenext --types node --target esnext --exactOptionalPropertyTypes "$exact" consumer/*.ts
    # Exported rule helpers must be nameable outside the package, and readable by a second consumer.
    ./node_modules/.bin/tsc --ignoreConfig --strict --module nodenext --types node --target esnext --exactOptionalPropertyTypes "$exact" --declaration --emitDeclarationOnly rules.ts
    ./node_modules/.bin/tsc --ignoreConfig --strict --module nodenext --types node --target esnext --exactOptionalPropertyTypes "$exact" --noEmit rules.d.ts
  done
  # Runtime discovery must collect the suite without launching the JVM.
  JAVA_TOOL_OPTIONS="-Xlog:arguments=trace:file=$PWD/discovery-jvm.log" npm test -- list --no-static-parse --json=collected.json
  grep -Fq 'payment retries' collected.json
  test ! -e discovery-jvm.log
  npm test -- run
)
