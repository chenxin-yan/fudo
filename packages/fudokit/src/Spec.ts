import { CheckerError } from './Checker.ts';
import { build, modelOf } from './model/builder.ts';
import type { Instance } from './model/builder.ts';
import { checkModel } from './verification/check.ts';
import type { RunOptions } from './verification/check.ts';
import type { Report } from './verification/report.ts';

export { InputError } from './Schema.ts';
export { build, define, each, fragment } from './model/builder.ts';
export type { ActionOf, Built, Definition, Instance, Part, StateOf } from './model/builder.ts';
export { InvalidModel } from './model/domain.ts';
export type { Fairness, State, Update } from './model/nodes.ts';
export {
  action,
  eventually,
  init,
  invariant,
  leadsTo,
  reachable,
  read,
  set,
  stabilizes,
  terminal,
} from './model/rules.ts';
export type { ActionGuard, ActionOptions, ActionRule, Read, Rule } from './model/rules.ts';

export { CheckerError };
export type { RunOptions, Report };
export type { Evidence, Step, Loop, CheckOptions } from './Checker.ts';
export type { Artifacts } from './tla/compile.ts';

/** Build one snapshot for all queries. Non-passing verdicts are still reports. */
export async function check(instance: Instance, options: RunOptions): Promise<Report> {
  const { checker, timeoutMs, signal } = options ?? {};
  if (typeof checker?.run !== 'function') {
    throw new CheckerError({ message: 'Supply an explicit checker' });
  }
  const run = Object.freeze({ checker, timeoutMs, signal });
  const model = modelOf(await build(instance, run));
  return checkModel(model, run);
}
