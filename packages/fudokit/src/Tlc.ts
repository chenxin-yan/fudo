import { Effect, Layer } from 'effect';

import { Checker, CheckerError } from './Checker.ts';
import { decode } from './internal/report.ts';
import type { Options } from './internal/runner.ts';

export type { Options };

/** Supply the official checker explicitly. Authoring a spec does not load Node's process APIs. */
export function layer({ jar, java }: Options): Layer.Layer<Checker, CheckerError> {
  return Layer.effect(
    Checker,
    Effect.gen(function* () {
      if (!jar || !java) {
        return yield* new CheckerError({ message: 'Provide java and the official TLC v1.8.0 jar to Tlc.layer' });
      }
      const { run } = yield* Effect.tryPromise({
        try: () => import('./internal/runner.ts'),
        catch: cause => new CheckerError({ message: 'Cannot load the Node TLC runner: ' + String(cause) }),
      });
      return Checker.of({
        run: (artifacts, options) => Effect.flatMap(run(artifacts, { ...options, java, jar }), decode),
      });
    }),
  );
}
