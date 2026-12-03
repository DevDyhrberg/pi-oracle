import { FAILURE_THRESHOLD } from "./retro-review.mjs";

/** @param {{intervention:any,summary:any,observations:any[],exclusions:string[],comparisons?:any[],evidence?:Record<string,string>}} input */
export function formatFollowupReport({ intervention, summary, observations, exclusions, comparisons = [], evidence = {} }) {
	const counts = summary.counts;
	const rows = observations.map((item) => `- ${item.sourceId}: opportunity ${item.opportunity}; exposure ${item.exposure}; result ${item.result}; evidence ${item.evidenceRefs.map((/** @type {string} */ ref) => `${ref}: ${evidence[ref] ?? "excerpt unavailable"}`).join(" | ") || "none"}. ${item.reason}${item.limitations.length ? ` Limitations: ${item.limitations.join("; ")}` : ""}`).join("\n");
	const trends = comparisons.map((item) => `- ${item.dimension} (${item.phase ?? "cohort"}): ${item.mean === null ? "unavailable" : item.mean.toFixed(2)}; n=${item.sampleSize}, denominator=${item.denominator}, missing=${item.missing}; task mix ${item.taskMix ?? "unknown"}; versions ${item.versions.rubricVersion}/${item.versions.promptVersion}/${item.versions.selectionVersion}; judge ${item.judge.provider}/${item.judge.model}.`).join("\n");
	return `Follow-up — ${intervention.targetBehavior}\nState: ${summary.state}${summary.safetyRecurrence ? " — SAFETY RECURRENCE OBSERVED" : ""}\nCounts: exposed/applicable known outcomes ${counts.qualifying}; desired ${counts.desired}; recurring ${counts.recurrence}; mixed ${counts.mixed}; unknown opportunity/exposure ${counts.excludedUnknown}; excluded/reused/invalid ${counts.excluded}. Independent sources ${counts.independentSources}; families ${counts.independentFamilies}.\nNot a causal productivity estimate. Global rule scope covers only explicitly selected project sessions.\n\nObservations:\n${rows || "No classified observations."}\n\nExclusions:\n${exclusions.map((item) => `- ${item}`).join("\n") || "- None recorded"}${trends ? `\n\nCompatible score observations (not causal gains):\n${trends}` : "\n\nNo compatible before/after score cohort available."}`;
}

/** @param {{status:string,verification:{status:string}}} intervention */
export function formatInterventionSummary(intervention) {
	const status = intervention.status === "plan_saved" ? "plan-only" : intervention.status;
	return `Intervention ${status}; verification ${intervention.verification.status}.`;
}

/** @param {Pick<import("./retro-store.mjs").RunReportV3, "status"|"evaluations"|"scoringErrors"|"sources">} report @param {string[]} findingTitles @param {number} reused @param {{reviewed: number, omitted: number, unavailable: boolean}} synthesis */
export function formatScoreSummary(report, findingTitles, reused, synthesis) {
	const scored = report.evaluations.length;
	const failures = report.scoringErrors.length;
	const outcome = report.status === "cancelled" ? "Review cancelled."
		: !scored ? "No sessions could be scored."
		: synthesis.unavailable ? "Couldn’t generate findings. Scores are still available."
		: findingTitles.length ? `${findingTitles.length} proposed ${findingTitles.length === 1 ? "change" : "changes"} to review.`
		: synthesis.reviewed ? "No supported preventive change found in the observations reviewed."
		: "Finding generation did not run: scoring returned no cited observations.";
	const insufficient = report.evaluations.reduce((count, evaluation) => count + evaluation.dimensions.filter(({ label }) => label === "insufficient_evidence").length, 0);
	const gaps = [failures ? `unscored sessions: ${failures}` : "", insufficient ? `dimensions with insufficient evidence: ${insufficient}` : "", synthesis.omitted ? `observations omitted from finding generation: ${synthesis.omitted}` : ""].filter(Boolean);
	const caveat = scored && !findingTitles.length && report.status !== "cancelled"
		? [gaps.length ? `Coverage was limited: ${gaps.join("; ")}.` : "", "This does not rule out improvements."].filter(Boolean).join(" ") : "";
	const humanize = (/** @type {string} */ text) => text.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase());
	const rows = report.evaluations.map((evaluation, index) => {
		const name = report.sources.find((source) => source.sourceId === evaluation.sourceId)?.name;
		const title = name ? `Session ${index + 1} — ${name}` : `Session ${index + 1}`;
		const scores = evaluation.dimensions.map(({ id, label, reason }) => {
			const rating = `${humanize(id)}: ${humanize(label)}`;
			const brief = reason.replace(/\s+/g, " ").trim();
			return scored === 1 ? `• ${rating} — ${brief.length > 200 ? `${brief.slice(0, 199).trimEnd()}…` : brief}` : rating;
		});
		return scored === 1 ? `${title}\n${scores.join("\n")}` : `${title}\n  ${scores.join(" · ")}`;
	});
	const counts = `${scored} scored${reused ? ` (${reused} reused)` : ""}${failures ? ` · ${failures} failed` : ""}`;
	return [`Retro · ${counts}\n${outcome}${caveat ? `\n${caveat}` : ""}`, findingTitles.map((title) => `• ${title}`).join("\n"), rows.join("\n\n")].filter(Boolean).join("\n\n");
}

