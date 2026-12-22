import { defineConfig } from 'vite-plus';

const live = process.env.CI || process.env.TLA2TOOLS_JAR;

export default defineConfig({
  run: {
    tasks: {
      // Cargo manages incremental compilation; don't cache its results again in Vite+.
      'build:task': { command: 'cargo build --locked', cache: false },
      'check:task': {
        command: ['cargo fmt --check', 'cargo clippy --locked --all-targets -- -D warnings'],
        cache: false,
      },
      'test:task': {
        // The live tests import the built bridge. They don't need to run the TypeScript tests.
        dependsOn: live ? ['fudokit#build:task'] : [],
        command: [
          live ? 'cargo test --locked -- --include-ignored --test-threads=1' : 'cargo test --locked',
          'cargo test --locked --lib --features serde_json/arbitrary_precision',
        ],
        cache: false,
      },
      'verify:package:task': {
        command: 'cargo publish --registry crates-io --locked --dry-run',
        cache: false,
      },
    },
  },
});
