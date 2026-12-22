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
cp test/consumer/{billing,payment,reservation,sqlite,workflow,workflow.tlc.test,workflow.tla-ts.test}.ts "$consumer/consumer/"
cp test/consumer/rules.test.ts "$consumer/rules.ts"
cp test/consumer/testing.test-d.ts "$consumer/testing.ts"
cp test/fixtures/payment/scenario.json "$consumer/fixtures/payment/"

# Smoke-test the exact archive before installing any dev tools.
(
  cd "$consumer"
  npm init --yes
  npm pkg set type=module scripts.test=vitest
  tar -xzf fudokit-*.tgz --strip-components=1 -C node_modules/fudokit
  test ! -e node_modules/vitest
  test ! -L node_modules/fudokit
  test ! -e node_modules/tla
  node --input-type=module <<'JS'
import { rejects } from 'node:assert/strict';
import { Spec } from 'fudokit';
import { TlaTs } from 'fudokit/checker';
import { Payment } from './consumer/payment.ts';
const payment = await Spec.build(Payment());
await rejects(Spec.check(payment, { checker: TlaTs.checker() }), {
  name: 'CheckerError', message: /Install tla@0\.0\.24/,
});
JS
)

pnpm --filter fudokit deploy --optional --ignore-scripts --frozen-lockfile "$consumer/tools"
(
  cd "$consumer"
  ln -s ../tools/node_modules/{@types,typescript,vitest,.bin} node_modules/
  test ! -e node_modules/effect
  for exact in true false; do
    ./node_modules/.bin/tsc --ignoreConfig --noEmit --strict --allowImportingTsExtensions --module nodenext --types node --target esnext --exactOptionalPropertyTypes "$exact" consumer/*.ts
    # Exported rule and testing helpers must be nameable outside the package, and readable by a second consumer.
    # Keep imports from one public entry point from masking a missing type export in another.
    for fixture in rules testing; do
      ./node_modules/.bin/tsc --ignoreConfig --strict --module nodenext --types node --target esnext --exactOptionalPropertyTypes "$exact" --declaration --emitDeclarationOnly "$fixture.ts"
      ./node_modules/.bin/tsc --ignoreConfig --strict --module nodenext --types node --target esnext --exactOptionalPropertyTypes "$exact" --noEmit "$fixture.d.ts"
    done
  done
  # Runtime discovery must collect the suite without launching the JVM.
  JAVA_TOOL_OPTIONS="-Xlog:arguments=trace:file=$PWD/discovery-jvm.log" npm test -- list --no-static-parse --json=collected.json
  grep -Fq 'payment retries' collected.json
  test ! -e discovery-jvm.log
  # Check the same tarball first without the optional peer, then without TLC.
  npm test -- run consumer/workflow.tlc.test.ts
  ln -s ../tools/node_modules/tla node_modules/
  unset TLA2TOOLS_JAR
  TLC_JAVA='' npm test -- run consumer/workflow.tla-ts.test.ts
)
