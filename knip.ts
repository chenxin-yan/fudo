import { defineConfig } from 'knip/config';

export default defineConfig({
  treatConfigHintsAsErrors: true,
  // AGENTS.md points to the version-matched guides and source under node_modules/effect.
  ignoreDependencies: ['effect'],
});
