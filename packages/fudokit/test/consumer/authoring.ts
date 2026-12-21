import { eq } from 'fudokit/expr';
import { boolean } from 'fudokit/schema';
import { define, init } from 'fudokit/spec';

// Entry point for the browser bundle test. This model does not run a checker.
export const Flag = define('Flag', {
  state: { on: boolean() },
  rules: ({ on }) => [init(eq(on, false))],
});
