import cloudflare from '@cloudflare/oxlint-config/vite-plus';
import { defineConfig } from 'vite-plus';

// What every cached task fingerprints besides the files it reads: the toolchain mise installs outside
// the repository, and the dependency versions.
const inputs = [
  { auto: true },
  { pattern: 'package.json', base: 'workspace' },
  { pattern: 'mise.toml', base: 'workspace' },
  { pattern: 'mise.lock', base: 'workspace' },
  { pattern: 'pnpm-lock.yaml', base: 'workspace' },
  { pattern: 'pnpm-workspace.yaml', base: 'workspace' },
  '!dist/**',
] as const;
// Non-emitting checks are fingerprinted, with nothing to restore.
const check = (command: string) => ({ command, cache: { input: [...inputs], output: [] } });

export default defineConfig({
  fmt: {
    singleQuote: true,
    printWidth: 120,
    arrowParens: 'avoid',
    sortImports: true,
    sortPackageJson: false,
    // mise generates its lock files; reformatting them would break their digests.
    ignorePatterns: ['.github/**', '.mise/**', 'mise.lock'],
  },
  lint: {
    extends: [cloudflare],
    env: cloudflare.env,
    ignorePatterns: cloudflare.ignorePatterns,
    options: { typeAware: true, typeCheck: true, reportUnusedDisableDirectives: 'error' },
    // Listing plugins replaces Oxlint's defaults, so keep them next to import.
    plugins: ['import', 'typescript', 'unicorn', 'oxc'],
    // Vitest requires parameter destructuring even when a fixture has no dependencies.
    overrides: [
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
  test: {
    include: ['test/{unit,runtime}/**/*.test.ts'],
    testTimeout: 20_000,
    // TODO: Remove once the first test lands, so a broken include pattern fails instead of passing.
    passWithNoTests: true,
  },
  pack: { entry: ['src/index.ts'], dts: true, format: ['esm'], sourcemap: true },
  run: {
    tasks: {
      'check:task': check('vp check'),
      'check:types:task': check('tsc --noEmit -p tsconfig.json'),
      'test:task': { command: 'vp test run', cache: false },
    },
  },
});
