import { addAbortListener } from 'node:events';
import { readFileSync } from 'node:fs';
import { Worker } from 'node:worker_threads';

import type { CheckOptions as NativeOptions, CheckResult } from 'tla';

import { CheckerError } from './Checker.ts';
import type { Checker, CheckOptions, QueryResult } from './Checker.ts';
import { decode } from './tla-ts/decode.ts';
import type { TlaTsEvidence } from './tla-ts/evidence.ts';
import type { Artifacts } from './tla/compile.ts';

const version = '0.0.24';

function requireEngine() {
  const message = 'Install tla@' + version + ' to use TlaTs.checker';
  let pkg: unknown;
  try {
    pkg = JSON.parse(readFileSync(new URL(import.meta.resolve('tla/package.json')), 'utf8'));
  } catch (error) {
    throw new CheckerError({ message }, { cause: error });
  }
  if (!pkg || typeof pkg !== 'object' || !('version' in pkg) || pkg.version !== version) {
    throw new CheckerError({ message });
  }
}

async function search(options: NativeOptions, { signal, timeoutMs }: CheckOptions): Promise<CheckResult | undefined> {
  const started = performance.now();
  const workerPath = import.meta.url.endsWith('.ts') ? './tla-ts/worker.ts' : './tla-ts/worker.mjs';
  const worker = new Worker(new URL(workerPath, import.meta.url), { execArgv: [] });
  const { promise, resolve, reject } = Promise.withResolvers<CheckResult | undefined>();
  worker.once('message', (result: CheckResult) => {
    resolve(timeoutMs !== undefined && performance.now() - started >= timeoutMs ? undefined : result);
  });
  worker.once('messageerror', reject);
  worker.once('error', reject);
  worker.once('exit', code => reject(new Error('TLA-ts worker exited without a result (code ' + code + ')')));
  const abort = signal && addAbortListener(signal, () => reject(signal.reason));
  const timer =
    timeoutMs === undefined
      ? undefined
      : setTimeout(() => resolve(undefined), timeoutMs - (performance.now() - started));
  try {
    worker.postMessage(options);
    return await promise;
  } finally {
    clearTimeout(timer);
    abort?.[Symbol.dispose]();
    await worker.terminate();
    signal?.throwIfAborted();
  }
}

async function run(artifacts: Artifacts, options: CheckOptions = {}): Promise<QueryResult> {
  const { signal, timeoutMs } = options;
  signal?.throwIfAborted();
  if (timeoutMs !== undefined && (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647)) {
    throw new CheckerError({ message: 'timeoutMs must be an integer in 1..2147483647' });
  }
  requireEngine();
  const checker = {
    version,
    timeoutMs,
    workers: 1,
    seed: '1',
    fingerprintPolynomial: 0,
    livenessCheck: 'final',
    compatibility: 'master',
    isFingerprintDistanceSkipped: true,
  } as const;
  let result: CheckResult | undefined;
  try {
    result = await search(
      {
        source: artifacts.module,
        config: artifacts.config,
        version: checker.compatibility,
        workers: checker.workers,
        seed: BigInt(checker.seed),
        fingerprintPolynomial: checker.fingerprintPolynomial,
        livenessCheck: checker.livenessCheck,
        isFingerprintDistanceSkipped: checker.isFingerprintDistanceSkipped,
      },
      { signal, timeoutMs },
    );
  } catch (error) {
    signal?.throwIfAborted();
    throw new CheckerError({ message: 'TLA-ts check failed: ' + String(error) }, { cause: error });
  }
  const evidence: TlaTsEvidence = {
    _tag: 'TlaTs',
    artifacts,
    checker,
    timedOut: result === undefined,
    native: JSON.stringify(result),
  };
  if (result === undefined) {
    return {
      _tag: 'Inconclusive',
      reason: 'timeout',
      evidence,
      scope: 'finite-instance',
      initialStates: undefined,
      generatedStates: undefined,
      distinctStates: undefined,
    };
  }
  return decode(result, evidence);
}

/** Opt in to the pinned Java-free TLA-ts preview. No fallback to TLC. */
export function checker(): Checker {
  return { run };
}
