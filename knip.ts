import { defineConfig } from 'knip/config';

export default defineConfig({
  treatConfigHintsAsErrors: true,
  ignoreDependencies: [
    // AGENTS.md points to the version-matched guides and source under node_modules/effect.
    'effect',
    // The Changesets actions in release.yml and changeset-status.yml run the installed CLI.
    '@changesets/cli',
  ],
});
