import { Schema } from 'effect';
import { eq } from 'fudokit/expr';
import { define, init, state } from 'fudokit/spec';

// Entry point for the browser bundle test. This model does not run a checker.
export const Flag = define('Flag', function* () {
  const on = yield* state('on', Schema.Boolean);
  yield* init(eq(on, false));
  return { commands: [], observations: [on] };
});
