import type { UserConfig } from 'vite-plus';

// Keep the task names distinct from the package scripts that invoke them.
type Tasks = NonNullable<NonNullable<UserConfig['run']>['tasks']>;

// File tracking alone cannot see the toolchain that mise installs outside the workspace.
export const taskInputs = [
  { auto: true },
  { pattern: 'package.json', base: 'workspace' },
  { pattern: 'mise.toml', base: 'workspace' },
  { pattern: 'mise.lock', base: 'workspace' },
  { pattern: 'pnpm-lock.yaml', base: 'workspace' },
  { pattern: 'pnpm-workspace.yaml', base: 'workspace' },
  '!dist/**',
] as const;

export const typecheck = {
  'check:types:task': { command: 'tsc --noEmit', cache: { input: [...taskInputs], output: [] } },
} satisfies Tasks;
