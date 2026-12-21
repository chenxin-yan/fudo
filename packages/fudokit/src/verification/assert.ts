import type { Report, Trace } from './traces.ts';

type Failure = Exclude<Report<unknown, string>, { _tag: 'Passed' }>;

function describe(trace: Trace<unknown, string>): string {
  const initial = trace[0].state;
  if (initial && typeof initial === 'object') {
    const keys = Object.keys(initial);
    const [key] = keys;
    if (key !== undefined && keys.length === 1) {
      const values = trace.map(({ state }) => {
        const value: unknown = state && typeof state === 'object' ? Object.values(state)[0] : state;
        return JSON.stringify(value);
      });
      return `${key}: ${values.join(' → ')}`;
    }
  }
  return trace.map(step => JSON.stringify(step.state)).join(' → ');
}

export function diagnostic(report: Failure): string {
  switch (report._tag) {
    case 'Violation': {
      const message = `Violation (${report.reason}): ${report.property}\n${describe(report.trace)}`;
      if (report.reason !== 'temporal') {
        return message;
      }
      const { loop } = report;
      return loop._tag === 'Cycle'
        ? `${message} → ${loop.action} back to step ${loop.toIndex}`
        : `${message} → stuttering`;
    }
    case 'Deadlock':
      return `Deadlock: no enabled action\n${describe(report.trace)}`;
    case 'Unreachable':
      return `Unreachable: ${report.targets.join(', ')}`;
    case 'Inconclusive': {
      if (report.reason === 'timeout') {
        return 'Inconclusive: safety check timed out';
      }
      const run = report.reachability.find(target => target.name === report.name);
      const stop = report.kind === 'reachability' && run?._tag === 'Inconclusive' ? run.stop : undefined;
      const message = `Inconclusive: ${report.kind} ${report.name}`;
      if (stop && stop._tag !== 'Inconclusive') {
        const reason = 'property' in stop ? stop.property : stop.reason;
        return `${message} (${reason})\n${describe(stop.trace)}`;
      }
      return `${message} (timeout)`;
    }
  }
}

/** Thrown by Spec.assert only when a completed check did not pass. */
export class VerificationError extends Error {
  readonly _tag = 'VerificationError';
  readonly report: Failure;

  constructor(report: Failure) {
    super(diagnostic(report));
    this.name = this._tag;
    this.report = report;
  }
}
