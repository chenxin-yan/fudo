import { resolve } from 'node:path';

import { defineConfig } from 'vite-plus';

import { taskInputs, typecheck } from '../../vite.shared.ts';

const fixture = 'test/fixtures/payment/rust';
const binary = resolve(import.meta.dirname, fixture, 'target/debug/payment-fixture');

export default defineConfig({
  pack: {
    // Separate chunks keep declaration setup and verification out of unrelated imports.
    // Only the subpaths in package.json are public.
    entry: [
      'src/index.ts',
      'src/checker-public.ts',
      'src/Expr.ts',
      'src/Spec.ts',
      'src/schema-public.ts',
      'src/tla-ts/worker.ts',
      'src/testing.ts',
      'src/bridge.ts',
      'src/model/builder.ts',
      'src/verification/check.ts',
    ],
    dts: true,
    format: ['esm'],
    sourcemap: true,
  },
  // Each integration worker starts its own JVMs. Bound contention without changing test budgets.
  test: {
    testTimeout: 20_000,
    ...(process.env.TLA2TOOLS_JAR && { maxWorkers: process.env.CI ? 1 : 3 }),
    ...(process.env.CI && { env: { FUDOKIT_PAYMENT_FIXTURE: binary } }),
  },
  run: {
    tasks: {
      ...typecheck,
      'build:task': {
        command: 'vp pack',
        cache: { input: [...taskInputs], output: ['dist/**'] },
      },
      'verify:package:task': { command: 'bash test/verify-package.sh', cache: false },
      'verify:tla-ts:task': {
        dependsOn: ['build:task'],
        command: [
          'env TLA2TOOLS_JAR= FUDOKIT_TLA_TS=1 vp test run test/runtime --maxWorkers=2',
          'bash test/verify-package.sh --tla-ts',
        ],
        cache: false,
      },
      // This independent consumer intentionally does not depend on the Rust SDK.
      'test:fixture': {
        cwd: fixture,
        command: ['cargo test --locked --target-dir target', 'cargo build --locked --target-dir target'],
        cache: false,
      },
      'test:task': {
        dependsOn: process.env.CI ? ['build:task', 'test:fixture'] : ['build:task'],
        command: [
          'tsc --project test/consumer/tsconfig.json',
          'tsc --project test/consumer/tsconfig.json --exactOptionalPropertyTypes false',
          'vp test run',
        ],
        cache: false,
      },
    },
  },
});
