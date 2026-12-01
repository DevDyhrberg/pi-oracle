/** @param {{status:string,verification:{status:string}}} intervention */
export function formatInterventionSummary(intervention) {
	const status = intervention.status === "plan_saved" ? "plan-only" : intervention.status;
	return `Intervention ${status}; verification ${intervention.verification.status}.`;
}

/** @param {{status?:string,evaluations: any[], scoringErrors: any[], sources: any[],warnings?:any[]}} report @param {any[]} bundles */
export function formatScoreReport(report, bundles = /** @type {any[]} */ ([])) {
	const rows = report.evaluations.map((evaluation) => {
		const source = report.sources.find((item) => item.sourceId === evaluation.sourceId);
		const omitted = bundles.find((bundle) => bundle.sourceId === evaluation.sourceId);
		const accounting = source?.omissionAccounting;
		const locator = (/** @type {string} */ ref) => {
			const excerpt = source?.excerpts?.find(/** @param {any} item */ (item) => item.ref === ref);
			try { const event = JSON.parse(excerpt?.text ?? "{}"); return `${ref} (${event.entryId ?? `line ${event.line ?? "?"}`}${event.blockIndex === undefined ? "" : `#${event.blockIndex}`})`; }
			catch { return ref; }
		};
		const lines = evaluation.dimensions.map(/** @param {any} dimension */ (dimension) => `- ${dimension.id}: ${dimension.label}${dimension.score === null ? "" : ` (${dimension.score})`} — ${dimension.reason} [${dimension.evidenceRefs.map(locator).join(", ") || "no citation"}]`);
		return `${source?.name ? `${source.name} — ` : ""}${source?.path ?? evaluation.sourceId} — ${source?.sessionId ?? "unknown session"}\n${lines.join("\n")}\nEvidence: ${source?.excerpts?.length ?? 0} excerpts; ${accounting?.omittedEventCount ?? omitted?.omittedEventCount ?? 0} events / ${accounting?.omittedCharCount ?? omitted?.omittedCharCount ?? 0} chars omitted\nLimitations: ${evaluation.limitations.join("; ") || "none reported"}${source?.warnings?.length ? `\nCapture/evidence warnings: ${source.warnings.join("; ")}` : ""}`;
	}).join("\n\n");
	const rubricFailures = report.evaluations.reduce((count, evaluation) => count + evaluation.dimensions.filter(/** @param {any} dimension */ (dimension) => dimension.score !== null && dimension.score < 0.5).length, 0);
	const scoredIds = new Set(report.evaluations.map((evaluation) => evaluation.sourceId));
	const unscored = report.sources.filter((source) => !scoredIds.has(source.sourceId)).map((source) => `- ${source.path ?? source.sourceId}: not scored`);
	return `Score-only report (${report.status ?? "unknown"}) — ${report.evaluations.length} scored, ${report.scoringErrors.length} session errors, ${rubricFailures} rubric failures\n\n${rows || "No sessions scored."}\n\n${[...unscored, ...(report.warnings ?? []).map((warning) => `- Warning: ${warning}`), ...report.scoringErrors.map((item) => `- Scoring error ${item.sourceId} (${item.code}): ${item.message}`)].join("\n")}`;
}

const CHECK_ACTION_OPTIONS = ["Check", "Skip"];
const RULE_ACTION_OPTIONS = ["Rule", "Skip"];
const SKILL_ACTION_OPTIONS = ["Skill", "Skip"];

/**
 * @param {{ category: string; implementation: string; recommended?: string }} candidate
 * @returns {string[]}
 */
export function actionOptionsFor(candidate) {
	if (candidate.category === "checks") {
		return CHECK_ACTION_OPTIONS;
	}
	if (candidate.implementation === "tool-plan") {
		return ["Create tool plan", "Skip"];
	}
	if (candidate.implementation === "rule") {
		return RULE_ACTION_OPTIONS;
	}
	if (candidate.implementation === "skill") {
		return SKILL_ACTION_OPTIONS;
	}
	return candidate.recommended === "skill"
		? ["Skill (Recommended)", "Rule", "Skip"]
		: ["Rule (Recommended)", "Skill", "Skip"];
}

/**
 * @param {import("./retro-parse.mjs").RetroCandidate[]} candidates
 * @returns {string}
 */
export function formatFindingsList(candidates) {
	if (candidates.length === 0) {
		return "Retro: nothing to change.";
	}
	const impactRank = (/** @type {any} */ item) => item.impact === "safety" ? 3 : item.impact === "material" ? 2 : item.impact === "routine" ? 1 : 0;
	const sorted = [...candidates].sort((a, b) => impactRank(b) - impactRank(a) || a.severity - b.severity || (b.recurrence?.distinctFamilies ?? 0) - (a.recurrence?.distinctFamilies ?? 0));
	const findings = sorted.map(
		(candidate) => `[${candidate.category}]
${candidate.title}
Severity: ${candidate.severity}/5 (1 is highest)

What was the issue:
${candidate.evidence}

Why it matters:
${candidate.why}

How do we solve it:
${candidate.change}${candidate.rootCause ? `\n\nRoot-cause hypothesis (${candidate.rootCause}): ${candidate.hypothesis ?? "No causal hypothesis asserted."}` : ""}${candidate.targetBehavior ? `\n\nExpected behavior: ${candidate.targetBehavior}` : ""}${candidate.recurrence ? `\n\nObserved recurrence: ${candidate.recurrence.distinctSessions} sessions / ${candidate.recurrence.distinctFamilies} verified families${candidate.isolated ? " (isolated)" : ""}; impact: ${candidate.impact}.` : ""}${candidate.evidenceRefs ? `\n\nEvidence locators: ${candidate.evidenceRefs.join(", ")}` : ""}${candidate.provenanceLimitations?.length ? `\n\nProvenance limitations: ${candidate.provenanceLimitations.join("; ")}` : ""}${candidate.implementation === "tool-plan" ? "\n\nProposed action: create a detailed tool plan only (no build or installation)." : ""}`,
	);
	return `Retro findings (${sorted.length})\n\n${findings.join("\n\n────────────────────\n\n")}`;
}
