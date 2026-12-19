import { defineConfig } from 'knip/config';

export default defineConfig({
  treatConfigHintsAsErrors: true,
  // The release workflow runs the Changesets CLI through the upstream actions.
  ignoreDependencies: ['@changesets/cli'],
});
