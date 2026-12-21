import { eq } from 'fudokit/expr';
import { boolean } from 'fudokit/schema';
import { define, fragment, init, read, set } from 'fudokit/spec';

export const Gate = fragment({
  state: { ready: boolean() },
  rules: ({ ready }) => [init(eq(ready, false))],
  expose: ({ ready }) => ({
    ready: read(ready),
    close: () => set(ready, false),
  }),
});

// Entry point for the browser bundle test. This model does not run a checker.
export const Flag = define('Flag', {
  state: { on: boolean() },
  rules: ({ on }) => [init(eq(on, false))],
});
