import { SemVer, SemVerRange, Version } from 'effect';
import manifest from 'fudokit/package.json' with { type: 'json' };
import { expect, it } from 'vite-plus/test';

it('declares the tested Effect version as a peer, not a runtime dependency', () => {
  const supported = SemVerRange.parseUnsafe(manifest.peerDependencies.effect);
  const installed = SemVer.parseUnsafe(Version.getCurrentVersion());
  expect(SemVerRange.matches(supported, installed)).toBe(true);
  expect(manifest).not.toHaveProperty('dependencies.effect');
});
