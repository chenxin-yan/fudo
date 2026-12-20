import type { ChildProcess } from 'node:child_process';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';

import { Effect, Predicate, Schema } from 'effect';

import type { Artifacts } from './compile.ts';

const digest = 'b6cd3c359d6b9f5ee8af6699fb8e0e87606cbbff644954fbe79fd8f4b68da6f7';
const args = [
  '-XX:+UseParallelGC',
  '-Xmx512m',
  '-Duser.language=en',
  '-Duser.country=US',
  '-showversion',
  '-cp',
  'tla2tools.jar',
  'tlc2.TLC',
  '-workers',
  '1',
  '-fp',
  '0',
  '-seed',
  '1',
  '-tool',
  '-dumpTrace',
  'json',
  'trace.json',
  'Model',
];

export interface CheckOptions {
  readonly jar?: string;
  readonly java?: string;
  /** Wall-clock budget for a checker process, including JVM startup. */
  readonly timeoutMs?: number;
}

export class CheckerError extends Schema.TaggedError<CheckerError>()('CheckerError', {
  message: Schema.String,
}) {}

function io<A>(message: string, task: () => Promise<A>) {
  return Effect.tryPromise({
    try: task,
    catch: cause => new CheckerError({ message: message + ': ' + String(cause) }),
  });
}

interface Output {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
}

function launch(cwd: string, java: string, options: CheckOptions) {
  return Effect.callback<Output, CheckerError>(resume => {
    let timedOut = false;
    let timer: NodeJS.Timeout | undefined;
    const closed = Promise.withResolvers<void>();
    let child: ChildProcess;
    try {
      child = execFile(java, args, { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
        clearTimeout(timer);
        closed.resolve();
        if (error && typeof error.code !== 'number' && !timedOut) {
          // execFile's message may include the full stderr, including Java option values.
          const reason = error.signal ?? error.code ?? 'process error';
          resume(Effect.fail(new CheckerError({ message: 'Cannot run Java 21: ' + reason })));
          return;
        }
        resume(Effect.succeed({ status: child.exitCode, stdout, stderr, timedOut }));
      });
    } catch (error) {
      resume(Effect.fail(new CheckerError({ message: 'Cannot run Java 21: ' + String(error) })));
      return;
    }
    if (options.timeoutMs !== undefined) {
      timer = setTimeout(() => {
        timedOut = child.kill('SIGKILL');
      }, options.timeoutMs);
    }
    // An interrupted caller must not leave Java running or race directory removal.
    return Effect.promise(() => {
      clearTimeout(timer);
      child.kill('SIGKILL');
      return closed.promise;
    });
  });
}

const execute = Effect.fnUntraced(function* (cwd: string, artifacts: Artifacts, options: CheckOptions) {
  const jar = options.jar ?? process.env.TLA2TOOLS_JAR;
  if (!jar) {
    return yield* new CheckerError({ message: 'Set TLA2TOOLS_JAR to the official TLC v1.8.0 tla2tools.jar' });
  }
  const bytes = yield* io('Cannot read TLC v1.8.0 JAR at ' + jar, () => readFile(jar));
  if (createHash('sha256').update(bytes).digest('hex') !== digest) {
    return yield* new CheckerError({ message: 'Expected the TLC v1.8.0 JAR with SHA-256 ' + digest });
  }
  // Execute the bytes we verified, not a path that may have changed since verification.
  yield* Effect.uninterruptible(
    io('Cannot prepare TLC files', async () => {
      await writeFile(join(cwd, 'tla2tools.jar'), bytes);
      await writeFile(join(cwd, 'Model.tla'), artifacts.module);
      await writeFile(join(cwd, 'Model.cfg'), artifacts.config);
    }),
  );
  const executable = options.java ?? 'java';
  const java = executable.includes('/') || executable.includes(sep) ? resolve(executable) : executable;
  const output = yield* launch(cwd, java, options);
  const messages = Array.from(
    output.stdout.matchAll(/@!@!@STARTMSG (\d+):(\d+) @!@!@\r?\n([\s\S]*?)\r?\n@!@!@ENDMSG \1 @!@!@/gu),
    match => ({ code: Number(match[1]), severity: Number(match[2]), text: match[3] ?? '' }),
  );
  if (!output.timedOut && output.status !== 0 && messages.length === 0) {
    // Java echoes environment options to stderr, including their values.
    if (/^Unrecognized (?:VM )?option[: ]/mu.test(output.stderr)) {
      return yield* new CheckerError({
        message:
          'Java failed to start: unrecognized JVM option. Check JAVA_TOOL_OPTIONS, JDK_JAVA_OPTIONS and _JAVA_OPTIONS.',
      });
    }
    if (
      [output.stdout, output.stderr].some(stream =>
        /^Error occurred during initialization of VM|^Error: Could not create the Java Virtual Machine/mu.test(stream),
      )
    ) {
      return yield* new CheckerError({ message: 'Java failed to start. Check JVM options and available memory.' });
    }
  }
  const trace = yield* io('Cannot read TLC trace', async () => {
    try {
      return await readFile(join(cwd, 'trace.json'), 'utf8');
    } catch (error) {
      if (Predicate.hasProperty(error, 'code') && error.code === 'ENOENT') {
        return;
      }
      throw error;
    }
  });
  return {
    artifacts,
    messages,
    trace,
    status: output.status,
    timedOut: output.timedOut,
    checker: {
      release: 'v1.8.0',
      sha256: digest,
      version: messages.find(m => m.code === 2262)?.text,
      jvm: output.stderr.match(/^(?:openjdk|java) version "[^"]+"/mu)?.[0] ?? '',
      command: [java, ...args],
      timeoutMs: options.timeoutMs,
    },
  };
});

export const run = Effect.fnUntraced(function* (
  artifacts: Artifacts,
  options: CheckOptions,
): Effect.fn.Return<Evidence, CheckerError> {
  if (
    options.timeoutMs !== undefined &&
    (!Number.isInteger(options.timeoutMs) || options.timeoutMs < 1 || options.timeoutMs > 2_147_483_647)
  ) {
    return yield* new CheckerError({ message: 'timeoutMs must be an integer in 1..2147483647' });
  }
  return yield* Effect.acquireUseRelease(
    io('Cannot create TLC directory', () => mkdtemp(join(tmpdir(), 'fudokit-'))),
    cwd => execute(cwd, artifacts, options),
    cwd => io('Cannot remove TLC directory', () => rm(cwd, { recursive: true, force: true })),
  );
});

export interface Evidence {
  readonly artifacts: Artifacts;
  readonly messages: ReadonlyArray<{ readonly code: number; readonly severity: number; readonly text: string }>;
  readonly trace: string | undefined;
  readonly status: number | null;
  readonly timedOut: boolean;
  readonly checker: {
    readonly release: string;
    readonly sha256: string;
    readonly version: string | undefined;
    readonly jvm: string;
    readonly command: ReadonlyArray<string>;
    readonly timeoutMs: number | undefined;
  };
}
