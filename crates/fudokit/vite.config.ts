import { defineConfig } from 'vite-plus';

const live = process.env.CI || process.env.TLA2TOOLS_JAR;

export default defineConfig({
  run: {
    tasks: {
      'test:task': {
        // The live tests import the built bridge. They don't need to run the TypeScript tests.
        dependsOn: live ? ['fudokit#build:task'] : [],
        command: [
          live ? 'cargo test --locked -- --include-ignored --test-threads=1' : 'cargo test --locked',
          'cargo test --locked --lib --features serde_json/arbitrary_precision',
        ],
        cache: false,
      },
    },
  },
});
