import { parse } from 'fudokit/testing';
import type {
  CaseError,
  Diagnostic,
  History,
  HistoryCheckError,
  ModelCheckError,
  ModelEvidence,
  QueryObservation,
  Report,
  Scenario,
  Validation,
} from 'fudokit/testing';

// Leave return types inferred: a downstream package must be able to emit and read these declarations.
export const partialModel = (error: ModelCheckError) => error.partial;
export const partialHistory = (error: HistoryCheckError) => error.partial;
export const fullEvidence = (error: HistoryCheckError) => error.partial.full.evidence;
export const fullArtifacts = (error: HistoryCheckError) => error.partial.full.evidence.artifacts;
export const fairness = (error: ModelCheckError) => error.partial.progress[0]?.fairness;
export const provider = (error: HistoryCheckError) =>
  error.partial.full.evidence._tag === 'Tlc' ? error.partial.full.evidence : undefined;
export const modelTrace = (error: ModelCheckError) =>
  'trace' in error.partial.safety ? error.partial.safety.trace : undefined;
export const loop = (error: ModelCheckError) =>
  'loop' in error.partial.safety ? error.partial.safety.loop : undefined;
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
