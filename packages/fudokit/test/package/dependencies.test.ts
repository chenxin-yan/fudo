import manifest from 'fudokit/package.json' with { type: 'json' };
import { expect, it } from 'vite-plus/test';

it('does not require an Effect installation', () => {
  for (const group of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
    expect(manifest).not.toHaveProperty([group, 'effect']);
  }
});
