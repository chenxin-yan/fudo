import type { Spec } from 'fudokit';
import { eq } from 'fudokit/expr';
import { boolean } from 'fudokit/schema';
import { action, define, init } from 'fudokit/spec';

// Emitting this helper's declaration must not require private symbols or dist paths.
export function copiedAction(updates: ReadonlyArray<Spec.Update>) {
  return { ...action('Copied', { updates }) };
}

// Entry point for the browser bundle test. This model does not run a checker.
export const Flag = define('Flag', {
  state: { on: boolean() },
  rules: ({ on }) => [init(eq(on, false))],
});
