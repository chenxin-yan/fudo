import { CheckerError } from './Checker.ts';
import type { Checker, CheckOptions } from './Checker.ts';
import { decode } from './tlc/decode.ts';
import { run } from './tlc/runner.ts';
import type { Options as Paths } from './tlc/runner.ts';

export type Options = Partial<Paths>;

/** Use a trusted JAR supplied by the caller or TLA2TOOLS_JAR. Java starts only when checking. */
export function checker({
  java = process.env.TLC_JAVA ?? 'java',
  jar = process.env.TLA2TOOLS_JAR,
}: Options = {}): Checker {
  return {
    async run(artifacts, { signal, timeoutMs }: CheckOptions = {}) {
      signal?.throwIfAborted();
      if (typeof jar !== 'string' || !jar) {
        throw new CheckerError({ message: 'Provide a trusted TLC JAR via Tlc.checker({ jar }) or TLA2TOOLS_JAR' });
      }
      if (typeof java !== 'string' || !java) {
        throw new CheckerError({ message: 'Provide a Java executable via Tlc.checker({ java }) or TLC_JAVA' });
      }
      return decode(await run(artifacts, { signal, timeoutMs, java, jar }));
    },
  };
}
