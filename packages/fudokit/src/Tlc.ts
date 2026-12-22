import { CheckerError } from './Checker.ts';
import type { Checker, CheckOptions } from './Checker.ts';
import { decode } from './tlc/decode.ts';
import { run } from './tlc/runner.ts';
import type { Options } from './tlc/runner.ts';

export type { Options as TlcOptions };

/** The Node.js provider for a provisioned official TLC distribution. */
export function createTlcChecker({ jar, java }: Options): Checker {
  return {
    async run(artifacts, { signal, timeoutMs }: CheckOptions = {}) {
      signal?.throwIfAborted();
      if (typeof jar !== 'string' || !jar || typeof java !== 'string' || !java) {
        throw new CheckerError({ message: 'Provide java and the official TLC v1.8.0 jar to createTlcChecker' });
      }
      return decode(await run(artifacts, { signal, timeoutMs, java, jar }));
    },
  };
}
