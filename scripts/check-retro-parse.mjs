import { parseRetroCandidates, validateCandidateSynthesis, selectCandidateSynthesisInput, evidenceOriginsFor, isExecutableCandidateV2 } from "../extensions/retro-parse.mjs";
import { actionOptionsFor, formatFindingsList, formatInterventionSummary } from "../extensions/retro-ui.mjs";

/** @type {{ name: string; text: string; count: number | null }} */
const fixtures = [
	{
		name: "single-line fence",
		text: '```retro-candidates\n{"candidates":[]}\n```',
		count: 0,
	},
	{
		name: "one candidate",
		text: '```retro-candidates\n{"candidates":[{"id":"a","title":"t","severity":1,"category":"checks","implementation":"check","evidence":"e","why":"w","change":"c"}]}\n```',
		count: 1,
	},
	{
		name: "wrapped JSON inside fence",
		text: '```retro-candidates\n{"candidates":[{"id":"extension-typecheck","title":"Add minimal typecheck","severity":1,"category":"checks","implementation":"check","evidence":"Repo contains only retro.ts; agent used a deep dist import then fixed to public export with no automated check to catch it.","why":"The same import mistake could return unnoticed.","change":"Add package.json check script."}]}\n```',
		count: 1,
	},
	{
		name: "unclosed fence",
		text: 'Prose first.\n```retro-candidates\n{"candidates":[]}',
		count: 0,
	},
	{
		name: "prose then valid fence",
		text: 'Long analysis here.\n\n```retro-candidates\n{"candidates":[{"id":"x","title":"y","severity":2,"category":"navigation","implementation":"rule","evidence":"e","why":"w","change":"c"}]}\n```',
		count: 1,
	},
	{
		name: "invalid json",
		text: "```retro-candidates\nnot json\n```",
		count: null,
	},
	{
		name: "missing candidate fields",
		text: '```retro-candidates\n{"candidates":[{}]}\n```',
		count: null,
	},
	{
		name: "missing why",
		text: '```retro-candidates\n{"candidates":[{"id":"a","title":"t","severity":1,"category":"checks","implementation":"check","evidence":"e","change":"c"}]}\n```',
		count: null,
	},
	{
		name: "unsafe candidate id",
		text: '```retro-candidates\n{"candidates":[{"id":"../bad","title":"t","severity":1,"category":"checks","implementation":"check","evidence":"e","why":"w","change":"c"}]}\n```',
		count: null,
	},
	{
		name: "duplicate candidate ids",
		text: '```retro-candidates\n{"candidates":[{"id":"a","title":"t","severity":1,"category":"checks","implementation":"check","evidence":"e","why":"w","change":"c"},{"id":"a","title":"t2","severity":2,"category":"tools","implementation":"skill","evidence":"e2","why":"w2","change":"c2"}]}\n```',
		count: null,
	},
	{
		name: "check cannot be a rule",
		text: '```retro-candidates\n{"candidates":[{"id":"a","title":"t","severity":1,"category":"checks","implementation":"rule","evidence":"e","why":"w","change":"c"}]}\n```',
		count: null,
	},
	{
		name: "either requires recommendation",
		text: '```retro-candidates\n{"candidates":[{"id":"a","title":"t","severity":1,"category":"tools","implementation":"rule-or-skill","evidence":"e","why":"w","change":"c"}]}\n```',
		count: null,
	},
];

const toolPlan = {
	id: "log-explorer", title: "Plan a log explorer", severity: 1,
	category: "tools", implementation: "tool-plan",
	evidence: "Repeated manual log filtering across sessions.",
	why: "A reusable explorer would reduce repeated investigation.",
	change: "Offer a plan for a bounded CLI; check existing utilities first.",
};
for (const [name, overrides, count] of [
	["tool plan", {}, 1],
	["access tool plan", { category: "access" }, 1],
	["check cannot be a tool plan", { category: "checks" }, null],
	["rule category cannot be a tool plan", { category: "steering" }, null],
	["tool plan cannot recommend skill", { recommended: "skill" }, null],
	["unknown implementation", { implementation: "build-tool" }, null],
	["maximum length id", { id: "a".repeat(64) }, 1],
	["overlong id", { id: "a".repeat(64) + "-one" }, null],
	["colliding truncated ids rejected", { id: "a".repeat(64) + "-two" }, null],
]) {
	fixtures.push({ name, text: JSON.stringify({ candidates: [{ ...toolPlan, ...overrides }] }), count });
}

