import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { extractCurrentBranch, extractJsonl, verifyJsonlSnapshot } from "../extensions/retro-evidence.mjs";
import {
	MAX_RUN_REPORT_BYTES, createRunReport, evaluationCacheKey, findReusableEvaluation, getAgentDirectory,
	listRunReports, projectKeyFor, projectStorePath, readRunReport, reportPathFor, saveRunReport, saveIntervention, preflightInterventionStorage, saveFollowupObservation, readFollowupObservations,
	planRunReportPrune, pruneRunReports,
} from "../extensions/retro-store.mjs";
import { PROMPT_VERSION, RUBRIC_HASH, RUBRIC_VERSION } from "../extensions/retro-review.mjs";
import { SELECTION_VERSION } from "../extensions/retro-evidence-selection.mjs";
import { evidenceOriginsFor, validateCandidateSynthesis } from "../extensions/retro-parse.mjs";
import { evaluateFollowup, summarizeFollowups } from "../extensions/retro-followup.mjs";

const temp = mkdtempSync(join(tmpdir(), "retro-store-check-"));
const agentDirectory = join(temp, "custom-agent");
const cwd = join(temp, "projects", "same-name");
mkdirSync(cwd, { recursive: true });
const ref = "supplied-evidence-ref";
const source = {
	sourceId: "source-id", sessionId: "session-id", familyId: "family-id", path: null, cwd,
	leafId: null, cutoff: { entryId: "entry-1", line: 1, byteLength: null, capturedAt: "2025-01-01T00:00:00.000Z" },
	fingerprint: "a".repeat(64), warnings: [], selectionVersion: SELECTION_VERSION,
	availableRefs: [{ ref: "manifest-ref" }], excerpts: [{ ref, text: "A bounded, redacted cited excerpt." }],
};
const evaluation = {
	schemaVersion: 1, sourceId: source.sourceId, sourceFingerprint: source.fingerprint,
	rubricVersion: RUBRIC_VERSION, rubricHash: RUBRIC_HASH, promptVersion: PROMPT_VERSION,
	selectionVersion: source.selectionVersion, judge: { provider: "provider-a", model: "model-a" },
	dimensions: [
		{ id: "efficiency", label: "good", score: 1, reason: "Direct work.", evidenceRefs: [ref] },
		{ id: "instruction_compliance", label: "insufficient_evidence", score: null, reason: "Historical instruction provenance was unavailable.", evidenceRefs: [] },
		{ id: "human_effort", label: "not_applicable", score: null, reason: "No correction opportunity occurred.", evidenceRefs: [] },
	], observations: [], limitations: ["Historical instruction provenance was unavailable."],
};
const report = createRunReport(cwd, { agentDirectory, now: "2025-01-02T00:00:00.000Z" });
report.status = "review_ready";
report.sources.push(source);
report.evaluations.push(evaluation);
report.usage = { requests: [{ sourceId: evaluation.sourceId, requestIndex: 0, requested: { provider: "provider-a", model: "model-a", responseModel: null }, reported: { provider: "provider-a", model: "model-a", responseModel: null }, usage: { status: "unavailable" } }] };

