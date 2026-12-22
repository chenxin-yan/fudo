import type { CheckResult, Violation } from 'tla';

import { CheckerError } from '../Checker.ts';
import type { Loop, QueryResult, Step } from '../Checker.ts';
import type { Scalar } from '../model/nodes.ts';
import type { Artifacts } from '../tla/compile.ts';
import type { TlaTsEvidence } from './evidence.ts';

function fail(message: string): never {
  throw new CheckerError({ message: 'TLA-ts: ' + message });
}

function count(value: number) {
  return Number.isSafeInteger(value) && value >= 0;
}

function validateCounts(result: CheckResult) {
  const { generatedStates, distinctStates, queuedStates, depth, initialStates } = result;
  if (
    ![generatedStates, distinctStates, queuedStates, depth].every(count) ||
    distinctStates > generatedStates ||
    queuedStates > distinctStates ||
    depth > distinctStates ||
    (depth === 0) !== (generatedStates === 0)
  ) {
    fail('Invalid search counts');
  }
  // An invariant can stop Init before the engine reports initial-state statistics.
  if (initialStates === undefined) {
    if (result.status !== 'invariant-violation' || result.violation?.trace?.length !== 1 || depth !== 1) {
      fail('Missing initial-state counts');
    }
  } else if (
    !initialStates ||
    !count(initialStates.generated) ||
    !count(initialStates.distinct) ||
    initialStates.distinct > initialStates.generated ||
    initialStates.generated > generatedStates ||
    initialStates.distinct > distinctStates ||
    initialStates.generated - initialStates.distinct > generatedStates - distinctStates ||
    (initialStates.distinct === 0) !== (generatedStates === 0)
  ) {
    fail('Invalid initial-state counts');
  }
}

function lookup(names: Record<string, string>, key: string | undefined) {
  const name = typeof key === 'string' && Object.hasOwn(names, key) ? names[key] : undefined;
  if (typeof name !== 'string') {
    fail('Missing or unknown trace name');
  }
  return name;
}

function labelAction(label: string) {
  return typeof label === 'string'
    ? /^(\w+) line \d+, col \d+ to line \d+, col \d+ of module Model$/u.exec(label)?.[1]
    : undefined;
}

function readTrace({ trace }: Violation, names: Artifacts['names']): Array<Step> {
  if (!Array.isArray(trace) || !trace.length) {
    fail('Missing counterexample');
  }
  const fields = Object.entries(names.states);
  const steps: Array<Step> = [];
  for (const step of trace) {
    const raw = step?.state;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length !== fields.length) {
      fail('Trace fields do not match the model');
    }
    const entries: Array<[string, Scalar]> = [];
    for (const [key, name] of fields) {
      const value = Object.hasOwn(raw, key) ? raw[key] : undefined;
      if (typeof value === 'string') {
        entries.push([name, lookup(names.strings, value)]);
      } else if (typeof value === 'boolean' || (typeof value === 'number' && Number.isSafeInteger(value))) {
        // TLA+ integers and JSON have only one zero. JavaScript multiplication can produce -0.
        entries.push([name, value === 0 ? 0 : value]);
      } else {
        fail('Missing or invalid trace value for ' + name);
      }
    }
    const state = Object.fromEntries(entries);
    if (!steps.length) {
      if (step.action !== undefined || step.label !== undefined) {
        fail('Unexpected initial action');
      }
      steps.push({ state });
    } else {
      const action = lookup(names.actions, step.action);
      if (step.label !== undefined && labelAction(step.label) !== step.action) {
        fail('Mismatched trace action label');
      }
      steps.push({ state, action });
    }
  }
  return steps;
}

function readLoop({ loopStart, loopLabel, trace }: Violation, actions: Record<string, string>): Loop {
  if (loopStart === undefined || !count(loopStart) || loopStart >= trace.length) {
    fail('Invalid liveness loop position');
  }
  // TLA-ts uses the last index for stuttering. Only a cycle has a named closing edge.
  if (loopStart === trace.length - 1 && loopLabel === undefined) {
    return { _tag: 'Stuttering' };
  }
  if (loopStart === trace.length - 1 || loopLabel === undefined) {
    fail('Invalid liveness loop label');
  }
  const action = lookup(actions, labelAction(loopLabel));
  return { _tag: 'Cycle', toIndex: loopStart, action };
}

export function decode(result: CheckResult, evidence: TlaTsEvidence): QueryResult {
  if (!result || result.failure !== undefined) {
    fail(result?.failure?.message ?? 'Missing check result');
  }
  if (result.additionalViolation !== undefined || result.liveCallStack !== undefined) {
    fail('Additional violation or liveness failure');
  }
  validateCounts(result);
  const { status, violation, generatedStates, distinctStates, queuedStates, outDegrees } = result;
  const observation = {
    evidence,
    scope: 'finite-instance' as const,
    initialStates: result.initialStates?.distinct,
    generatedStates,
    distinctStates,
  };
  if (status === 'success') {
    // A completed search records one outdegree per expanded state, including sinks.
    if (
      violation !== undefined ||
      result.violationOutDegrees !== undefined ||
      queuedStates !== 0 ||
      !Array.isArray(outDegrees) ||
      !outDegrees.every(count) ||
      outDegrees.reduce((sum, n) => sum + n, 0) !== distinctStates
    ) {
      fail('Incomplete or contradictory search result');
    }
    return { ...observation, _tag: 'Completed' };
  }

  if (
    !violation ||
    !distinctStates ||
    outDegrees !== undefined ||
    violation.traceFailure !== undefined ||
    violation.postcondition !== undefined ||
    violation.unwitnessed !== undefined ||
    violation.hasReportedThrow !== undefined
  ) {
    fail('Missing or incomplete violation');
  }
  const { names, temporal } = evidence.artifacts;
  const { name, properties } = violation;
  const trace = readTrace(violation, names);
  if (status === 'liveness-violation') {
    if (
      temporal === undefined ||
      queuedStates !== 0 ||
      name !== 'Progress' ||
      !Array.isArray(properties) ||
      properties.length !== 1 ||
      properties[0] !== name
    ) {
      fail('Unexpected temporal counterexample');
    }
    return { ...observation, _tag: 'ViolatedProgress', trace, loop: readLoop(violation, names.actions) };
  }
  if (
    violation.loopStart !== undefined ||
    violation.loopLabel !== undefined ||
    properties !== undefined ||
    trace.length > result.depth
  ) {
    fail('Invalid safety counterexample');
  }
  if (status === 'deadlock' && name === 'deadlock') {
    return { ...observation, _tag: 'Deadlock', reason: 'deadlock', trace };
  }
  if (
    status === 'invariant-violation' &&
    (name === 'TypeOK' || (typeof name === 'string' && Object.hasOwn(names.invariants, name)))
  ) {
    return { ...observation, _tag: 'ViolatedInvariant', id: name, trace };
  }
  fail('Unsupported violation');
}
