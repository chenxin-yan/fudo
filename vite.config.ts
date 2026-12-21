import cloudflare from '@cloudflare/oxlint-config/vite-plus';
import { defineConfig } from 'vite-plus';

import { taskInputs, typecheck } from './vite.shared.ts';

// TanStack Start owns this generated file. Check it by regenerating it in CI.
const routeTree = 'apps/web/src/routeTree.gen.ts';

// Cargo owns incremental builds and the pinned Rust toolchain, not Vite's JS cache.
const rust = { cwd: 'crates/fudokit', cache: false } as const;

export default defineConfig({
  fmt: {
    singleQuote: true,
    printWidth: 120,
    arrowParens: 'avoid',
    sortImports: true,
    sortPackageJson: false,
    // mise generates its lock files; reformatting them would break their digests.
    ignorePatterns: ['.github/**', '.mise/**', 'mise.lock', routeTree],
  },
  lint: {
    extends: [cloudflare],
    env: cloudflare.env,
    ignorePatterns: [...cloudflare.ignorePatterns, routeTree],
    options: { typeAware: true, typeCheck: true, reportUnusedDisableDirectives: 'error' },
    // Listing plugins replaces Oxlint's defaults, so keep them next to import.
    plugins: ['import', 'typescript', 'unicorn', 'oxc'],
    overrides: [
      // The generated tree imports the router's type to register it with TanStack Start.
      { files: ['apps/web/src/router.tsx'], rules: { 'import/no-cycle': ['error', { ignoreTypes: true }] } },
      // TanStack Router signals a missing page with a typed object, not an Error subclass.
      {
        files: ['apps/web/src/routes/docs/$.tsx'],
        rules: {
          'typescript/only-throw-error': [
            'error',
            {
              allow: [{ from: 'package', package: '@tanstack/router-core', name: 'NotFoundError' }],
            },
          ],
        },
      },
      // Vitest requires parameter destructuring even when a fixture has no dependencies.
      { files: ['**/*.test.ts'], rules: { 'no-empty-pattern': ['error', { allowObjectPatternsAsParameters: true }] } },
    ],
    // Oxlint's default severity for correctness is a warning, which exits 0.
    categories: { correctness: 'error' },
    rules: {
      'import/no-cycle': ['error', { ignoreTypes: false }],
      'typescript/consistent-type-exports': 'error',
      'typescript/no-deprecated': 'error',
      'typescript/prefer-optional-chain': 'error',
      'vitest/valid-expect': ['error', { maxArgs: 2 }],
    },
  },
  test: { projects: ['packages/*'] },
  run: {
    tasks: {
      ...typecheck,
      'build:task': { ...rust, command: 'cargo build --locked' },
      'check:rust': {
        ...rust,
        command: ['cargo fmt --check', 'cargo clippy --locked --all-targets -- -D warnings'],
      },
      'test:task': {
        ...rust,
        // Both suites use the same built bridge and launch TLC. Don't run them concurrently.
        dependsOn: ['fudokit#test:task'],
        command: [
          process.env.CI || process.env.TLA2TOOLS_JAR
            ? 'cargo test --locked -- --include-ignored --test-threads=1'
            : 'cargo test --locked',
          'cargo test --locked --lib --features serde_json/arbitrary_precision',
        ],
      },
      // Type-aware lint resolves the consumer tests through the package exports.
      'check:task': {
        dependsOn: ['fudokit#build:task', 'check:rust'],
        command: 'vp check',
        cache: { input: [...taskInputs], output: [] },
      },
    },
  },
});