try {
	assert.equal(getAgentDirectory(), process.env.PI_CODING_AGENT_DIR ?? join((await import("node:os")).homedir(), ".pi", "agent"));
	process.env.PI_CODING_AGENT_DIR = join(temp, "env-agent");
	assert.equal(getAgentDirectory(), process.env.PI_CODING_AGENT_DIR);
	delete process.env.PI_CODING_AGENT_DIR;
	assert.equal(projectKeyFor(cwd, agentDirectory), projectKeyFor(cwd));
	const sameNameA = join(temp, "one", "same-name"), sameNameB = join(temp, "two", "same-name");
	mkdirSync(sameNameA, { recursive: true }); mkdirSync(sameNameB, { recursive: true });
	assert.notEqual(projectKeyFor(sameNameA), projectKeyFor(sameNameB));

	const path = await saveRunReport(report, { cwd, agentDirectory });
	assert.equal(path, reportPathFor(cwd, report.runId, agentDirectory));
	const roundTrip = readRunReport(cwd, report.runId, { agentDirectory });
	assert.equal(roundTrip.warning, undefined);
	assert.deepEqual(roundTrip.report.evaluations[0], evaluation);
	assert.deepEqual(roundTrip.report.sources[0].excerpts, source.excerpts);
	assert.deepEqual(roundTrip.report.sources[0].cutoff, source.cutoff);
	assert.deepEqual(roundTrip.report.evaluations[0].limitations, evaluation.limitations);
	const legacyCwd = join(temp, "projects", "legacy"); mkdirSync(legacyCwd, { recursive: true });
	const legacySeed = createRunReport(legacyCwd, { agentDirectory }); legacySeed.sources.push({ ...structuredClone(source), cwd: legacyCwd }); legacySeed.evaluations.push(evaluation);
	const legacyPath = await saveRunReport(legacySeed, { cwd: legacyCwd, agentDirectory });
	const legacyReport = { ...legacySeed, schemaVersion: 1 }; delete legacyReport.reuseProvenance; delete legacyReport.previewDecisions; delete legacyReport.applyResults;
	const legacyBytes = JSON.stringify(legacyReport); writeFileSync(legacyPath, legacyBytes);
	const loadedLegacy = readRunReport(legacyCwd, legacySeed.runId, { agentDirectory });
	assert.equal(loadedLegacy.report.schemaVersion, 1, "version-1 reports remain readable");
	assert.ok(!("reuseProvenance" in loadedLegacy.report), "legacy reports do not gain fabricated v2 provenance");
	assert.equal(readFileSync(legacyPath, "utf8"), legacyBytes, "reading a legacy report preserves its bytes");
	const version2Report = { ...legacySeed, schemaVersion: 2 }; delete version2Report.previewDecisions; delete version2Report.applyResults;
	writeFileSync(legacyPath, JSON.stringify(version2Report));
	assert.equal(readRunReport(legacyCwd, legacySeed.runId, { agentDirectory }).report.schemaVersion, 2, "version-2 reports remain readable after the v3 event extension");
	const oldRubricEvaluation = { ...evaluation, rubricVersion: "1", rubricHash: "97cc7d4b97a77472dc9db387bfef9d70e203feaa8161370c636aec356964ea86", promptVersion: "1" };
	const oldRubricReport = { ...legacySeed, evaluations: [oldRubricEvaluation], usage: report.usage };
	const oldRubricBytes = JSON.stringify(oldRubricReport);
	writeFileSync(legacyPath, oldRubricBytes);
	assert.deepEqual(readRunReport(legacyCwd, legacySeed.runId, { agentDirectory }).report.evaluations[0], oldRubricEvaluation, "saved v1 scores remain readable");
	assert.equal(findReusableEvaluation(legacyCwd, evaluation, { agentDirectory }), undefined, "v1 scores cannot satisfy a current-rubric request");
	assert.equal(findReusableEvaluation(legacyCwd, oldRubricEvaluation, { agentDirectory }).runId, legacySeed.runId, "the cache fixture matches when the historical rubric is explicitly requested");
	writeFileSync(legacyPath, JSON.stringify({ ...oldRubricReport, evaluations: [{ ...oldRubricEvaluation, rubricHash: RUBRIC_HASH }] }));
	assert.match(readRunReport(legacyCwd, legacySeed.runId, { agentDirectory }).warning, /rubricHash mismatch/);
	writeFileSync(legacyPath, oldRubricBytes);
	const oldSelectionCwd=join(temp,"projects","old-selection"); mkdirSync(oldSelectionCwd,{recursive:true});
	const oldSelectionReport=createRunReport(oldSelectionCwd,{agentDirectory});
	const oldSelectionSource={...structuredClone(source),cwd:oldSelectionCwd,selectionVersion:"2"};
	const oldSelectionEvaluation={...structuredClone(evaluation),selectionVersion:"2"};
	oldSelectionReport.sources.push(oldSelectionSource); oldSelectionReport.evaluations.push(oldSelectionEvaluation);
	oldSelectionReport.usage={requests:[{...structuredClone(report.usage.requests[0]),sourceId:oldSelectionSource.sourceId}]};
	await saveRunReport(oldSelectionReport,{cwd:oldSelectionCwd,agentDirectory});
	assert.equal(readRunReport(oldSelectionCwd,oldSelectionReport.runId,{agentDirectory}).report.evaluations[0].selectionVersion,"2","version-2 selection reports remain readable");
	assert.equal(findReusableEvaluation(oldSelectionCwd,{sourceFingerprint:oldSelectionEvaluation.sourceFingerprint,rubricHash:oldSelectionEvaluation.rubricHash,promptVersion:oldSelectionEvaluation.promptVersion,selectionVersion:SELECTION_VERSION,judge:oldSelectionEvaluation.judge},{agentDirectory}),undefined,"version-2 judgments are not reusable for version-3 scoring");
	const unsupportedSelection=structuredClone(oldSelectionReport); unsupportedSelection.sources[0].selectionVersion="4"; unsupportedSelection.evaluations[0].selectionVersion="4";
	await assert.rejects(()=>saveRunReport(unsupportedSelection,{cwd:oldSelectionCwd,agentDirectory}),/selectionVersion 4 is not supported/);
	const invalidReuse = structuredClone(report); invalidReuse.reuseProvenance = [{ sourceId: source.sourceId, runId: "not-a-run-id", originalSourceId: source.sourceId }];
	await assert.rejects(() => saveRunReport(invalidReuse, { cwd, agentDirectory }), /Invalid reuse provenance/);
	const update = structuredClone(report); update.updatedAt = "2025-01-03T00:00:00.000Z"; update.warnings.push("synthetic update");
	await saveRunReport(update, { cwd, agentDirectory });
	assert.equal(readRunReport(cwd, report.runId, { agentDirectory }).report.warnings[0], "synthetic update");
	const source2 = { ...structuredClone(source), sourceId: "source-id-2", sessionId: "session-id-2", familyId: "family-id-2", fingerprint: "b".repeat(64), excerpts: [{ ref: "supplied-ref-2", text: "Second bounded excerpt." }] };
	const evaluation2 = { ...structuredClone(evaluation), sourceId: source2.sourceId, sourceFingerprint: source2.fingerprint, dimensions: evaluation.dimensions.map((dimension) => ({ ...dimension, evidenceRefs: dimension.score === null ? [] : ["supplied-ref-2"] })) };
	const appendReport = structuredClone(update); appendReport.sources.push(source2); appendReport.evaluations.push(evaluation2);
	await saveRunReport(appendReport, { cwd, agentDirectory });
	assert.equal(readRunReport(cwd, report.runId, { agentDirectory }).report.evaluations.length, 2);
	const changedScore = structuredClone(appendReport);
	const changedDimension = changedScore.evaluations[0].dimensions[0];
	changedDimension.score = 0.2; changedDimension.label = "severe";
	const changedScoreSave = saveRunReport(changedScore, { cwd, agentDirectory });
	changedDimension.score = 1; changedDimension.label = "good";
	await assert.rejects(changedScoreSave, /immutable/);
	assert.deepEqual(readRunReport(cwd, report.runId, { agentDirectory }).report.evaluations[0], evaluation);
	const runsDir = projectStorePath(cwd, agentDirectory);
	if (process.platform !== "win32") {
		assert.equal(lstatSync(join(temp, "custom-agent", "retro")).mode & 0o777, 0o700);
		assert.equal(lstatSync(dirname(path)).mode & 0o777, 0o700);
		assert.equal(lstatSync(path).mode & 0o777, 0o600);
	}

	const requested = { sourceFingerprint: evaluation.sourceFingerprint, rubricHash: evaluation.rubricHash, promptVersion: evaluation.promptVersion, selectionVersion: evaluation.selectionVersion, judge: evaluation.judge };
	const reusable = findReusableEvaluation(cwd, requested, { agentDirectory });
	assert.equal(reusable.sourceId, evaluation.sourceId); // cached evidence retains its original source identity
	assert.equal(listRunReports(cwd, { agentDirectory }).reports.length, 1); // reuse does not create another observation/run
	const candidateReport = createRunReport(cwd, { agentDirectory });
	const candidateSource = { ...structuredClone(source), excerpts: [{ ref, text: JSON.stringify({ entryId: "entry-1", kind: "assistant", text: "Observed failed check." }) }] };
	const candidateEvaluation = { ...structuredClone(evaluation), dimensions: [{ ...evaluation.dimensions[0], label: "poor", score: 0.4 }, ...evaluation.dimensions.slice(1)], observations: [{ id: "failed-check", dimensionIds: ["efficiency"], summary: "A failed check was repeated.", evidenceRefs: [ref], rootCause: "missed_trigger", hypothesis: "The trigger may be unclear.", impact: "material" }] };
	candidateReport.sources.push(candidateSource); candidateReport.evaluations.push(candidateEvaluation);
	const candidatePayload = validateCandidateSynthesis({ schemaVersion: 2, candidates: [{ id: "trigger-check", title: "Run the check", severity: 1, category: "tools", implementation: "rule", evidence: "Observed a failed check.", why: "The trigger was missed.", change: "Run the check when requested.", observationRefs: [{ sourceId: candidateSource.sourceId, evaluationId: `${candidateSource.sourceId}:${candidateSource.fingerprint}`, observationId: "failed-check" }], evidenceRefs: [ref], rootCause: "missed_trigger", hypothesis: "The trigger may be unclear.", targetBehavior: "Run the check when the trigger occurs." }] }, [{ sourceId: candidateSource.sourceId, sessionId: candidateSource.sessionId, familyId: candidateSource.familyId, familyUncertain: false, evaluationId: `${candidateSource.sourceId}:${candidateSource.fingerprint}`, evidenceOrigins: evidenceOriginsFor(candidateSource.excerpts), observations: candidateEvaluation.observations }]);
	candidateReport.candidates = candidatePayload.candidates;
	candidateReport.decisions = [{ candidateId: "trigger-check", decision: "accepted" }];
	await saveRunReport(candidateReport, { cwd, agentDirectory });
	const appliedInstruction = candidatePayload.candidates[0].targetBehavior;
	const intervention = { schemaVersion: 1, interventionId: "4f4d75ac-223f-4d93-b277-b96d1f099425", runId: candidateReport.runId, candidateId: "trigger-check", kind: "rule", scope: "repo", appliedAt: "2025-01-02T00:00:00.000Z", files: [{ path: join(cwd, "AGENTS.md"), beforeHash: "b".repeat(64), afterHash: createHash("sha256").update(appliedInstruction).digest("hex") }], status: "applied", targetBehavior: appliedInstruction, evidenceRefs: [ref], baselineEvaluationRefs: [`${candidateSource.sourceId}:${candidateSource.sourceId}:${candidateSource.fingerprint}`], verification: { status: "not_run", commands: [] }, limitations: [] };
	preflightInterventionStorage(cwd, agentDirectory);
	const interventionPath = saveIntervention(intervention, { cwd, agentDirectory });
	assert.equal(JSON.parse(readFileSync(interventionPath, "utf8")).status, "applied");
	assert.throws(() => saveIntervention(intervention, { cwd, agentDirectory }), /EEXIST/);
	const badIntervention = { ...intervention, interventionId: "74f4d30a-5e2a-4f4d-bbef-19d50f9e0123", evidenceRefs: ["forged"] };
	assert.throws(() => saveIntervention(badIntervention, { cwd, agentDirectory }), /candidate\/evidence provenance/);
	assert.throws(() => saveIntervention({ ...intervention, interventionId: "74f4d30a-5e2a-4f4d-bbef-19d50f9e012d", baselineEvaluationRefs: ["fabricated-evaluation"] }, { cwd, agentDirectory }), /baseline evaluation provenance/);
	assert.throws(() => saveIntervention({ ...intervention, interventionId: "74f4d30a-5e2a-4f4d-bbef-19d50f9e0124", status: "unknown" }, { cwd, agentDirectory }), /status/);
	assert.throws(() => saveIntervention({ ...intervention, interventionId: "74f4d30a-5e2a-4f4d-bbef-19d50f9e0125" }, { cwd, agentDirectory, _testHooks: { afterTempWrite() { throw new Error("injected torn write"); } } }), /injected torn write/);
	assert.ok(!existsSync(join(dirname(interventionPath), "74f4d30a-5e2a-4f4d-bbef-19d50f9e0125.json")), "failed temp publication leaves no torn record");
	assert.ok(existsSync(join(dirname(reportPathFor(cwd, candidateReport.runId, agentDirectory)), "intervention-recovery", "74f4d30a-5e2a-4f4d-bbef-19d50f9e0125.json")), "failed immutable publication retains a private recovery copy");
	const changedPath = join(cwd, "changed-after-write.md"); writeFileSync(changedPath, "new bytes retained");
	assert.throws(() => saveIntervention({ ...intervention, interventionId: "74f4d30a-5e2a-4f4d-bbef-19d50f9e012a", files: [{ path: changedPath, beforeHash: "b".repeat(64), afterHash: "a".repeat(64) }] }, { cwd, agentDirectory, _testHooks: { afterTempWrite() { throw new Error("post-write persistence failure"); } } }), /post-write persistence failure/);
	assert.equal(readFileSync(changedPath, "utf8"), "new bytes retained", "outcome persistence failure never rolls back or deletes user data");
	candidateReport.outcomes.push({ interventionId: intervention.interventionId });
	await saveRunReport(candidateReport, { cwd, agentDirectory });
	assert.deepEqual(readRunReport(cwd, candidateReport.runId, { agentDirectory }).report.outcomes, candidateReport.outcomes, "intervention links validate after report reload");
	// Prune only old, unreferenced reports without implementation or recovery history.
	const pruneCwd = join(temp, "prune-project"); mkdirSync(pruneCwd);
	const pruneOptions = { agentDirectory, now: Date.parse("2025-03-01T00:00:00Z") };
	const savePruneFixture = async (now, update = () => {}) => {
		const fixture = createRunReport(pruneCwd, { agentDirectory, now });
		fixture.status = "review_ready";
		update(fixture);
		return { fixture, path: await saveRunReport(fixture, { cwd: pruneCwd, agentDirectory }) };
	};
	const old = "2025-01-01T00:00:00Z";
	const recent = await savePruneFixture(old, (item) => { item.updatedAt = "2025-02-20T00:00:00Z"; });
	const recoveryRun = await savePruneFixture(old);
	mkdirSync(join(dirname(recoveryRun.path), "intervention-recovery"));
	const origin = await savePruneFixture(old);
	const referrer = await savePruneFixture(old, (item) => {
		item.sources.push({ ...source, cwd: pruneCwd }); item.evaluations.push(evaluation);
		item.reuseProvenance.push({ sourceId: source.sourceId, originalSourceId: source.sourceId, runId: origin.fixture.runId });
	});
	const implementation = await savePruneFixture(old, (item) => {
		item.sources.push({ ...candidateSource, cwd: pruneCwd }); item.evaluations.push(candidateEvaluation);
		item.candidates = candidatePayload.candidates; item.decisions = candidateReport.decisions;
	});
	const oldest = await savePruneFixture(old);
	const newest = [];
	for (let i = 1; i <= 10; i++) newest.push(await savePruneFixture(new Date(Date.parse(old) + i * 86_400_000)));
	const preview = planRunReportPrune(pruneCwd, pruneOptions);
	assert.equal(preview.total, 16);
	assert.deepEqual(new Set(preview.eligible.map((item) => item.id)), new Set([oldest.fixture.runId, referrer.fixture.runId]));
	assert.ok(existsSync(oldest.path), "preview does not delete anything");
	oldest.fixture.warnings.push("changed after preview");
	await saveRunReport(oldest.fixture, { cwd: pruneCwd, agentDirectory });
	assert.equal(pruneRunReports(pruneCwd, preview, pruneOptions).changed, true);
	assert.ok(existsSync(referrer.path), "a stale preview deletes nothing");
	const corrupt = await savePruneFixture(old);
	writeFileSync(corrupt.path, "not JSON");
	assert.throws(() => planRunReportPrune(pruneCwd, pruneOptions), /Unreadable report/);
	assert.ok(existsSync(oldest.path));
	rmSync(dirname(corrupt.path), { recursive: true });
	const approved = planRunReportPrune(pruneCwd, pruneOptions);
	assert.deepEqual(pruneRunReports(pruneCwd, approved, pruneOptions), { changed: false, removed: 2, bytes: approved.eligible.reduce((sum, item) => sum + item.file.size, 0), failed: 0 });
	assert.ok(!existsSync(dirname(oldest.path)) && !existsSync(referrer.path));
	assert.ok([origin, recent, recoveryRun, implementation, ...newest].every((item) => existsSync(item.path)));
	assert.ok(existsSync(interventionPath), "other projects are not affected");

	const followupSnapshot = { sourceId: "src_followup_fixture", sessionId: "followup-session", familyId: "followup-family", path: null, cwd, leafId: null, cutoff: { entryId: "followup-outcome", line: 4, byteLength: null, capturedAt: "2025-02-01T00:00:00.000Z" }, fingerprint: "f".repeat(64), warnings: [], selectionVersion: SELECTION_VERSION };
	const longOutcomeText = `Check passed ${"y".repeat(30_000)}`;
	const followupEvents = [
		{ ref: "followup-task", kind: "user", timestamp: "2025-01-03T00:00:00.000Z", text: "Run the check" },
		...Array.from({ length: 20 }, (_, i) => ({ ref: `followup-pressure-${i}`, kind: "tool-result", timestamp: `2025-01-03T00:00:${String(i + 1).padStart(2, "0")}.000Z`, text: "x".repeat(1_000) })),
		{ ref: "followup-instruction", kind: "instruction", section: "project_context", timestamp: "2025-01-03T00:01:00.000Z", text: `<project_context>\nProject-specific instructions and guidelines:\n\n<project_instructions path="${intervention.files[0].path}">\n${appliedInstruction}\n</project_instructions>\n</project_context>` },
		{ ref: "followup-outcome", kind: "assistant", timestamp: "2025-01-03T00:02:00.000Z", text: longOutcomeText },
	];
	const judged = await evaluateFollowup({ intervention, sourceResult: { snapshot: followupSnapshot, events: followupEvents }, exposureProof: { sourceId: followupSnapshot.sourceId, sourceFingerprint: followupSnapshot.fingerprint, evidenceRefs: ["followup-instruction"] }, judge: async (_prompt, context) => ({ schemaVersion: 1, interventionId: intervention.interventionId, sourceId: context.identity.sourceId, sourceFingerprint: context.identity.sourceFingerprint, opportunity: "yes", exposure: "verified", result: "desired_behavior", evidenceRefs: ["followup-outcome"], reason: "Observed desired behavior.", limitations: [] }) });
	assert.ok(!judged.bundle.events.some((event) => event.ref === "followup-instruction"), "budget pressure excludes the rendered prompt from the judge bundle");
	assert.equal(judged.observation.exposure, "unknown", "rendered project_context is not independent per-file provenance");
	const judgedOutcome = judged.bundle.events.find((event) => event.ref === "followup-outcome");
	assert.ok(judgedOutcome.text.length < longOutcomeText.length && judgedOutcome.truncated, "judge receives the bounded cited event");
	assert.deepEqual(judged.persistedEvents.map((event) => event.ref), followupEvents.filter((event) => new Set([...judged.bundle.events, ...judged.exposureEvents].map((item) => item.ref)).has(event.ref)).map((event) => event.ref), "proof excerpts retain source order");
	const persisted = await saveFollowupObservation(cwd, intervention.interventionId, judged.observation, { source: judged.source, bundle: judged.bundle, exposureEvents: judged.exposureEvents, persistedEvents: judged.persistedEvents, agentDirectory });
	assert.deepEqual(readFollowupObservations(cwd, candidateReport.runId, { agentDirectory }), persisted, "validated evaluator output survives originating-report read");
	const storedFollowupReport = readRunReport(cwd, candidateReport.runId, { agentDirectory }).report;
	const storedSources = Object.fromEntries(storedFollowupReport.sources.map((item) => [item.sourceId, item]));
	assert.deepEqual(storedSources[judged.source.sourceId].excerpts.map((item) => item.ref), judged.persistedEvents.map((event) => event.ref), "read preserves the source order including omitted proof excerpts");
	const reloadedOutcome = JSON.parse(storedSources[judged.source.sourceId].excerpts.find((item) => item.ref === "followup-outcome").text);
	assert.equal(reloadedOutcome.text, judgedOutcome.text, "save/read retain the exact bounded judge excerpt");
	assert.notEqual(reloadedOutcome.text, longOutcomeText, "save/read never restore the full source event");
	assert.equal(summarizeFollowups(intervention, persisted, { sources: storedSources }).counts.qualifying, 0, "an observation without independently recorded per-file provenance cannot qualify");
	const legacyFollowupReportPath = reportPathFor(cwd, candidateReport.runId, agentDirectory);
	const legacyFollowupReport = readRunReport(cwd, candidateReport.runId, { agentDirectory }).report;
	const legacySource = legacyFollowupReport.sources.find((item) => item.sourceId === judged.source.sourceId);
	const renderedInstruction = followupEvents.find((event) => event.ref === "followup-instruction");
	legacySource.availableRefs = legacySource.availableRefs.filter((item) => item.ref !== renderedInstruction.ref);
	if (!legacySource.excerpts.some((item) => item.ref === renderedInstruction.ref)) legacySource.excerpts.push({ ref: renderedInstruction.ref, text: JSON.stringify(renderedInstruction) });
	Object.assign(legacyFollowupReport.followups[0], { exposure: "verified", result: "recurrence", exposureRefs: [renderedInstruction.ref] });
	const legacyFollowupBytes = JSON.stringify(legacyFollowupReport);
	writeFileSync(legacyFollowupReportPath, legacyFollowupBytes);
	const loadedPreviousVerifier = readRunReport(cwd, candidateReport.runId, { agentDirectory });
	assert.equal(loadedPreviousVerifier.warning, undefined, "reports written by the previous verifier remain readable");
	assert.deepEqual(loadedPreviousVerifier.report.evaluations, legacyFollowupReport.evaluations, "baseline scores remain readable");
	assert.deepEqual(loadedPreviousVerifier.report.outcomes, legacyFollowupReport.outcomes, "the intervention link remains readable");
	assert.equal(JSON.parse(readFileSync(interventionPath, "utf8")).status, "applied", "the linked intervention remains accessible");
	assert.deepEqual([loadedPreviousVerifier.report.followups[0].exposure, loadedPreviousVerifier.report.followups[0].result, loadedPreviousVerifier.report.followups[0].exposureRefs], ["unknown", "unknown", []], "legacy rendered-text exposure claims are downgraded on read");
	const legacySources = Object.fromEntries(loadedPreviousVerifier.report.sources.map((item) => [item.sourceId, item]));
	const legacySummary = summarizeFollowups(intervention, loadedPreviousVerifier.report.followups, { sources: legacySources, safetyRelevant: true });
	assert.equal(legacySummary.counts.qualifying, 0);
	assert.equal(legacySummary.safetyRecurrence, false, "legacy recurrence claims cannot trigger safety warnings");
	for (const [label, mutate] of [
		["field type", (item) => { item.exposureRefs = "followup-instruction"; }],
		["citation", (item) => { item.exposureRefs = ["missing-legacy-proof-ref"]; }],
	]) {
		const malformed = structuredClone(legacyFollowupReport);
		mutate(malformed.followups[0]);
		writeFileSync(legacyFollowupReportPath, JSON.stringify(malformed));
		assert.match(readRunReport(cwd, candidateReport.runId, { agentDirectory }).warning, /Invalid legacy follow-up/, `malformed legacy ${label} is rejected before downgrade`);
	}
	writeFileSync(legacyFollowupReportPath, legacyFollowupBytes);
	assert.equal(readFileSync(legacyFollowupReportPath, "utf8"), legacyFollowupBytes, "read-time downgrade does not rewrite the old report");
	assert.deepEqual(await saveFollowupObservation(cwd, intervention.interventionId, judged.observation, { source: judged.source, bundle: judged.bundle, exposureEvents: judged.exposureEvents, persistedEvents: judged.persistedEvents, agentDirectory }), loadedPreviousVerifier.report.followups, "repeated review preserves the deterministic legacy downgrade without rewriting the report");
	const reportWithFollowup = readRunReport(cwd, candidateReport.runId, { agentDirectory }).report;
	const followupReportPath = reportPathFor(cwd, candidateReport.runId, agentDirectory);
	const originalFollowupBytes = readFileSync(followupReportPath);
	const tamperedFollowup = structuredClone(reportWithFollowup); tamperedFollowup.followups[0].exposureRefs = ["foreign-exposure-ref"];
	writeFileSync(followupReportPath, JSON.stringify(tamperedFollowup));
	assert.throws(() => readFollowupObservations(cwd, candidateReport.runId, { agentDirectory }), /evidence or outcome|exposure proof/);
	writeFileSync(followupReportPath, originalFollowupBytes);
	candidateReport.followups = reportWithFollowup.followups; candidateReport.sources = reportWithFollowup.sources;
	await assert.rejects(() => saveFollowupObservation(cwd, intervention.interventionId, { ...judged.observation, evidenceRefs: ["foreign"] }, { source: judged.source, bundle: judged.bundle, exposureEvents: judged.exposureEvents, persistedEvents: judged.persistedEvents, agentDirectory }), /citations|already/);
	const planCandidate = { ...structuredClone(candidatePayload.candidates[0]), id: "plan-only", implementation: "tool-plan" };
	candidateReport.candidates.push(planCandidate); candidateReport.decisions.push({ candidateId: planCandidate.id, decision: "accepted" });
	await saveRunReport(candidateReport, { cwd, agentDirectory });
	const outcomeCases = [
		{ id: "74f4d30a-5e2a-4f4d-bbef-19d50f9e0126", status: "unchanged", kind: "rule", files: [{ path: join(cwd, "AGENTS.md"), beforeHash: "a".repeat(64), afterHash: "a".repeat(64) }] },
		{ id: "74f4d30a-5e2a-4f4d-bbef-19d50f9e0127", status: "partial", kind: "rule", files: [{ path: join(cwd, "AGENTS.md"), beforeHash: "b".repeat(64), afterHash: "c".repeat(64) }] },
		{ id: "74f4d30a-5e2a-4f4d-bbef-19d50f9e0128", status: "failed", kind: "rule", files: [] },
		{ id: "74f4d30a-5e2a-4f4d-bbef-19d50f9e0129", status: "plan_saved", kind: "tool-plan", candidateId: planCandidate.id, files: [{ path: join(cwd, "plan.md"), beforeHash: null, afterHash: "d".repeat(64) }], limitations: ["Plan only; not an implemented tool."] },
		{ id: "74f4d30a-5e2a-4f4d-bbef-19d50f9e0132", status: "failed", kind: "tool-plan", candidateId: planCandidate.id, files: [] },
		{ id: "74f4d30a-5e2a-4f4d-bbef-19d50f9e0133", status: "partial", kind: "tool-plan", candidateId: planCandidate.id, files: [{ path: join(cwd, "plan.md"), beforeHash: "e".repeat(64), afterHash: "f".repeat(64) }] },
	];
	for (const item of outcomeCases) {
		const record = { ...intervention, interventionId: item.id, candidateId: item.candidateId ?? intervention.candidateId, kind: item.kind, status: item.status, files: item.files, limitations: item.limitations ?? [] };
		saveIntervention(record, { cwd, agentDirectory }); candidateReport.outcomes.push({ interventionId: item.id });
	}
	const observedFailure = { ...intervention, interventionId: "74f4d30a-5e2a-4f4d-bbef-19d50f9e012b", verification: { status: "failed", commands: [{ toolCallId: "verify-call-1", parentToolCallId: null, command: "npm test", isVerification: true, exitCode: 1, isError: false, output: "1 failed" }] } };
	saveIntervention(observedFailure, { cwd, agentDirectory }); candidateReport.outcomes.push({ interventionId: observedFailure.interventionId });
	const observedPass = { ...intervention, interventionId: "74f4d30a-5e2a-4f4d-bbef-19d50f9e0134", verification: { status: "passed", commands: [{ toolCallId: "verify-call-2", parentToolCallId: "parent-call", command: "npm test", isVerification: true, exitCode: 0, isError: false, output: "passed" }] } };
	saveIntervention(observedPass, { cwd, agentDirectory }); candidateReport.outcomes.push({ interventionId: observedPass.interventionId });
	assert.throws(() => saveIntervention({ ...intervention, interventionId: "74f4d30a-5e2a-4f4d-bbef-19d50f9e012c", verification: { status: "passed", commands: [] } }, { cwd, agentDirectory }), /unsupported by observed results/);
	await saveRunReport(candidateReport, { cwd, agentDirectory });
	const outcomeReload = readRunReport(cwd, candidateReport.runId, { agentDirectory }).report;
	assert.deepEqual(outcomeReload.outcomes, candidateReport.outcomes, "all intervention links survive validation after reload");
	const removedInterventionLink = structuredClone(candidateReport); removedInterventionLink.outcomes.pop();
	await assert.rejects(() => saveRunReport(removedInterventionLink, { cwd, agentDirectory }), /intervention links are immutable/);
	const outcomeStatuses = outcomeReload.outcomes.map(({ interventionId }) => JSON.parse(readFileSync(join(dirname(interventionPath), `${interventionId}.json`), "utf8")).status);
	assert.deepEqual(outcomeStatuses, ["applied", "unchanged", "partial", "failed", "plan_saved", "failed", "partial", "applied", "applied"]);
	const loadedVerificationFailure = JSON.parse(readFileSync(join(dirname(interventionPath), `${observedFailure.interventionId}.json`), "utf8"));
	assert.equal(loadedVerificationFailure.verification.commands[0].toolCallId, "verify-call-1", "verification result remains correlated to its observed tool call");
	assert.equal(loadedVerificationFailure.verification.status, "failed");
	const loadedVerificationPass = JSON.parse(readFileSync(join(dirname(interventionPath), `${observedPass.interventionId}.json`), "utf8"));
	assert.equal(loadedVerificationPass.verification.commands[0].parentToolCallId, "parent-call", "nested verification calls retain parent-call correlation");
	assert.equal(loadedVerificationPass.verification.status, "passed", "a pass is accepted only with a correlated zero exit and no error");
	const candidateRoundTrip = readRunReport(cwd, candidateReport.runId, { agentDirectory }).report;
	assert.deepEqual(candidateRoundTrip.candidates, candidatePayload.candidates);
	assert.deepEqual(candidateRoundTrip.decisions, candidateReport.decisions);
	const badCandidate = structuredClone(candidateReport); badCandidate.candidates[0].recurrence.distinctSessions = 99;
	await assert.rejects(() => saveRunReport(badCandidate, { cwd, agentDirectory }), /Persisted candidate fields/);
	const badDecision = structuredClone(candidateReport); badDecision.decisions[0].extra = true;
	await assert.rejects(() => saveRunReport(badDecision, { cwd, agentDirectory }), /Invalid candidate decision/);
	assert.equal(findReusableEvaluation(cwd, { ...requested, sourceFingerprint: "changed" }, { agentDirectory }), undefined);
	assert.equal(findReusableEvaluation(cwd, { ...requested, rubricHash: "changed" }, { agentDirectory }), undefined);
	assert.equal(findReusableEvaluation(cwd, { ...requested, promptVersion: "changed" }, { agentDirectory }), undefined);
	assert.equal(findReusableEvaluation(cwd, { ...requested, selectionVersion: "changed" }, { agentDirectory }), undefined);
	assert.equal(findReusableEvaluation(cwd, { ...requested, judge: { provider: "provider-b", model: "model-a" } }, { agentDirectory }), undefined);
	assert.equal(findReusableEvaluation(cwd, { ...requested, judge: { provider: null, model: "model-a" } }, { agentDirectory }), undefined);
	assert.equal(evaluationCacheKey({ ...requested, judge: { provider: null, model: null } }), undefined);
	assert.equal(listRunReports(cwd, { agentDirectory }).reports.length, 2);

	// A run ID stored under a different directory is warned, omitted from listing, and cannot satisfy cache lookup.
	const mismatchCwd = join(temp, "projects", "mismatch"); mkdirSync(mismatchCwd, { recursive: true });
	const mismatchReport = createRunReport(mismatchCwd, { agentDirectory });
	mismatchReport.sources.push({ ...structuredClone(source), cwd: mismatchCwd });
	mismatchReport.evaluations.push(evaluation);
	const mismatchPath = await saveRunReport(mismatchReport, { cwd: mismatchCwd, agentDirectory });
	const misplacedId = createRunReport(mismatchCwd, { agentDirectory }).runId;
	const mismatchRuns = projectStorePath(mismatchCwd, agentDirectory);
	renameSync(dirname(mismatchPath), join(mismatchRuns, misplacedId));
	assert.match(readRunReport(mismatchCwd, misplacedId, { agentDirectory }).warning, /ID does not match/);
	assert.equal(listRunReports(mismatchCwd, { agentDirectory }).reports.length, 0);
	assert.ok(listRunReports(mismatchCwd, { agentDirectory }).warnings.some((warning) => warning.includes("ID does not match")));
	assert.equal(findReusableEvaluation(mismatchCwd, requested, { agentDirectory }), undefined);

	// Real extractor snapshots retain byte cutoffs and all metadata needed to verify their frozen disk prefix.
	const transcriptPath = join(temp, "extractor.jsonl");
	const header = { type: "session", version: 3, id: "extractor-session", cwd };
	const entry = { type: "message", id: "extractor-entry", parentId: null, message: { role: "user", content: "synthetic extractor round trip" } };
	writeFileSync(transcriptPath, [header, entry].map(JSON.stringify).join("\n") + "\n");
	const extracted = await extractJsonl(transcriptPath);
	assert.ok(extracted.events.some((event) => event.kind === "user" && event.text === "synthetic extractor round trip"));
	assert.equal(extracted.snapshot.cutoff.byteLength, readFileSync(transcriptPath).byteLength);
	const storedExtraction = createRunReport(cwd, { agentDirectory });
	storedExtraction.sources.push({ ...extracted.snapshot, selectionVersion: SELECTION_VERSION, availableRefs: [], excerpts: [] });
	await saveRunReport(storedExtraction, { cwd, agentDirectory });
	const persistedSnapshot = readRunReport(cwd, storedExtraction.runId, { agentDirectory }).report.sources[0];
	assert.deepEqual(persistedSnapshot.cutoff, extracted.snapshot.cutoff);
	await assert.rejects(verifyJsonlSnapshot(persistedSnapshot), /locator proof is unavailable.*fresh capture/i);
	const currentBranch = extractCurrentBranch([header, entry], { cwd });
	assert.equal(currentBranch.snapshot.cutoff.byteLength, null);
	const branchReport = createRunReport(cwd, { agentDirectory });
	branchReport.sources.push({ ...currentBranch.snapshot, selectionVersion: SELECTION_VERSION, availableRefs: [], excerpts: [] });
	await saveRunReport(branchReport, { cwd, agentDirectory });
	assert.deepEqual(readRunReport(cwd, branchReport.runId, { agentDirectory }).report.sources[0].cutoff, currentBranch.snapshot.cutoff);
	const emptyPath = join(temp, "empty-extractor.jsonl"); writeFileSync(emptyPath, "");
	const emptyExtract = await extractJsonl(emptyPath);
	assert.deepEqual(emptyExtract.snapshot.cutoff, { entryId: null, line: null, byteLength: 0, capturedAt: emptyExtract.snapshot.cutoff.capturedAt });
	const emptyReport = createRunReport(cwd, { agentDirectory });
	emptyReport.sources.push({ ...emptyExtract.snapshot, selectionVersion: SELECTION_VERSION, availableRefs: [], excerpts: [] });
	await saveRunReport(emptyReport, { cwd, agentDirectory });

	// Save uses one detached snapshot even if the caller mutates its input before awaiting.
	const detached = createRunReport(cwd, { agentDirectory }); detached.warnings.push("captured before mutation");
	const detachedSave = saveRunReport(detached, { cwd, agentDirectory });
	detached.warnings[0] = "mutated after invocation";
	await detachedSave;
	assert.deepEqual(readRunReport(cwd, detached.runId, { agentDirectory }).report.warnings, ["captured before mutation"]);

	// Existing evaluations/source evidence cannot be replaced or removed; append-only additions work.
	for (const invalid of [
		{ ...structuredClone(appendReport), evaluations: [evaluation2] },
		{ ...structuredClone(appendReport), evaluations: appendReport.evaluations.map((item, index) => index ? item : { ...item, dimensions: item.dimensions.map((d, i) => i ? d : { ...d, reason: "silently replaced" }) }) },
		{ ...structuredClone(appendReport), sources: appendReport.sources.map((item, index) => index ? item : { ...item, excerpts: [{ ref, text: "rebound evidence" }] }) },
	]) await assert.rejects(() => saveRunReport(invalid, { cwd, agentDirectory }), /immutable/);

	// Concurrent updates serialize; an injected post-write/pre-publication failure cleans its temp and preserves the old report.
	const concurrentA = structuredClone(appendReport); concurrentA.warnings = ["concurrent-a"];
	const concurrentB = structuredClone(appendReport); concurrentB.warnings = ["concurrent-b"];
	await Promise.all([saveRunReport(concurrentA, { cwd, agentDirectory }), saveRunReport(concurrentB, { cwd, agentDirectory })]);
	const beforeInjectedFailure = readFileSync(path, "utf8");
	const injected = structuredClone(concurrentB); injected.warnings = ["injected-failure"];
	await assert.rejects(saveRunReport(injected, { cwd, agentDirectory, _testHooks: { afterTempWrite() { assert.ok(readdirSync(dirname(path)).some((name) => name.startsWith(".report.") && name.endsWith(".tmp"))); throw new Error("injected publication failure"); } } }), /injected publication failure/);
	assert.equal(readFileSync(path, "utf8"), beforeInjectedFailure);
	assert.deepEqual(readdirSync(dirname(path)).filter((name) => name.endsWith(".tmp")), []);
	const recovery = structuredClone(concurrentB); recovery.warnings = ["recovered-after-failure"];
	await saveRunReport(recovery, { cwd, agentDirectory });
	assert.deepEqual(readRunReport(cwd, report.runId, { agentDirectory }).report.warnings, ["recovered-after-failure"]);

	// Failed validation/update leaves the previous complete JSON untouched.
	const originalJSON = readFileSync(path, "utf8");
	const invalidUpdate = structuredClone(appendReport);
	invalidUpdate.usage = { cycle: null }; invalidUpdate.usage.cycle = invalidUpdate.usage;
	await assert.rejects(() => saveRunReport(invalidUpdate, { cwd, agentDirectory }));
	assert.equal(readFileSync(path, "utf8"), originalJSON);
	assert.deepEqual(readdirSync(dirname(path)).filter((name) => name.endsWith(".tmp")), []);

	// Refuse source transcript-shaped fields and unredacted credentials before persistence.
	const transcript = structuredClone(report); transcript.sources[0].events = [{ role: "user", content: "entire transcript" }];
	await assert.rejects(() => saveRunReport(transcript, { cwd, agentDirectory }));
	for (const field of ["candidates", "decisions", "guidance", "proposals", "outcomes", "followups"]) {
		const invalid = structuredClone(report); invalid[field] = [{ unvalidated: true }];
		const expected = field === "candidates" ? /Invalid persisted candidate/ : field === "decisions" ? /Invalid candidate decision/ : field === "guidance" ? /Invalid current guidance inspection snapshot/ : field === "proposals" ? /Invalid stored text proposal/ : field === "outcomes" ? /Invalid intervention report link/ : /Invalid follow-up observation/;
		await assert.rejects(() => saveRunReport(invalid, { cwd, agentDirectory }), expected);
	}
	const invalidScoringError = structuredClone(report); invalidScoringError.scoringErrors = [{ unvalidated: true }];
	await assert.rejects(() => saveRunReport(invalidScoringError, { cwd, agentDirectory }), /Invalid scoring error metadata/);
	await assert.rejects(() => saveRunReport({ ...structuredClone(report), usage: { requests: [{ sourceId: "foreign", provider: null, model: null, usage: {} }] } }, { cwd, agentDirectory }), /Invalid run report usage entry/);
	for (const mutate of [
		(item) => { item.warnings = [42]; },
		(item) => { item.cutoff.capturedAt = "not a date"; },
		(item) => { item.cutoff.unrecognized = true; },
		(item) => { item.availableRefs = [{ ref: "bad", kind: "shell" }]; },
		(item) => { item.excerpts = [{ ref, text: "ok", extra: "unsupported" }]; },
	]) {
		const invalid = structuredClone(report); mutate(invalid.sources[0]);
		await assert.rejects(() => saveRunReport(invalid, { cwd, agentDirectory }));
	}
	await assert.rejects(() => saveRunReport({ ...structuredClone(report), warnings: [42] }, { cwd, agentDirectory }), /warnings must be strings/);
	for (const target of ["report", "source", "evaluation"]) {
		const credential = createRunReport(cwd, { agentDirectory });
		credential.sources.push(structuredClone(source));
		credential.evaluations.push(structuredClone(evaluation));
		if (target === "report") credential.warnings.push("api_key=raw-secret-fixture");
		if (target === "source") credential.sources[0].warnings.push("password=raw-secret-fixture");
		if (target === "evaluation") credential.evaluations[0].limitations.push("Authorization: Bearer raw-secret-fixture");
		await assert.rejects(() => saveRunReport(credential, { cwd, agentDirectory }), /credential/);
	}
	const hugeManifest = structuredClone(report); hugeManifest.sources[0].availableRefs = [{ ref: "x".repeat(4_001) }];
	await assert.rejects(() => saveRunReport(hugeManifest, { cwd, agentDirectory }), /manifest exceeds/);
	for (const secret of ["Authorization: Bearer raw-secret-fixture", "api_key=raw-secret-fixture", JSON.stringify({ text: 'password="raw-secret-fixture"' })]) {
		const credential = structuredClone(report); credential.sources[0].excerpts[0].text = secret;
		await assert.rejects(() => saveRunReport(credential, { cwd, agentDirectory }), /credential-bearing text/);
	}
	const redacted = createRunReport(cwd, { agentDirectory });
	const redactedExcerpt = { ref, text: JSON.stringify({ kind: "tool-result", text: 'password="[REDACTED]"' }) };
	redacted.sources.push({ ...structuredClone(source), excerpts: [redactedExcerpt] });
	await saveRunReport(redacted, { cwd, agentDirectory });
	assert.deepEqual(readRunReport(cwd, redacted.runId, { agentDirectory }).report?.sources[0].excerpts, [redactedExcerpt]);
	assert.ok(!readFileSync(path, "utf8").includes("raw-secret-fixture"));

	// Unsupported evaluations remain byte-for-byte untouched and cannot be reused.
	const unsupportedEvaluationReport = structuredClone(appendReport);
	unsupportedEvaluationReport.evaluations[0].rubricVersion = "future-rubric"; // Hash deliberately remains current.
	const unsupportedBytes = JSON.stringify(unsupportedEvaluationReport);
	writeFileSync(path, unsupportedBytes);
	assert.match(readRunReport(cwd, report.runId, { agentDirectory }).warning, /Unsupported or invalid stored evaluation.*rubricVersion mismatch/);
	assert.equal(readFileSync(path, "utf8"), unsupportedBytes);
	assert.equal(findReusableEvaluation(cwd, requested, { agentDirectory }), undefined);

	// Malformed report warnings never echo sensitive contents, in reads or listings.
	writeFileSync(path, '{"api_key":"synthetic-private-credential"');
	const malformedRead = readRunReport(cwd, report.runId, { agentDirectory });
	assert.match(malformedRead.warning, /malformed JSON/);
	assert.ok(!malformedRead.warning.includes("synthetic-private-credential"));
	const malformedListing = listRunReports(cwd, { agentDirectory });
	assert.ok(malformedListing.warnings.some((warning) => /malformed JSON/.test(warning)));
	assert.ok(malformedListing.warnings.every((warning) => !warning.includes("synthetic-private-credential")));
	writeFileSync(path, JSON.stringify({ ...report, schemaVersion: 99 }));
	assert.match(readRunReport(cwd, report.runId, { agentDirectory }).warning, /Unsupported run report version/);
	writeFileSync(path, " ".repeat(MAX_RUN_REPORT_BYTES + 1));
	assert.match(readRunReport(cwd, report.runId, { agentDirectory }).warning, /exceeds 4 MiB/);
	assert.ok(listRunReports(cwd, { agentDirectory }).warnings.length);

	// Each unsafe destination shape fails closed.
	const fresh = createRunReport(cwd, { agentDirectory });
	const freshPath = await saveRunReport(fresh, { cwd, agentDirectory });
	const backup = `${freshPath}.backup`;
	for (const type of ["symlink", "dangling", "hardlink"]) {
		const candidate = createRunReport(cwd, { agentDirectory });
		const candidatePath = await saveRunReport(candidate, { cwd, agentDirectory });
		if (type === "symlink") {
			const target = `${candidatePath}.target`; renameSync(candidatePath, target); symlinkSync(target, candidatePath);
		} else if (type === "dangling") {
			rmSync(candidatePath); symlinkSync(`${candidatePath}.missing`, candidatePath);
		} else {
			linkSync(candidatePath, backup);
		}
		await assert.rejects(() => saveRunReport(candidate, { cwd, agentDirectory }), /Unsafe report destination/);
		if (type === "hardlink") rmSync(backup);
	}
	const parentReport = createRunReport(cwd, { agentDirectory });
	const parentPath = await saveRunReport(parentReport, { cwd, agentDirectory });
	const runDir = dirname(parentPath), moved = `${runDir}.moved`;
	renameSync(runDir, moved); symlinkSync(moved, runDir);
	await assert.rejects(() => saveRunReport(parentReport, { cwd, agentDirectory }), /Unsafe run directory/);
	rmSync(runDir); renameSync(moved, runDir);

	// A competing first publication must survive unchanged; the failed save cleans its temp file.
	const racingCreate = createRunReport(cwd, { agentDirectory });
	const racingPath = reportPathFor(cwd, racingCreate.runId, agentDirectory);
	const competingBytes = '{"synthetic":"competing report"}';
	await assert.rejects(saveRunReport(racingCreate, { cwd, agentDirectory, _testHooks: { afterTempWrite() { writeFileSync(racingPath, competingBytes, { flag: "wx" }); } } }), /EEXIST/);
	assert.equal(readFileSync(racingPath, "utf8"), competingBytes);
	assert.deepEqual(readdirSync(dirname(racingPath)).filter((name) => name.endsWith(".tmp")), []);

	// A non-file destination is a creation conflict, not an overwrite opportunity.
	const conflict = createRunReport(cwd, { agentDirectory });
	const conflictDir = join(runsDir, conflict.runId);
	mkdirSync(conflictDir, { recursive: true }); mkdirSync(join(conflictDir, "report.json"));
	await assert.rejects(() => saveRunReport(conflict, { cwd, agentDirectory }), /Unsafe report destination/);

	// An unwritable/non-directory store ancestor must fail without changing another report.
	const blockedAgent = join(temp, "blocked-agent");
	mkdirSync(join(blockedAgent, "retro"), { recursive: true });
	const blockedKey = projectKeyFor(cwd); const blockedRuns = join(blockedAgent, "retro", blockedKey, "runs");
	mkdirSync(dirname(blockedRuns), { recursive: true }); writeFileSync(blockedRuns, "not a directory");
	const blockedReport = createRunReport(cwd, { agentDirectory: blockedAgent });
	await assert.rejects(() => saveRunReport(blockedReport, { cwd, agentDirectory: blockedAgent }));
	if (process.platform !== "win32" && process.getuid?.() !== 0) {
		const readOnlyAgent = join(temp, "read-only-agent"); mkdirSync(readOnlyAgent); chmodSync(readOnlyAgent, 0o500);
		try { await assert.rejects(() => saveRunReport(createRunReport(cwd, { agentDirectory: readOnlyAgent }), { cwd, agentDirectory: readOnlyAgent })); }
		finally { chmodSync(readOnlyAgent, 0o700); }
	}
	console.log("retro store: isolation, privacy, atomicity, permissions, report validation, and cache fixtures passed");
} finally {
	delete process.env.PI_CODING_AGENT_DIR;
	rmSync(temp, { recursive: true, force: true });
}
