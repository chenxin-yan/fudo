import { CheckerError } from './Checker.ts';
import type { Checker, CheckOptions } from './Checker.ts';
import { decode } from './tlc/decode.ts';
import { run } from './tlc/runner.ts';
import type { Options as Paths } from './tlc/runner.ts';

export type Options = Partial<Paths>;

/** Capture explicit paths or environment defaults now; only start Java when checking. */
export function checker({
  java = process.env.TLC_JAVA ?? 'java',
  jar = process.env.TLA2TOOLS_JAR ?? './tla2tools.jar',
}: Options = {}): Checker {
  return {
    async run(artifacts, { signal, timeoutMs }: CheckOptions = {}) {
      signal?.throwIfAborted();
      if (typeof jar !== 'string' || !jar || typeof java !== 'string' || !java) {
        throw new CheckerError({ message: 'Provide java and the official TLC v1.8.0 jar to Tlc.checker' });
      }
      return decode(await run(artifacts, { signal, timeoutMs, java, jar }));
    },
  };
}
