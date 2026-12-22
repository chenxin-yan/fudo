import { CheckerError } from './Checker.ts';
import type { CheckOptions } from './Checker.ts';

export type QueryOptions = ReturnType<typeof queryOptions>;

/** Resolve the budget once so the timer and replay evidence use the same value. */
export function queryOptions({ signal, timeoutMs = 30_000 }: CheckOptions) {
  signal?.throwIfAborted();
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
    throw new CheckerError({ message: 'timeoutMs must be an integer in 1..2147483647' });
  }
  return { signal, timeoutMs };
}