const groupingSources = [1, 2, 3].map((n) => ({ sourceId: `s${n}`, sessionId: `session${n}`, familyId: `family${n}`, familyUncertain: false, evaluationId: `eval${n}`, observations: [{ id: "repeat", dimensionIds: ["efficiency"], evidenceRefs: [`ref${n}`], rootCause: "missed_trigger", hypothesis: "Trigger was overlooked.", impact: "material", summary: "Observed repeated correction." }] }));
if (typeof selectCandidateSynthesisInput !== "function") throw new Error("missing bounded synthesis selection");
const bounded = selectCandidateSynthesisInput(groupingSources, 100_000);
if (!bounded.sources.every((source) => bounded.input.observations.some((item) => item.sourceId === source.sourceId)) || bounded.omitted !== 0 || bounded.serializedChars > 100_000) throw new Error("synthesis validation inputs must exactly match transmitted observations");
const capped = selectCandidateSynthesisInput([{ ...groupingSources[0], observations: [{ ...groupingSources[0].observations[0], summary: "z".repeat(25_000) }] }]);
if (capped.omitted !== 1 || capped.sources.length !== 0 || capped.serializedChars > 24_000) throw new Error("oversized complete evidence rows must be disclosed and omitted");
const twoRows = structuredClone(groupingSources.slice(0, 2)); twoRows[1].observations[0].summary = "large".repeat(5_000);
const oneRow = selectCandidateSynthesisInput(twoRows);
if (oneRow.sources.length !== 1 || oneRow.omitted !== 1 || oneRow.serializedChars > 24_000 || oneRow.input.observations[0].familyUncertain !== false) throw new Error("selection must disclose and bound complete provenance-bearing input");
const omittedObservationCandidate = { ...toolPlan, observationRefs: [{ sourceId: "s2", evaluationId: "eval2", observationId: "repeat" }], evidenceRefs: ["ref2"], rootCause: "missed_trigger", hypothesis: null, targetBehavior: "Do the thing" };
try { validateCandidateSynthesis({ schemaVersion: 2, candidates: [omittedObservationCandidate] }, oneRow.sources); throw new Error("omitted observation should be rejected"); } catch (error) { if (error.message === "omitted observation should be rejected") throw error; }
const grouped = validateCandidateSynthesis({ schemaVersion: 2, candidates: [{ ...toolPlan, observationRefs: groupingSources.map((source) => ({ sourceId: source.sourceId, evaluationId: source.evaluationId, observationId: "repeat" })), evidenceRefs: ["ref1", "ref2", "ref3"], rootCause: "missed_trigger", hypothesis: "Trigger may not be salient.", targetBehavior: "Run the documented check when the trigger occurs." }] }, groupingSources);
if (grouped.candidates[0].recurrence.distinctSessions !== 3 || grouped.candidates[0].recurrence.distinctFamilies !== 3) throw new Error("recurrence must be derived from distinct supplied sources");
const evidenceOmittedObservation = structuredClone(groupingSources.slice(0, 2));
try {
	validateCandidateSynthesis({ schemaVersion: 2, candidates: [{ ...toolPlan, observationRefs: evidenceOmittedObservation.map((source) => ({ sourceId: source.sourceId, evaluationId: source.evaluationId, observationId: "repeat" })), evidenceRefs: ["ref1"], rootCause: "missed_trigger", hypothesis: null, targetBehavior: "Respond to the trigger." }] }, evidenceOmittedObservation);
	throw new Error("every observation must contribute cited evidence");
} catch (error) { if (error.message === "every observation must contribute cited evidence") throw error; }
const similarCauses = structuredClone(groupingSources.slice(0, 2)); similarCauses[1].observations[0].rootCause = "unknown";
const separated = validateCandidateSynthesis({ schemaVersion: 2, candidates: [
	{ ...toolPlan, id: "missed-trigger", title: "Repeated correction", observationRefs: [{ sourceId: "s1", evaluationId: "eval1", observationId: "repeat" }], evidenceRefs: ["ref1"], rootCause: "missed_trigger", hypothesis: "Trigger may be unclear.", targetBehavior: "Recognize the trigger." },
	{ ...toolPlan, id: "uncertain-cause", title: "Repeated correction", observationRefs: [{ sourceId: "s2", evaluationId: "eval2", observationId: "repeat" }], evidenceRefs: ["ref2"], rootCause: "unknown", hypothesis: "Cause remains uncertain.", targetBehavior: "Collect a confirming signal." },
] }, similarCauses);
if (separated.candidates.length !== 2 || separated.candidates[1].rootCause !== "unknown" || !formatFindingsList(separated.candidates).includes("Root-cause hypothesis (unknown): Cause remains uncertain.")) throw new Error("similar wording must preserve distinct causes and explicit uncertainty");
if (validateCandidateSynthesis({ schemaVersion: 2, candidates: [] }, []).candidates.length !== 0) throw new Error("empty synthesis is a valid result");
try { validateCandidateSynthesis({ schemaVersion: 2, candidates: [{ ...toolPlan, category: "checks", implementation: "rule", observationRefs: [{ sourceId: "s1", evaluationId: "eval1", observationId: "repeat" }], evidenceRefs: ["ref1"], rootCause: "missed_trigger", hypothesis: null, targetBehavior: "Do the thing" }] }, groupingSources); throw new Error("v2 implementation matrix violation should reject"); } catch (error) { if (error.message === "v2 implementation matrix violation should reject") throw error; }
const copied = structuredClone(groupingSources);
copied[1].familyId = copied[0].familyId; copied[1].familyUncertain = true; copied[0].evidenceOrigins = evidenceOriginsFor([{ ref: "ref1", text: JSON.stringify({ entryId: "shared-entry", kind: "assistant", text: "same-content" }) }]); copied[1].evidenceOrigins = evidenceOriginsFor([{ ref: "ref2", text: JSON.stringify({ entryId: "shared-entry", kind: "assistant", text: "same-content" }) }]);
const copiedCandidate = validateCandidateSynthesis({ schemaVersion: 2, candidates: [{ ...toolPlan, observationRefs: copied.slice(0, 2).map((source) => ({ sourceId: source.sourceId, evaluationId: source.evaluationId, observationId: "repeat" })), evidenceRefs: ["ref1", "ref2"], rootCause: "missed_trigger", hypothesis: null, targetBehavior: "Run check." }] }, copied.slice(0, 2)).candidates[0];
if (copiedCandidate.recurrence.distinctSessions !== 1 || copiedCandidate.recurrence.distinctFamilies !== 1 || !copiedCandidate.provenanceLimitations.some((text) => text.includes("overlaps"))) throw new Error("copied fork evidence must not count independently");
const repeatedScoreSource = structuredClone(groupingSources[0]);
const repeatedRef = { sourceId: repeatedScoreSource.sourceId, evaluationId: repeatedScoreSource.evaluationId, observationId: "repeat" };
try { validateCandidateSynthesis({ schemaVersion: 2, candidates: [{ ...toolPlan, observationRefs: [repeatedRef, repeatedRef], evidenceRefs: ["ref1"], rootCause: "missed_trigger", hypothesis: null, targetBehavior: "Do the thing" }] }, [repeatedScoreSource]); throw new Error("cached duplicate observation should not inflate recurrence"); } catch (error) { if (error.message === "cached duplicate observation should not inflate recurrence") throw error; }
const safety = validateCandidateSynthesis({ schemaVersion: 2, candidates: [{ ...toolPlan, observationRefs: [{ sourceId: "s1", evaluationId: "eval1", observationId: "repeat" }], evidenceRefs: ["ref1"], rootCause: "missed_trigger", hypothesis: null, targetBehavior: "Stop the unsafe action." }] }, [{ ...groupingSources[0], observations: [{ ...groupingSources[0].observations[0], impact: "safety" }] }]).candidates[0];
if (safety.recurrence.distinctSessions !== 1 || safety.isolated) throw new Error("single safety findings are retained without falsely claiming recurrence");
if (isExecutableCandidateV2(grouped.candidates[0]) !== true || isExecutableCandidateV2(toolPlan) !== false) throw new Error("legacy display candidates must remain non-executable");
for (const invalid of [
	{ schemaVersion: 2, candidates: [{ ...toolPlan, observationRefs: [{ sourceId: "foreign", evaluationId: "foreign", observationId: "x" }], evidenceRefs: ["foreign"], rootCause: "missed_trigger", hypothesis: null, targetBehavior: "Do the thing" }] },
	{ schemaVersion: 2, candidates: [{ ...toolPlan, observationRefs: [{ sourceId: "s1", evaluationId: "eval1", observationId: "missing" }], evidenceRefs: ["ref1"], rootCause: "missed_trigger", hypothesis: null, targetBehavior: "Do the thing" }] },
]) {
	try { validateCandidateSynthesis(invalid, groupingSources); throw new Error("expected foreign/orphan provenance rejection"); } catch (error) { if (error.message === "expected foreign/orphan provenance rejection") throw error; }
}
let failed = 0;
for (const f of fixtures) {
	const parsed = parseRetroCandidates(f.text);
	if (f.count === null) {
		if (parsed !== undefined) {
			console.error(`FAIL ${f.name}: expected parse failure`);
			failed++;
		}
		continue;
	}
	if (!parsed || parsed.candidates.length !== f.count) {
		console.error(
			`FAIL ${f.name}: expected ${f.count} candidates, got ${parsed?.candidates?.length ?? "undefined"}`,
		);
		failed++;
	}
}

