import { describe } from 'vite-plus/test';

import { Tlc, TlaTs } from '../../src/checker-public.ts';
import type { CheckOptions } from '../../src/Checker.ts';
import type { Checker } from '../../src/index.ts';
import { Spec } from '../../src/index.ts';

// Only the test entry point selects installed providers. Shared cases never read process.env.
export const tlcOptions = { java: process.env.TLC_JAVA ?? 'java', jar: process.env.TLA2TOOLS_JAR ?? '' };

type Metadata = Spec.Instance extends Spec.Instance<string, infer M> ? M : never;

export function checkWith(checker: Checker) {
  return <M extends Metadata>(instance: Spec.Instance<string, M>, options?: CheckOptions) =>
    Spec.check(instance, { ...options, checker });
}

// Limit a single obligation while still running the real provider for every search.
export function limitQuery(checker: Checker, selected: (artifacts: Parameters<Checker['run']>[0]) => boolean) {
  return checkWith({
    run: (artifacts, options) => checker.run(artifacts, selected(artifacts) ? { ...options, timeoutMs: 1 } : options),
  });
}

export const tlc = Tlc.checker(tlcOptions);
const providers = [
  { name: 'TLC', enabled: !!tlcOptions.jar, checker: tlc },
  { name: 'TLA-ts', enabled: process.env.FUDOKIT_TLA_TS === '1', checker: TlaTs.checker() },
];

export function conformance(suite: string, cases: (check: ReturnType<typeof checkWith>, checker: Checker) => void) {
  for (const { name, enabled, checker } of providers) {
    describe.skipIf(!enabled)(name + ': ' + suite, () => {
      cases(checkWith(checker), checker);
    });
  }
}