/** @param {Pick<import("./retro-store.mjs").RunReportV3, "status"|"evaluations"|"sources"|"warnings"> & {scoringErrors: any[]}} report @param {any[]} bundles */
export function formatScoreReport(report, bundles = /** @type {any[]} */ ([])) {
	const rows = report.evaluations.map((evaluation, index) => {
		const source = report.sources.find((item) => item.sourceId === evaluation.sourceId);
		const omitted = bundles.find((bundle) => bundle.sourceId === evaluation.sourceId);
		const accounting = source?.omissionAccounting;
		const locator = (/** @type {string} */ ref) => {
			const excerpt = source?.excerpts?.find(/** @param {any} item */ (item) => item.ref === ref);
			try { const event = JSON.parse(excerpt?.text ?? "{}"); return `${ref} (${event.entryId ?? `line ${event.line ?? "?"}`}${event.blockIndex === undefined ? "" : `#${event.blockIndex}`})`; }
			catch { return ref; }
		};
		const lines = evaluation.dimensions.map((dimension) => `- ${dimension.id}: ${dimension.label}${dimension.score === null ? "" : ` (${dimension.score})`} — ${dimension.reason} [${dimension.evidenceRefs.map(locator).join(", ") || "no citation"}]`);
		const observations = evaluation.observations.map((item) => `- ${item.summary} [${item.evidenceRefs.map(locator).join(", ")}]`);
		return `Session ${index + 1}${source?.name ? ` — ${source.name}` : ""}\nSource: ${source?.path ?? evaluation.sourceId}\nSession ID: ${source?.sessionId ?? "unknown session"}\n\n${lines.join("\n")}\n\nObservations:\n${observations.join("\n") || "- None recorded"}\n\nEvidence: ${source?.excerpts?.length ?? 0} excerpts; ${accounting?.omittedEventCount ?? omitted?.omittedEventCount ?? 0} events / ${accounting?.omittedCharCount ?? omitted?.omittedCharCount ?? 0} chars omitted\nLimitations: ${evaluation.limitations.join("; ") || "none reported"}${source?.warnings?.length ? `\nCapture/evidence warnings: ${source.warnings.join("; ")}` : ""}`;
	}).join("\n\n");
	const rubricFailures = report.evaluations.reduce((count, evaluation) => count + evaluation.dimensions.filter(/** @param {any} dimension */ (dimension) => dimension.score !== null && dimension.score < FAILURE_THRESHOLD).length, 0);
	const scoredIds = new Set(report.evaluations.map((evaluation) => evaluation.sourceId));
	const unscored = report.sources.filter((source) => !scoredIds.has(source.sourceId)).map((source) => `- ${source.path ?? source.sourceId}: not scored`);
	return `Scored report (${report.status ?? "unknown"}) — ${report.evaluations.length} scored, ${report.scoringErrors.length} session errors, ${rubricFailures} rubric failures\n\n${rows || "No sessions scored."}\n\n${[...unscored, ...(report.warnings ?? []).map((warning) => `- Warning: ${warning}`), ...report.scoringErrors.map((item) => `- Scoring error ${item.sourceId} (${item.code}): ${item.message}`)].join("\n")}`;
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
