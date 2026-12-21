import { defineConfig } from 'vite-plus';

import { taskInputs, typecheck } from '../../vite.shared.ts';

export default defineConfig({
  pack: {
    // Separate chunks keep declaration setup and verification out of unrelated imports.
    // Only the subpaths in package.json are public.
    entry: [
      'src/index.ts',
      'src/Checker.ts',
      'src/Expr.ts',
      'src/Spec.ts',
      'src/schema-public.ts',
      'src/Tlc.ts',
      'src/model/builder.ts',
      'src/verification/check.ts',
    ],
    dts: true,
    format: ['esm'],
    sourcemap: true,
  },
  test: { testTimeout: 20_000 },
  run: {
    tasks: {
      ...typecheck,
      'build:task': {
        command: 'vp pack',
        cache: { input: [...taskInputs], output: ['dist/**'] },
      },
      'test:task': {
        dependsOn: ['build:task'],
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
