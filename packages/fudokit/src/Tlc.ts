import { Effect, Layer } from 'effect';

import { Checker, CheckerError } from './Checker.ts';
import { decode } from './internal/report.ts';
import { run } from './internal/runner.ts';
import type { Options } from './internal/runner.ts';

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
    run: (artifacts, options) => Effect.flatMap(run(artifacts, { ...options, java, jar }), decode),
  });
}
