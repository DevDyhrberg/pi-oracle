import type { EvaluationResult, EvaluationValidationContext, SessionEvaluation } from "../extensions/retro-review.mjs";
import { createRunReport, readRunReport, validateRunReport } from "../extensions/retro-store.mjs";
import type { RunReportV1, RunReportV2, RunReportV3, StoredRunReport } from "../extensions/retro-store.mjs";

const context: EvaluationValidationContext = {
	sourceId: "source", sourceFingerprint: "fingerprint", selectionVersion: "selection-1",
	judge: { provider: null, model: null }, citationRefs: [], expansionRefs: [],
};
function consume(result: EvaluationResult): SessionEvaluation | string[] {
	if (result.kind === "needs_evidence") return result.refs;
	return result.evaluation;
}
function narrowReport(report: StoredRunReport): string[] {
	if (report.schemaVersion === 1) {
		const legacy: RunReportV1 = report;
		// @ts-expect-error v1 records have no reuse provenance field
		return legacy.reuseProvenance;
	}
	if (report.schemaVersion === 2) { const current: RunReportV2 = report; return current.reuseProvenance.map(({ runId, originalSourceId }) => `${runId}:${originalSourceId}`); }
	const current: RunReportV3 = report;
	return current.reuseProvenance.map(({ runId, originalSourceId }) => `${runId}:${originalSourceId}`);
}

function checkStoreTypes(path: string, runId: string): void {
	const created: RunReportV3 = createRunReport(path);
	const validated = validateRunReport(created, path);
	if (validated.schemaVersion === 3) validated.previewDecisions;
	else if (validated.schemaVersion === 2) validated.reuseProvenance;
	else validated.schemaVersion satisfies 1;
	const loaded = readRunReport(path, runId);
	if (loaded.report?.schemaVersion === 3) loaded.report.applyResults;
	else if (loaded.report?.schemaVersion === 2) loaded.report.reuseProvenance;
	else if (loaded.report?.schemaVersion === 1) loaded.report.schemaVersion satisfies 1;
}

void [context, consume, narrowReport, checkStoreTypes];
