import { Effect, Layer } from 'effect';

import { Checker, CheckerError } from './Checker.ts';
import type { QueryResult } from './Checker.ts';
import { decode } from './tlc/decode.ts';
import { run } from './tlc/runner.ts';
import type { Options } from './tlc/runner.ts';

export type { Options as TlcOptions };

export const Tlc = { layer } as const;

/** The Node.js provider for a provisioned official TLC distribution. */
function layer({ jar, java }: Options): Layer.Layer<Checker, CheckerError> {
  if (!jar || !java) {
    return Layer.effect(
      Checker,
      Effect.fail(new CheckerError({ message: 'Provide java and the official TLC v1.8.0 jar to Tlc.layer' })),
    );
  }
  return Layer.succeed(Checker, {
    // TODO: Remove this bridge when Checker.run returns a Promise. Interruption must await JVM cleanup.
    run: (artifacts, options) =>
      Effect.callback<QueryResult, CheckerError>((resume, signal) => {
        const settled = run(artifacts, { ...options, java, jar, signal })
          .then(decode)
          .then(
            result => resume(Effect.succeed(result)),
            (error: unknown) => resume(error instanceof CheckerError ? Effect.fail(error) : Effect.die(error)),
          );
        return Effect.promise(() => settled);
      }),
  });
}
