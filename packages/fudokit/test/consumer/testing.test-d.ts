import { parse } from 'fudokit/testing';
import type {
  CaseError,
  History,
  HistoryCheckError,
  ModelCheckError,
  Report,
  Scenario,
  Validation,
} from 'fudokit/testing';

// Leave return types inferred: a downstream package must be able to emit and read these declarations.
export const partialModel = (error: ModelCheckError) => error.partial;
export const partialHistory = (error: HistoryCheckError) => error.partial;
export const wire = parse('{}');
export const steps = (scenario: Scenario) => scenario.steps;
export const attempts = (history: History) => history.attempts;
export const commands = (scenario: Scenario) => scenario.steps.map(step => step.command);
export const observations = (history: History) => history.attempts.map(attempt => attempt.observed);
export const diagnostics = (validation: Validation) => validation.diagnostics;
export const timeout = (validation: Validation) => (validation._tag === 'Inconclusive' ? validation.stop : undefined);
export const mismatches = (report: Report) =>
  report.cases.flatMap(({ validation }) => (validation?._tag === 'Mismatch' ? [validation] : []));
export const failure = (error: CaseError) => error.report;
export const wrap = (report: Report) => ({ report, model: report.model });
