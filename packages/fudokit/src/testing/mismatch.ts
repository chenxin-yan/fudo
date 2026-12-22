import type { Scenario } from './types.ts';

function label(name: string) {
  return /^[\w.-]+$/u.test(name) ? name : JSON.stringify(name);
}

export function mismatch(caseNumber: number, { steps }: Scenario, observation: number) {
  const step = steps[observation - 1];
  const subject = step ? label(step.command.name) : 'initial state';
  const sequence = steps.map(({ command, control }) =>
    control === null ? label(command.name) : `${label(command.name)} [${label(control)}]`,
  );
  return `Case ${caseNumber}: ${subject} mismatch at observation ${observation}. Sequence: ${sequence.join(' → ')}`;
}
