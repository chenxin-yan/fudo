import type { Spec } from 'fudokit';
import { eq } from 'fudokit/expr';
import { boolean } from 'fudokit/schema';
import { action, define, fragment, init, read, set } from 'fudokit/spec';

// Emitting this helper's declaration must not require private symbols or dist paths.
export function copiedAction(updates: ReadonlyArray<Spec.Update>) {
  return { ...action('Copied', { updates }) };
}

export const Gate = fragment({
  state: { ready: boolean() },
  rules: ({ ready }) => [init(eq(ready, false))],
  expose: ({ ready }) => ({
    close(): Spec.Update & { when: Spec.Read<boolean> } {
      return { ...set(ready, false), when: read(ready) };
    },
  }),
});

// Entry point for the browser bundle test. This model does not run a checker.
export const Flag = define('Flag', {
  state: { on: boolean() },
  rules: ({ on }) => [init(eq(on, false))],
});