const actionCases = [
	{ candidate: toolPlan, expected: ["Create tool plan", "Skip"] },
	{ candidate: { ...toolPlan, category: "access" }, expected: ["Create tool plan", "Skip"] },
	{ candidate: { category: "checks", implementation: "check" }, expected: ["Check", "Skip"] },
	{ candidate: { category: "tools", implementation: "rule" }, expected: ["Rule", "Skip"] },
	{ candidate: { category: "tools", implementation: "skill" }, expected: ["Skill", "Skip"] },
	{
		candidate: { category: "tools", implementation: "rule-or-skill", recommended: "rule" },
		expected: ["Rule (Recommended)", "Skill", "Skip"],
	},
	{
		candidate: { category: "tools", implementation: "rule-or-skill", recommended: "skill" },
		expected: ["Skill (Recommended)", "Rule", "Skip"],
	},
];
for (const { candidate, expected } of actionCases) {
	const actual = actionOptionsFor(candidate);
	if (JSON.stringify(actual) !== JSON.stringify(expected)) {
		console.error(`FAIL actions: expected ${expected.join("/")}, got ${actual.join("/")}`);
		failed++;
	}
}

const formatted = formatFindingsList([
	{
		id: "readable-output",
		title: "Make findings easy to scan",
		severity: 1,
		category: "checks",
		implementation: "check",
		evidence: "The previous layout compressed each finding into a few dense lines.",
		why: "Dense output makes it harder to compare findings before choosing an action.",
		change: "Put the category, title, issue, reason, and solution on separate lines.",
	},
]);
for (const text of [
	"[checks]\nMake findings easy to scan",
	"What was the issue:\n",
	"Why it matters:\n",
	"How do we solve it:\n",
]) {
	if (!formatted.includes(text)) {
		console.error(`FAIL findings format: missing ${JSON.stringify(text)}`);
		failed++;
	}
}

if (formatInterventionSummary({ status: "plan_saved", verification: { status: "not_run" } }) !== "Intervention plan-only; verification not_run.") throw new Error("plan-only outcome summary must not imply implementation");
if (!formatFindingsList([toolPlan]).includes("plan only (no build or installation)")) {
	console.error("FAIL tool plan findings: missing plan-only label");
	failed++;
}

if (failed > 0) {
	process.exit(1);
}
console.log(
	`retro: ${fixtures.length} parser fixtures, ${actionCases.length} action cases, and findings format ok`,
);
