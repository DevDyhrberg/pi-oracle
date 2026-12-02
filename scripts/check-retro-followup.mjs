import assert from "node:assert/strict";
import { createJiti } from "jiti";
import { createHash } from "node:crypto";
import { evaluateFollowup, summarizeFollowups, compareFollowupScores } from "../extensions/retro-followup.mjs";
import { formatFollowupReport } from "../extensions/retro-ui.mjs";

const digest = (text) => createHash("sha256").update(text).digest("hex");
const { evaluateFollowupWithModel } = await createJiti(import.meta.url).import("../extensions/retro-followup-runner.ts");
const intervention = { schemaVersion: 1, interventionId: "i-1", status: "applied", appliedAt: "2025-01-02T00:00:00.000Z", targetBehavior: "Run the check", files: [{ path: "/repo/AGENTS.md", afterHash: digest("Run the check") }] };
const source = (n, familyId = `family${n}`, unverifiable = false) => ({ sourceId: `s${n}`, fingerprint: digest(`source${n}`), familyId, warnings: unverifiable ? ["Original fork family is unverifiable"] : [], excerpts: [{ ref: `r${n}`, text: "{}" }] });
const mkObservation = (n, result = "desired_behavior", extra = {}) => ({ schemaVersion: 1, interventionId: "i-1", sourceId: `s${n}`, sourceFingerprint: source(n).fingerprint, opportunity: "yes", exposure: "verified", result, evidenceRefs: [`r${n}`], reason: "Observed behavior", limitations: [], exposureRefs: [], scopeConfirmation: null, ...extra });
const sourceIndex = Object.fromEntries(Array.from({ length: 5 }, (_, i) => { const s = source(i); return [s.sourceId, s]; }));
const summary = (items, overrides = {}) => summarizeFollowups(intervention, items, { sources: sourceIndex, ...overrides });
assert.equal(summary([0, 1, 2].map((n) => mkObservation(n))).state, "promising");
const rendered = formatFollowupReport({ intervention, summary: summary([mkObservation(0, "recurrence")], { safetyRelevant: true }), observations: [mkObservation(0, "recurrence")], exclusions: ["missing source"] });
assert.match(rendered, /SAFETY RECURRENCE OBSERVED/);
assert.match(rendered, /exposed\/applicable known outcomes 1; desired 0; recurring 1/);
assert.match(rendered, /missing source/);
assert.equal(summary([0, 1].map((n) => mkObservation(n))).state, "unverified");
assert.equal(summary([mkObservation(0, "mixed")]).state, "mixed", "one qualifying explicit mixed observation is immediately mixed");
assert.equal(summary([mkObservation(0, "desired_behavior"), mkObservation(1, "desired_behavior"), mkObservation(2, "recurrence")]).state, "mixed");
assert.equal(summary([0, 1, 2].map((n) => mkObservation(n, "recurrence"))).state, "recurring");
assert.equal(summary([mkObservation(0, "recurrence")], { safetyRelevant: true }).safetyRecurrence, true);
const duplicateFamilySources = { ...sourceIndex, s1: { ...sourceIndex.s1, familyId: "family0" } };
const duplicateFamilySafety = summary([mkObservation(0, "desired_behavior"), mkObservation(1, "recurrence")], { sources: duplicateFamilySources, safetyRelevant: true });
assert.equal(duplicateFamilySafety.counts.qualifying, 1);
assert.equal(duplicateFamilySafety.safetyRecurrence, true, "family deduplication cannot hide a validated safety recurrence");
assert.equal(summary([mkObservation(0), mkObservation(0)]).counts.qualifying, 1, "repeated review of one fingerprint is not independent");
const fork = { ...sourceIndex.s0, sourceId: "fork", fingerprint: digest("fork"), familyId: "family0", excerpts: [{ ref: "r1", text: "{}" }] };
assert.equal(summary([mkObservation(0), { ...mkObservation(1), sourceId: "fork", sourceFingerprint: fork.fingerprint }], { sources: { ...sourceIndex, fork } }).counts.qualifying, 1, "fork family cannot inflate independence");
const unverifiable = source(2, "family2", true);
assert.equal(summary([mkObservation(2)], { sources: { ...sourceIndex, s2: unverifiable } }).counts.qualifying, 0);
assert.equal(summary([mkObservation(0, "unknown", { opportunity: "unknown", exposure: "unknown" })]).counts.excludedUnknown, 1);
assert.equal(summarizeFollowups({ ...intervention, status: "plan_saved" }, [mkObservation(0)], { sources: sourceIndex }).state, "unverified");

