import type { CheckResult, Violation } from 'tla';
import { expect, it } from 'vite-plus/test';

import { CheckerError } from '../../src/Checker.ts';
import { decode } from '../../src/tla-ts/decode.ts';
import type { TlaTsEvidence } from '../../src/tla-ts/evidence.ts';

const evidence: TlaTsEvidence = {
  _tag: 'TlaTs',
  artifacts: {
    name: 'Lock',
    module: '',
    config: '',
    fairness: [],
    names: {
      states: { v: 'lock' },
      strings: { s0: 'open', s1: 'closed' },
      actions: { a0: 'Close', a1: 'Open' },
      invariants: { NoWitness: 'Closed' },
    },
  },
  checker: {
    version: '0.0.24',
    timeoutMs: undefined,
    workers: 1,
    seed: '1',
    fingerprintPolynomial: 0,
    livenessCheck: 'final',
    compatibility: 'master',
    isFingerprintDistanceSkipped: true,
  },
  timedOut: false,
  native: '{}',
};

const success: CheckResult = {
  status: 'success',
  generatedStates: 3,
  distinctStates: 2,
  initialStates: { generated: 1, distinct: 1 },
  queuedStates: 0,
  depth: 2,
  outDegrees: [1, 1],
  fingerprintDistance: undefined,
  failure: undefined,
  violation: undefined,
};

const first = { state: { v: 's0' }, action: undefined, label: undefined };
const last = { state: { v: 's1' }, action: 'a0', label: 'a0 line 4, col 1 to line 4, col 8 of module Model' };
const witness: Violation = { name: 'NoWitness', trace: [first, last], loopStart: undefined };
const stopped: CheckResult = { ...success, status: 'invariant-violation', outDegrees: undefined, violation: witness };

it('normalizes a negative zero from multiplication to the integer recorded in evidence', () => {
  const result = decode(
    { ...stopped, violation: { ...witness, trace: [first, { ...last, state: { v: -0 } }] } },
    evidence,
  );
  expect(result._tag === 'ViolatedInvariant' && result.trace.at(-1)?.state.lock).toBe(0);
});

it('preserves explicit empty completion for the invalid-model check', () => {
  expect(
    decode(
      {
        ...success,
        initialStates: { generated: 0, distinct: 0 },
        generatedStates: 0,
        distinctStates: 0,
        depth: 0,
        outDegrees: [0],
      },
      evidence,
    ),
  ).toMatchObject({ _tag: 'Completed', initialStates: 0, distinctStates: 0 });
});

it('does not invent a count when an invariant interrupts initial-state enumeration', () => {
  expect(
    decode(
      {
        ...stopped,
        initialStates: undefined,
        queuedStates: 2,
        depth: 1,
        violation: { ...witness, trace: [first] },
      },
      evidence,
    ),
  ).toMatchObject({
    _tag: 'ViolatedInvariant',
    id: 'NoWitness',
    initialStates: undefined,
    trace: [{ state: { lock: 'open' } }],
  });
});

it.each([
  { initialStates: undefined },
  { initialStates: { generated: 1, distinct: 2 } },
  { initialStates: { generated: 3, distinct: 1 } },
  { initialStates: { generated: 0, distinct: 0 } },
  { distinctStates: -1 },
  { generatedStates: 1 },
  { generatedStates: Number.MAX_SAFE_INTEGER + 1 },
  { depth: 1.5 },
  { queuedStates: 1 },
  { outDegrees: undefined },
  { outDegrees: [1] },
  { violation: witness },
  { additionalViolation: witness },
])('rejects incomplete or contradictory success: %o', patch => {
  expect(() => decode({ ...success, ...patch }, evidence)).toThrow(CheckerError);
});

it.each([
  { status: 'property-violation' },
  { initialStates: undefined },
  { outDegrees: [1, 1] },
  { violation: undefined },
  { violation: { ...witness, traceFailure: { code: 1, message: 'Truncated', toolMessage: '', output: [] } } },
  { violation: { ...witness, name: 'constructor' } },
  { violation: { ...witness, loopStart: 0 } },
  { violation: { ...witness, trace: [] } },
  { violation: { ...witness, trace: [last] } },
  { violation: { ...witness, trace: [first, { ...last, action: undefined }] } },
  { violation: { ...witness, trace: [first, { ...last, action: 'a1' }] } },
  { violation: { ...witness, trace: [first, { ...last, state: { v: 'constructor' } }] } },
  { violation: { ...witness, trace: [first, { ...last, state: { v: true, extra: 1 } }] } },
  { violation: { ...witness, trace: [first, { ...last, state: { v: Infinity } }] } },
] satisfies Array<Partial<CheckResult>>)('rejects unsupported outcomes and malformed traces: %o', patch => {
  expect(() => decode({ ...stopped, ...patch }, evidence)).toThrow(CheckerError);
});

const progress = { ...evidence, artifacts: { ...evidence.artifacts, temporal: 'EventuallyClosed' } };
const stutter = {
  name: 'Progress',
  properties: ['Progress'],
  trace: [first, last],
  loopStart: 1,
};
const cycle = {
  ...stutter,
  loopStart: 0,
  loopLabel: 'a1 line 5, col 1 to line 5, col 8 of module Model',
};
const temporal: CheckResult = { ...stopped, status: 'liveness-violation', violation: cycle };

it('distinguishes the incoming action from the closing edge and final stuttering', () => {
  expect(decode(temporal, progress)).toMatchObject({
    _tag: 'ViolatedProgress',
    trace: [{ state: { lock: 'open' } }, { action: 'Close', state: { lock: 'closed' } }],
    loop: { _tag: 'Cycle', action: 'Open', toIndex: 0 },
  });
  expect(decode({ ...temporal, violation: stutter }, progress)).toMatchObject({ loop: { _tag: 'Stuttering' } });
});

it.each([
  { ...stutter, loopStart: undefined },
  { ...cycle, loopStart: -1 },
  { ...cycle, loopStart: 1 },
  { ...cycle, loopStart: 2 },
  { ...stutter, loopStart: 0 },
  { ...cycle, loopLabel: 'constructor line 5, col 1 to line 5, col 8 of module Model' },
  { ...cycle, properties: ['Other'] },
])('rejects ambiguous or inconsistent temporal evidence: %o', violation => {
  expect(() => decode({ ...temporal, violation }, progress)).toThrow(CheckerError);
});
