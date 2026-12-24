import { expect, it } from 'vite-plus/test';

import { CheckerError } from '../../src/Checker.ts';
import { decode } from '../../src/tlc/decode.ts';
import type { TlcEvidence } from '../../src/tlc/evidence.ts';

const first = [1, { v: 's0' }];
const last = [2, { v: 's1' }];
const edge = [first, { name: 'a0' }, last];

function trace(state: unknown, action: unknown) {
  return JSON.stringify({ counterexample: { state, action } });
}

const deadlock: TlcEvidence = {
  _tag: 'Tlc',
  artifacts: {
    name: 'Lock',
    module: '',
    config: '',
    fairness: [],
    names: { states: { v: 'lock' }, strings: { s0: 'open', s1: 'closed' }, actions: { a0: 'Close' }, invariants: {} },
  },
  checker: {
    jar: 'test.jar',
    sha256: '',
    version: 'TLC2 Version test',
    jvm: '',
    command: [],
    timeoutMs: 30_000,
  },
  messages: [
    { code: 2114, severity: 1, text: 'Deadlock reached.' },
    { code: 2186, severity: 0, text: 'Finished' },
  ],
  status: 11,
  timedOut: false,
  trace: trace([first, last], [edge]),
};

it('rejects a completed run without a recognizable TLC version', () => {
  const messages = [
    { code: 2186, severity: 0, text: 'Finished' },
    { code: 2193, severity: 0, text: 'Completed' },
  ];
  const result = { ...deadlock, status: 0, messages, trace: undefined };
  for (const version of [undefined, 'Unknown checker']) {
    expect(() => decode({ ...result, checker: { ...result.checker, version } })).toThrow(/TLC version/u);
  }
});

it('decodes the incoming action and state values through the compiler names', () => {
  expect(decode(deadlock)).toMatchObject({
    _tag: 'Deadlock',
    trace: [{ state: { lock: 'open' } }, { action: 'Close', state: { lock: 'closed' } }],
  });
});

it.each([
  ['missing JSON', undefined],
  ['truncated JSON', '{'],
  ['empty path', trace([], [])],
  ['out of order', trace([last], [])],
  ['missing field', trace([[1, {}]], [])],
  ['extra field', trace([[1, { v: 's0', unknown: 1 }]], [])],
  ['unknown string', trace([[1, { v: 'constructor' }]], [])],
  ['unsafe integer', trace([[1, { v: Number.MAX_SAFE_INTEGER + 1 }]], [])],
  ['nested value', trace([[1, { v: [] }]], [])],
  ['missing action', trace([first, last], [])],
  ['extra action', trace([first], [edge])],
  ['invalid action name', trace([first, last], [[first, { name: false }, last]])],
  ['inherited action', trace([first, last], [[first, { name: '__proto__' }, last]])],
  ['mismatched endpoint', trace([first, last], [[first, { name: 'a0' }, [2, { v: 's0' }]]])],
])('rejects a malformed counterexample: %s', (_, invalid) => {
  expect(() => decode({ ...deadlock, trace: invalid })).toThrow(CheckerError);
});

const progress = (markers: typeof deadlock.messages) =>
  decode({
    ...deadlock,
    status: 13,
    artifacts: { ...deadlock.artifacts, temporal: 'Opens' },
    messages: [
      { code: 2116, severity: 1, text: 'Temporal properties were violated.' },
      ...markers,
      { code: 2186, severity: 0, text: 'Finished' },
    ],
    trace: trace([first, last], [edge, [last, { name: 'a0' }, last]]),
  });

it('requires exactly one liveness marker consistent with the reported state count', () => {
  const stutter = { code: 2218, severity: 4, text: '3: Stuttering' };
  const back = { code: 2122, severity: 4, text: '2: Back to state: <a0 line 1>' };
  expect(progress([stutter])).toMatchObject({ loop: { _tag: 'Stuttering' } });
  for (const markers of [
    [],
    [stutter, back],
    [back, back],
    [stutter, stutter],
    [{ ...stutter, text: '8: Stuttering' }],
  ]) {
    expect(() => progress(markers)).toThrow(CheckerError);
  }
});

it.each([
  ['inherited closing action', 'constructor', 'constructor'],
  ['mismatched closing action', 'a0', 'unknown'],
])('rejects a malformed cycle: %s', (_, reported, recorded) => {
  expect(() =>
    decode({
      ...deadlock,
      status: 13,
      artifacts: { ...deadlock.artifacts, temporal: 'Opens' },
      messages: [
        { code: 2116, severity: 1, text: 'Temporal properties were violated.' },
        { code: 2122, severity: 4, text: '1: Back to state: <' + reported + ' line 1>' },
        { code: 2186, severity: 0, text: 'Finished' },
      ],
      trace: trace([first], [[first, { name: recorded }, first]]),
    }),
  ).toThrow(/liveness loop/u);
});
