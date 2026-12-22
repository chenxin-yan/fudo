import { CheckerError } from './Checker.ts';
import { build, modelOf } from './model/builder.ts';
import type { ActionOf, Instance, StateOf, Typed } from './model/builder.ts';
import { VerificationError } from './verification/assert.ts';
import { checkModel } from './verification/check.ts';
import type { RunOptions } from './verification/check.ts';
import { typed } from './verification/traces.ts';
import type { Report as ModelReport, Trace as ModelTrace } from './verification/traces.ts';

export { InputError } from './Schema.ts';
export { build, define, each, fragment } from './model/builder.ts';
export type { ActionOf, Built, Definition, Instance, Part, StateOf } from './model/builder.ts';
export { InvalidModel } from './model/domain.ts';
export { project } from './model/projection.ts';
export type {
  Binding,
  Boundary,
  Command,
  Conformance,
  Decoders,
  Encoded,
  Observation,
  Outcomes,
  Projection,
} from './model/projection.ts';
export type { Expr, Fairness, Scalar, State, Update } from './model/nodes.ts';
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
export type { ActionOptions, ActionRule, Read, Rule } from './model/rules.ts';

export { CheckerError, VerificationError };
export { ModelCheckError } from './verification/check.ts';
export type { ModelChecks } from './verification/check.ts';
export type { Finding, Reachability, Progress } from './verification/report.ts';
export type { RunOptions };
export type Report<D extends Typed = Typed> = ModelReport<StateOf<D>, ActionOf<D>>;
export type Trace<D extends Typed> = ModelTrace<StateOf<D>, ActionOf<D>>;
export type { Evidence, Step, Loop, CheckOptions } from './Checker.ts';
export type { Artifacts } from './tla/compile.ts';
export type { TlcEvidence } from './tlc/evidence.ts';
export type { TlaTsEvidence } from './tla-ts/evidence.ts';

/** Build one snapshot for all queries. Non-passing verdicts are still reports. */
export async function check<I extends Instance>(instance: I, options: RunOptions): Promise<Report<I>> {
  const { checker, timeoutMs, signal } = options ?? {};
  if (typeof checker?.run !== 'function') {
    throw new CheckerError({ message: 'Supply an explicit checker' });
  }
  const run = Object.freeze({ checker, timeoutMs, signal });
  const model = modelOf(await build(instance, run));
  return typed<StateOf<I>, ActionOf<I>>(model, await checkModel(model, run));
}

/** Require a pass in a test. Construction, cancellation and checker failures propagate unchanged. */
export async function assert(instance: Instance, options: RunOptions): Promise<void> {
  const report = await check(instance, options);
  if (report._tag !== 'Passed') {
    throw new VerificationError(report);
  }
}