const exactProjectContext = `<project_context>\nProject-specific instructions and guidelines:\n\n<project_instructions path="${intervention.files[0].path}">\n${intervention.targetBehavior}\n</project_instructions>\n\n<project_instructions path="/repo/OTHER.md">\nUnrelated prompt section.\n</project_instructions>\n</project_context>`;
const baseEvents = [
	{ ref: "old", kind: "user", timestamp: "2025-01-01T00:00:00.000Z", text: "before" },
	{ ref: "exposure", kind: "instruction", section: "project_context", timestamp: "2025-01-03T00:00:00.000Z", text: exactProjectContext },
	{ ref: "task", kind: "user", timestamp: "2025-01-03T00:01:00.000Z", text: "run check" },
	...Array.from({ length: 20 }, (_, i) => ({ ref: `filler-${i}`, kind: "tool-result", timestamp: `2025-01-03T00:01:${String(i + 1).padStart(2, "0")}.000Z`, text: "x".repeat(1_000) })),
	{ ref: "outcome", kind: "assistant", timestamp: "2025-01-03T00:02:00.000Z", text: "check passed" },
];
const sourceResult = { snapshot: { ...source(9), sessionId: "session-9", cwd: "/repo", path: null, leafId: null, cutoff: { entryId: "outcome", line: 4, byteLength: null, capturedAt: "2025-01-04T00:00:00.000Z" }, warnings: [] }, events: baseEvents };
const proof = { sourceId: sourceResult.snapshot.sourceId, sourceFingerprint: sourceResult.snapshot.fingerprint, evidenceRefs: ["exposure"] };
let requests = 0;
const evaluated = await evaluateFollowup({ intervention, sourceResult, exposureProof: proof, safetyRelevant: true, judge: async (prompt, { bundle, requestIndex }) => {
	requests++; assert.ok(prompt.includes(intervention.targetBehavior));
	if (requestIndex === 0) { assert.ok(prompt.includes('"kind":"needs_evidence"')); assert.ok(prompt.includes(JSON.stringify(bundle.availableRefs))); }
	else assert.ok(prompt.includes("already used"));
	assert.ok(bundle.events.every((event) => event.ref !== "old"));
	if (requestIndex === 0) { assert.ok(bundle.availableRefs.length); return { kind: "needs_evidence", refs: [bundle.availableRefs[0].ref] }; }
	return { schemaVersion: 1, interventionId: "i-1", sourceId: sourceResult.snapshot.sourceId, sourceFingerprint: sourceResult.snapshot.fingerprint, opportunity: "yes", exposure: "verified", result: "desired_behavior", evidenceRefs: [bundle.events.at(-1).ref], reason: "Observed desired behavior", limitations: [] };
} });
assert.equal(requests, 2); assert.equal(evaluated.observation.result, "unknown"); assert.equal(evaluated.observation.exposure, "unknown", "rendered prompt sections are not independent per-file provenance");
const safetyResult = await evaluateFollowup({ intervention, sourceResult, exposureProof: proof, safetyRelevant: true, judge: async (_prompt, context) => ({ schemaVersion: 1, interventionId: "i-1", sourceId: context.identity.sourceId, sourceFingerprint: context.identity.sourceFingerprint, opportunity: "yes", exposure: "verified", result: "recurrence", evidenceRefs: ["outcome"], reason: "Safety behavior recurred.", limitations: [] }) });
assert.equal(safetyResult.safetyRecurrence, false, "unverified exposure cannot validate safety recurrence");
const model = { provider: "fake", id: "followup-test", contextWindow: 32_000, maxTokens: 4_000 };
const providerCalls = [];
let expandedRef;
const makeProviderResult = (text) => {
	const message = { role: "assistant", content: [{ type: "text", text }], provider: "fake", model: "followup-test", responseModel: "followup-test", usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: Date.now() };
	return { async *[Symbol.asyncIterator]() { yield { type: "text_delta", delta: text }; }, result: () => message };
};
const adapterResult = await evaluateFollowupWithModel({ intervention, sourceResult, exposureProof: proof, ctx: { model, modelRegistry: { hasConfiguredAuth: () => true, streamSimple: (_model, request) => {
	const promptText = request.messages[0].content; providerCalls.push({ promptText, request });
	if (providerCalls.length === 1) {
		assert.ok(promptText.includes("needs_evidence"));
		const start = promptText.indexOf("manifest: ") + "manifest: ".length;
		const end = promptText.indexOf("\nExposure proof:", start);
		expandedRef = JSON.parse(promptText.slice(start, end))[0].ref;
		return makeProviderResult(JSON.stringify({ kind: "needs_evidence", refs: [expandedRef] }));
	}
	assert.ok(promptText.includes("already used"));
	return makeProviderResult(JSON.stringify({ schemaVersion: 1, interventionId: "i-1", sourceId: sourceResult.snapshot.sourceId, sourceFingerprint: sourceResult.snapshot.fingerprint, opportunity: "yes", exposure: "verified", result: "desired_behavior", evidenceRefs: [expandedRef], reason: "Provider observed behavior.", limitations: [] }));
} } } });
assert.equal(providerCalls.length, 2, "production runner performs exactly one expansion retry");
assert.deepEqual(providerCalls[0].request.tools, []);
assert.equal(adapterResult.observation.evidenceRefs[0], expandedRef);
assert.equal(evaluated.source.familyId, sourceResult.snapshot.familyId);
const unprovenCitations = await evaluateFollowup({ intervention, sourceResult, exposureProof: proof, judge: async (_prompt, context) => ({ schemaVersion: 1, interventionId: "i-1", sourceId: context.identity.sourceId, sourceFingerprint: context.identity.sourceFingerprint, opportunity: "yes", exposure: "verified", result: "desired_behavior", evidenceRefs: ["outcome"], reason: "Rendered prompt looked like an exposure proof.", limitations: [] }) });
assert.equal(unprovenCitations.observation.exposure, "unknown");
assert.equal(unprovenCitations.observation.result, "unknown");
await assert.rejects(() => evaluateFollowup({ intervention, sourceResult, judge: async () => "not json" }), /Invalid follow-up fields/);
const unexposed = await evaluateFollowup({ intervention, sourceResult, judge: async () => ({ schemaVersion: 1, interventionId: "i-1", sourceId: sourceResult.snapshot.sourceId, sourceFingerprint: sourceResult.snapshot.fingerprint, opportunity: "unknown", exposure: "unknown", result: "unknown", evidenceRefs: [], reason: "Exposure unavailable", limitations: [] }) });
assert.equal(unexposed.observation.exposure, "unknown");
assert.deepEqual(unexposed.observation.exposureRefs, []);
const currentDiskOnly = await evaluateFollowup({ intervention, sourceResult, exposureProof: { ...proof, sourceFingerprint: "wrong" }, judge: async () => ({ schemaVersion: 1, interventionId: "i-1", sourceId: sourceResult.snapshot.sourceId, sourceFingerprint: sourceResult.snapshot.fingerprint, opportunity: "yes", exposure: "unknown", result: "unknown", evidenceRefs: [], reason: "No historical proof", limitations: [] }) });
assert.equal(currentDiskOnly.observation.exposure, "unknown");
const mismatchedClaim = await evaluateFollowup({ intervention, sourceResult, exposureProof: { ...proof, sourceFingerprint: "wrong" }, judge: async () => ({ schemaVersion: 1, interventionId: "i-1", sourceId: sourceResult.snapshot.sourceId, sourceFingerprint: sourceResult.snapshot.fingerprint, opportunity: "yes", exposure: "verified", result: "desired_behavior", evidenceRefs: ["outcome"], reason: "Model claimed success despite absent proof.", limitations: [] }) });
assert.equal(mismatchedClaim.observation.result, "unknown", "a mismatched exposure claim cannot enter the successful outcome denominator");
const negativeEvents = baseEvents.map((event) => event.ref === "exposure" ? { ...event, text: `<project_context>\nProject-specific instructions and guidelines:\n\n<project_instructions path="${intervention.files[0].path}">\nDo not ${intervention.targetBehavior}\n</project_instructions>\n</project_context>` } : event);
const negativeExposure = await evaluateFollowup({ intervention, sourceResult: { ...sourceResult, events: negativeEvents }, exposureProof: proof, judge: async (_prompt, context) => ({ schemaVersion: 1, interventionId: "i-1", sourceId: context.identity.sourceId, sourceFingerprint: context.identity.sourceFingerprint, opportunity: "yes", exposure: "verified", result: "unknown", evidenceRefs: [], reason: "The instruction explicitly denied the behavior.", limitations: [] }) });
assert.equal(negativeExposure.observation.exposure, "unknown", "negative instruction mentions do not prove exposure");
const laterProofEvents = baseEvents.map((event) => event.ref === "exposure" ? { ...event, timestamp: "2025-01-03T00:03:00.000Z" } : event);
const laterProof = await evaluateFollowup({ intervention, sourceResult: { ...sourceResult, events: laterProofEvents }, exposureProof: proof, judge: async (_prompt, context) => ({ schemaVersion: 1, interventionId: "i-1", sourceId: context.identity.sourceId, sourceFingerprint: context.identity.sourceFingerprint, opportunity: "yes", exposure: "verified", result: "unknown", evidenceRefs: ["outcome"], reason: "Behavior preceded instruction availability.", limitations: [] }) });
assert.equal(laterProof.observation.exposure, "unknown", "later instructions cannot prove prior exposure");
const hugeInstruction = `${intervention.targetBehavior}${" ".repeat(30_000)}`;
const hugeIntervention = { ...intervention, files: [{ ...intervention.files[0], afterHash: digest(hugeInstruction) }] };
const hugeSource = { ...sourceResult, snapshot: { ...sourceResult.snapshot, sourceId: "large-proof", fingerprint: digest("large-proof") }, events: [
	{ ref: "huge-proof", kind: "instruction", section: "project_context", timestamp: "2025-01-03T00:00:00.000Z", text: `<project_context>\nProject-specific instructions and guidelines:\n\n<project_instructions path="${intervention.files[0].path}">\n${hugeInstruction}\n</project_instructions>\n</project_context>` },
	{ ref: "huge-behavior", kind: "assistant", timestamp: "2025-01-03T00:01:00.000Z", text: "Run the check" },
] };
const unpersistableProof = await evaluateFollowup({ intervention: hugeIntervention, sourceResult: hugeSource, exposureProof: { sourceId: hugeSource.snapshot.sourceId, sourceFingerprint: hugeSource.snapshot.fingerprint, evidenceRefs: ["huge-proof"] }, judge: async (_prompt, context) => ({ schemaVersion: 1, interventionId: "i-1", sourceId: context.identity.sourceId, sourceFingerprint: context.identity.sourceFingerprint, opportunity: "yes", exposure: "verified", result: "desired_behavior", evidenceRefs: ["huge-behavior"], reason: "Observed behavior", limitations: [] }) });
assert.equal(unpersistableProof.observation.exposure, "unknown", "prompt bytes cannot establish exposure regardless of size");
assert.equal((await evaluateFollowup({ intervention, sourceResult, currentFiles: { "/repo/AGENTS.md": "new-version" }, judge: async () => assert.fail("superseded must not be judged") })).superseded, true);
assert.match((await evaluateFollowup({ intervention: { ...intervention, status: "partial" }, sourceResult, judge: async () => assert.fail("partial requires scope") })).excluded, /scope/);
const partialResult = await evaluateFollowup({ intervention: { ...intervention, status: "partial" }, sourceResult, exposureProof: proof, confirmedPartialScope: intervention.targetBehavior, judge: async (_prompt, context) => ({ schemaVersion: 1, interventionId: "i-1", sourceId: context.identity.sourceId, sourceFingerprint: context.identity.sourceFingerprint, opportunity: "yes", exposure: "verified", result: "desired_behavior", evidenceRefs: ["outcome"], reason: "Observed in confirmed scope", limitations: [] }) });
assert.equal(partialResult.observation.scopeConfirmation, intervention.targetBehavior);
assert.match((await evaluateFollowup({ intervention, sourceResult: { ...sourceResult, events: [...baseEvents, { ref: "unknown-time", kind: "user", timestamp: null }] }, judge: async () => assert.fail("crossing source must not be judged") })).excluded, /crossing-time/);
const controller = new AbortController(); controller.abort();
await assert.rejects(() => evaluateFollowup({ intervention, sourceResult, signal: controller.signal, judge: async () => assert.fail("cancelled call") }), /cancelled/);
const duringRequest = new AbortController();
await assert.rejects(() => evaluateFollowup({ intervention, sourceResult, signal: duringRequest.signal, judge: async () => { duringRequest.abort(); return {}; } }), /cancelled/);
await assert.rejects(() => evaluateFollowup({ intervention, sourceResult, judge: async () => { throw new Error("provider failed"); } }), /provider failed/);

