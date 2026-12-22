import { parse } from 'fudokit/testing';
import type {
  CaseError,
  Diagnostic,
  History,
  ModelEvidence,
  QueryObservation,
  Report,
  Scenario,
  Validation,
} from 'fudokit/testing';

// Leave return types inferred: a downstream package must be able to emit and read these declarations.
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
export const evidence = (v: Validation) => v.full.evidence;
export const queryEvidence = (q: QueryObservation) => q.evidence;
export const diagnosticEvidence = (d: Diagnostic) => d.result.evidence;
export const paths = (e: ModelEvidence) => e.paths;
export const closingEdge = (e: ModelEvidence) => e.loop;
export const progress = (r: Report) => r.model?.progress;
export const artifacts = (q: QueryObservation) => q.evidence.artifacts;
export const tlc = (q: QueryObservation) => (q.evidence._tag === 'Tlc' ? q.evidence : undefined);
export const tlaTs = (q: QueryObservation) => (q.evidence._tag === 'TlaTs' ? q.evidence : undefined);
