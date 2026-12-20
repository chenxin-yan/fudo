import { defineConfig } from 'vite-plus';

import { taskInputs, typecheck } from '../../vite.shared.ts';

export default defineConfig({
  pack: { entry: ['src/index.ts', 'src/Tlc.ts'], dts: true, format: ['esm'], sourcemap: true },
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
        command: ['tsc --project test/consumer/tsconfig.json', 'vp test run'],
        cache: false,
      },
    },
  },
});