const cohorts = compareFollowupScores([
	{ rubricVersion: "1", rubricHash: "a", promptVersion: "1", selectionVersion: "1", judge: { provider: "p", model: "m" }, dimensions: { efficiency: 1, human_effort: null } },
	{ rubricVersion: "1", rubricHash: "a", promptVersion: "1", selectionVersion: "1", judge: { provider: "p", model: "m" }, dimensions: { efficiency: 0.5 } },
	{ rubricVersion: "1", rubricHash: "b", promptVersion: "1", selectionVersion: "1", judge: { provider: "p", model: "m" }, dimensions: { efficiency: 0 } },
]);
assert.equal(cohorts.length, 6, "all three dimensions have denominators, including absent dimensions");
assert.equal(cohorts.find((item) => item.versions.rubricHash === "a" && item.dimension === "efficiency").denominator, 2);
assert.equal(cohorts.find((item) => item.versions.rubricHash === "a" && item.dimension === "human_effort").missing, 2);
assert.equal(compareFollowupScores([{ rubricVersion: "1", rubricHash: "a", promptVersion: "1", selectionVersion: "1", judge: { provider: " ", model: "m" }, dimensions: {} }]).length, 0, "blank judge identities are incompatible");
const phases = compareFollowupScores([
	{ rubricVersion: "1", rubricHash: "a", promptVersion: "1", selectionVersion: "1", judge: { provider: "p", model: "m" }, phase: "before", dimensions: { efficiency: 1 } },
	{ rubricVersion: "1", rubricHash: "a", promptVersion: "1", selectionVersion: "1", judge: { provider: "p", model: "m" }, phase: "after", dimensions: { efficiency: 0.8 } },
]);
assert.deepEqual(phases.filter((item) => item.dimension === "efficiency").map((item) => item.phase), ["before", "after"]);
assert.match(formatFollowupReport({ intervention, summary: summary([]), observations: [], exclusions: [], comparisons: phases }), /efficiency \(before\)/);
console.log("retro follow-up: eligibility, exposure, expansion citations, family deduplication, summaries, comparisons and cancellation passed");
