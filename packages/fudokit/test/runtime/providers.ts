import { Effect } from 'effect';
import type { Layer } from 'effect';
import { describe } from 'vite-plus/test';

import { Spec } from '../../src/index.ts';
import type { Checker } from '../../src/index.ts';
import { Tlc } from '../../src/Tlc.ts';

// Only the test entry point selects installed providers. Shared cases never read process.env.
export const tlcOptions = { java: process.env.TLC_JAVA ?? 'java', jar: process.env.TLA2TOOLS_JAR ?? '' };

export function checkWith(layer: Layer.Layer<Checker, Spec.CheckerError>) {
  return <E, R>(build: Effect.Effect<Spec.Model, E, R>, options?: Spec.CheckOptions) =>
    Spec.check(build, options).pipe(Effect.provide(layer));
}

export const tlc = Tlc.layer(tlcOptions);
const providers = [{ name: 'TLC', enabled: !!tlcOptions.jar, layer: tlc }];

export function conformance(
  suite: string,
  cases: (check: ReturnType<typeof checkWith>, layer: Layer.Layer<Checker, Spec.CheckerError>) => void,
) {
  for (const { name, enabled, layer } of providers) {
    describe.skipIf(!enabled)(name + ': ' + suite, () => {
      cases(checkWith(layer), layer);
    });
  }
}
