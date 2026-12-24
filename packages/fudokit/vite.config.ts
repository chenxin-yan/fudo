import { resolve } from 'node:path';

import { defaultExclude, defineConfig } from 'vite-plus';

import { taskInputs, typecheck } from '../../vite.shared.ts';

const fixture = 'test/fixtures/payment/rust';
const binary = resolve(import.meta.dirname, fixture, 'target/debug/payment-fixture');

// CI reports independent results. Without a filter, Vitest discovers both providers.
const provider = process.env.FUDOKIT_TEST_PROVIDER;
const previewTests = 'test/**/*tla-ts*.test.ts';
const withFixture = process.env.CI && provider !== 'tla-ts';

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
  // Each integration test can start a JVM or a TLA-ts worker. Limit concurrent searches.
  test: {
    testTimeout: 20_000,
    maxWorkers: process.env.CI ? 1 : 3,
    ...(withFixture && { env: { FUDOKIT_PAYMENT_FIXTURE: binary } }),
    ...(provider === 'tlc' && { exclude: [...defaultExclude, previewTests] }),
    ...(provider === 'tla-ts' && { include: ['test/{conformance,package,verification}/**/*.test.ts', previewTests] }),
  },
  run: {
    tasks: {
      ...typecheck,
      'build:task': {
        command: 'vp pack',
        cache: { input: [...taskInputs], output: ['dist/**'] },
      },
      'verify:package:task': { command: 'bash test/verify-package.sh', cache: false },
      // This independent consumer intentionally does not depend on the Rust SDK.
      'test:fixture': {
        cwd: fixture,
        command: ['cargo test --locked --target-dir target', 'cargo build --locked --target-dir target'],
        cache: false,
      },
      'test:task': {
        dependsOn: withFixture ? ['build:task', 'test:fixture'] : ['build:task'],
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
