import { closeSync, existsSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { PROMPT_VERSION, RUBRIC_HASH, RUBRIC_VERSION, validateEvaluation } from "./retro-review.mjs";
import { evidenceOriginsFor, isExecutableCandidateV2, validateCandidateSynthesis } from "./retro-parse.mjs";
import { SELECTION_VERSION } from "./retro-evidence-selection.mjs";
import { isProposalKindCompatible, textProposalId, validateSkillFrontmatter } from "./retro-proposals.mjs";
import { verifyHistoricalExposure } from "./retro-followup.mjs";

/** @typedef {import("./retro-review.mjs").SessionEvaluation} SessionEvaluation */
/** @typedef {"scoring"|"review_ready"|"partial"|"cancelled"|"failed"|"complete"} RunStatus */
/** @typedef {{sourceId:string,sessionId:string,familyId:string,name?:string,path:string|null,cwd:string|null,leafId:string|null,cutoff:{entryId:string|null,line:number|null,byteLength:number|null,capturedAt:string},fingerprint:string,warnings:string[],selectionVersion:string,availableRefs:{ref:string}[],excerpts:{ref:string,text:string}[],omissionAccounting?:{omittedEventCount:number,omittedCharCount:number,accounting:Record<string,unknown>}}} StoredSource */
/** @typedef {{schemaVersion:2,runId:string,projectKey:string,createdAt:string,updatedAt:string,status:RunStatus,sources:StoredSource[],evaluations:SessionEvaluation[],scoringErrors:unknown[],candidates:unknown[],decisions:unknown[],guidance:unknown[],proposals:unknown[],outcomes:unknown[],followups:unknown[],warnings:unknown[],usage:unknown,reuseProvenance:{sourceId:string,runId:string,originalSourceId:string}[]}} RunReportV2 */
/** @typedef {Omit<RunReportV2,"schemaVersion"|"reuseProvenance"> & {schemaVersion:1}} RunReportV1 */
/** @typedef {Omit<RunReportV2,"schemaVersion"> & {schemaVersion:3,previewDecisions:any[],applyResults:any[]}} RunReportV3 */
/** @typedef {RunReportV1|RunReportV2|RunReportV3} StoredRunReport */
/** @typedef {{report:StoredRunReport,warning:undefined}|{report:undefined,warning:string}} ReadRunReportResult */
/** @typedef {{reports:StoredRunReport[],warnings:string[]}} ListedRunReports */

/** POSIX mode bits enforce private storage; Windows ACLs are controlled by the host account and are not set here. */
/** @type {3} */
export const RUN_REPORT_VERSION = 3;
export const MAX_RUN_REPORT_BYTES = 4 * 1024 * 1024;
export const MAX_CITED_EXCERPTS_PER_SOURCE = 24_000;
export const MAX_STORED_MANIFEST_BYTES = 4_000;
export const MAX_INTERVENTION_BYTES = 1024 * 1024;
const MAX_INTERVENTION_FILES = 256;
const MAX_VERIFICATION_COMMANDS = 256;
const MAX_LISTED_RUNS = 1_000;
export const PRUNE_REMINDER_COUNT = 20;
export const PRUNE_KEEP_RUNS = 10;
export const PRUNE_MIN_AGE_DAYS = 30;
const PRUNE_MIN_AGE_MS = PRUNE_MIN_AGE_DAYS * 24 * 60 * 60 * 1_000;
const REPORT_FIELDS_V1 = ["schemaVersion", "runId", "projectKey", "createdAt", "updatedAt", "status", "sources", "evaluations", "scoringErrors", "candidates", "decisions", "guidance", "proposals", "outcomes", "followups", "warnings", "usage"];
const REPORT_FIELDS_V2 = [...REPORT_FIELDS_V1, "reuseProvenance"];
const REPORT_FIELDS_V3 = [...REPORT_FIELDS_V2, "previewDecisions", "applyResults"];
const STATUSES = new Set(["scoring", "review_ready", "partial", "cancelled", "failed", "complete"]);
const SECRET_KEY = /^(?:authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|password)$/i;
const SECRET_TEXT = /-----BEGIN (?:OPENSSH |RSA |DSA |EC )?PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9._~+\/-]+=*/i;
// Evidence excerpts can be JSON strings containing the redactor's quoted marker.
const SECRET_ASSIGNMENT = /\b(?:authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|password)\s*[:=]\s*(?!["']?\[REDACTED\]|\\"\[REDACTED\]\\")(?:"[^"]+"|'[^']+'|[^\s,;}]+)/i;
// Known credential patterns only; arbitrary sensitive prose cannot be detected comprehensively.
const writeQueues = new Map();
/** @param {string} text */
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
/** @param {unknown} value @returns {value is Record<string, any>} */
const isRecord = (value) => !!value && typeof value === "object" && !Array.isArray(value);
/** @param {unknown} value */
const isoDate = (value) => typeof value === "string" && Number.isFinite(Date.parse(value));

/** Matches Pi's PI_CODING_AGENT_DIR override and default agent directory. */
export function getAgentDirectory() {
	return process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");
}
/** @param {string} cwd */
export function canonicalProjectPath(cwd) {
	return realpathSync(resolve(cwd));
}
/** @param {string} cwd @param {string} [agentDirectory] */
export function projectKeyFor(cwd, agentDirectory = getAgentDirectory()) {
	void agentDirectory;
	return sha256(canonicalProjectPath(cwd));
}
/** @param {string} cwd @param {string} [agentDirectory] */
export function projectStorePath(cwd, agentDirectory = getAgentDirectory()) {
	const root = resolve(agentDirectory);
	let canonicalRoot = root;
	try {
		if (lstatSync(root).isSymbolicLink()) throw new Error("Unsafe agent directory");
		canonicalRoot = realpathSync(root);
	} catch (error) {
		if (/** @type {NodeJS.ErrnoException} */ (error).code !== "ENOENT") throw error;
	}
	return join(canonicalRoot, "retro", projectKeyFor(cwd), "runs");
}

/** Create private directories under the trusted agent root, refusing links in the store tree. @param {string} agentDirectory @param {string[]} children */
function ensureStoreDirectories(agentDirectory, children) {
	const requestedRoot = resolve(agentDirectory);
	mkdirSync(requestedRoot, { recursive: true, mode: 0o700 });
	const rootStat = lstatSync(requestedRoot);
	if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new Error("Unsafe agent directory");
	const canonicalRoot = realpathSync(requestedRoot);
	let current = canonicalRoot;
	for (const child of children) {
		current = join(current, child);
		try {
			mkdirSync(current, { mode: 0o700 });
		} catch (error) {
			if (/** @type {NodeJS.ErrnoException} */ (error).code !== "EEXIST") throw error;
		}
		const stat = lstatSync(current);
		if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`Unsafe store directory: ${current}`);
		if (process.platform !== "win32") chmodSync(current, 0o700);
	}
	return { root: canonicalRoot, directory: current };
}

/** @param {string} cwd @param {string} interventionId @param {string} [agentDirectory] */
export function interventionPathFor(cwd, interventionId, agentDirectory = getAgentDirectory()) {
	if (!isUuid(interventionId)) throw new Error("Invalid intervention ID");
	return join(dirname(projectStorePath(cwd, agentDirectory)), "interventions", `${interventionId}.json`);
}

/** Validate intervention provenance against its originating report. @param {unknown} value @param {any} report */
function validateIntervention(value, report) {
	if (!isRecord(value) || Object.keys(value).some((key) => !["schemaVersion", "interventionId", "runId", "candidateId", "kind", "scope", "appliedAt", "files", "status", "targetBehavior", "evidenceRefs", "baselineEvaluationRefs", "verification", "limitations"].includes(key)) || value.schemaVersion !== 1 || !isUuid(value.interventionId) || value.runId !== report.runId || typeof value.candidateId !== "string" || !["rule", "skill", "tool-plan", "check"].includes(value.kind) || !["repo", "global"].includes(value.scope) || !isoDate(value.appliedAt) || !["applied", "unchanged", "partial", "failed", "plan_saved"].includes(value.status) || typeof value.targetBehavior !== "string" || !value.targetBehavior.trim() || value.targetBehavior.length > 2_000 || !Array.isArray(value.files) || value.files.length > MAX_INTERVENTION_FILES || !Array.isArray(value.evidenceRefs) || value.evidenceRefs.some((ref) => typeof ref !== "string") || !Array.isArray(value.baselineEvaluationRefs) || value.baselineEvaluationRefs.some((ref) => typeof ref !== "string") || !isRecord(value.verification) || !["passed", "failed", "not_run", "unknown"].includes(value.verification.status) || !Array.isArray(value.verification.commands) || value.verification.commands.length > MAX_VERIFICATION_COMMANDS || !Array.isArray(value.limitations) || value.limitations.some((item) => typeof item !== "string" || item.length > 2_000)) throw new Error("Invalid intervention record or status");
	const candidate = /** @type {any[]} */ (report.candidates).find((item) => item.id === value.candidateId);
	const kindMatches = candidate && (candidate.implementation === "check" ? value.kind === "check" : candidate.implementation === "tool-plan" ? value.kind === "tool-plan" : candidate.implementation === "skill" ? value.kind === "skill" : candidate.implementation === "rule" ? value.kind === "rule" : candidate.implementation === "rule-or-skill" && ["rule", "skill"].includes(value.kind));
	if (!candidate || !kindMatches || candidate.targetBehavior !== value.targetBehavior || report.decisions.find((/** @type {any} */ decision) => decision.candidateId === value.candidateId)?.decision !== "accepted" || value.scope === "global" && !report.guidance.some((/** @type {any} */ guidance) => guidance.candidateId === value.candidateId && guidance.scopeApproved) || value.evidenceRefs.length !== candidate.evidenceRefs.length || new Set(value.evidenceRefs).size !== candidate.evidenceRefs.length || value.evidenceRefs.some((ref) => !candidate.evidenceRefs.includes(ref))) throw new Error("Intervention candidate/evidence provenance mismatch");
	const baselineRefs = new Set(/** @type {any[]} */ (candidate.observationRefs).map((ref) => `${ref.sourceId}:${ref.evaluationId}`));
	if (value.baselineEvaluationRefs.length !== baselineRefs.size || new Set(value.baselineEvaluationRefs).size !== baselineRefs.size || value.baselineEvaluationRefs.some((ref) => !baselineRefs.has(ref))) throw new Error("Intervention baseline evaluation provenance mismatch");
	for (const ref of /** @type {string[]} */ (candidate.evidenceRefs)) if (!(/** @type {any[]} */ (report.sources)).some((/** @type {any} */ source) => source.excerpts.some((/** @type {any} */ excerpt) => excerpt.ref === ref))) throw new Error("Intervention evidence is absent from the originating report");
	for (const ref of /** @type {any[]} */ (candidate.observationRefs)) {
		const evaluation = /** @type {any[]} */ (report.evaluations).find((item) => item.sourceId === ref.sourceId && `${item.sourceId}:${item.sourceFingerprint}` === ref.evaluationId);
		if (!(/** @type {any[]} */ (evaluation?.observations ?? [])).some((observation) => observation.id === ref.observationId && observation.evidenceRefs.some((/** @type {string} */ evidence) => candidate.evidenceRefs.includes(evidence)))) throw new Error("Intervention evaluation provenance mismatch");
	}
	if (value.status === "plan_saved" && value.kind !== "tool-plan" || value.kind === "tool-plan" && ["applied", "unchanged"].includes(value.status) || value.status === "unchanged" && (!value.files.length || value.files.some((file) => file.afterHash === null || file.beforeHash === null || file.beforeHash !== file.afterHash)) || value.status === "applied" && (!value.files.length || value.files.some((file) => file.afterHash === null || file.beforeHash === file.afterHash)) || value.status === "partial" && (!value.files.length || value.files.every((file) => file.beforeHash !== null && file.afterHash !== null && file.beforeHash === file.afterHash)) || !value.files.length && value.status !== "failed") throw new Error("Intervention status does not match observed file states");
	for (const file of value.files) if (!isRecord(file) || Object.keys(file).some((key) => !["path", "beforeHash", "afterHash"].includes(key)) || typeof file.path !== "string" || !isAbsolute(file.path) || (file.beforeHash !== null && (typeof file.beforeHash !== "string" || !/^[a-f0-9]{64}$/i.test(file.beforeHash))) || (file.afterHash !== null && (typeof file.afterHash !== "string" || !/^[a-f0-9]{64}$/i.test(file.afterHash)))) throw new Error("Invalid intervention file state");
	if (new Set(value.verification.commands.map((command) => command?.toolCallId)).size !== value.verification.commands.length) throw new Error("Duplicate verification tool-call ID");
	for (const command of value.verification.commands) if (!isRecord(command) || Object.keys(command).some((key) => !["toolCallId", "parentToolCallId", "command", "isVerification", "exitCode", "isError", "output"].includes(key)) || typeof command.toolCallId !== "string" || command.parentToolCallId !== undefined && command.parentToolCallId !== null && typeof command.parentToolCallId !== "string" || !command.toolCallId || typeof command.command !== "string" || command.command.length > 2_000 || typeof command.isVerification !== "boolean" || (command.exitCode !== null && !Number.isInteger(command.exitCode)) || (command.isError !== null && typeof command.isError !== "boolean") || typeof command.output !== "string" || command.output.length > 4_000) throw new Error("Invalid observed verification result");
	if (value.verification.status === "not_run" && value.verification.commands.length || value.verification.status === "passed" && (!value.verification.commands.some((command) => command.isVerification) || value.verification.commands.some((command) => command.isVerification && (command.exitCode !== 0 || command.isError !== false))) || value.verification.status === "failed" && !value.verification.commands.some((command) => command.isVerification && (command.isError === true || command.exitCode !== null && command.exitCode !== 0)) || value.verification.status === "unknown" && (!value.verification.commands.length || value.verification.commands.filter((command) => command.isVerification).length > 0 && value.verification.commands.filter((command) => command.isVerification).every((command) => command.exitCode !== null && command.isError !== null && command.exitCode === 0 && command.isError === false))) throw new Error("Verification status is unsupported by observed results");
	assertJsonSafe(value, "Intervention");
	if (Buffer.byteLength(JSON.stringify(value), "utf8") > MAX_INTERVENTION_BYTES) throw new Error("Intervention exceeds 1 MiB");
	return value;
}

/** Check intervention storage before an approved mutation without publishing a record. @param {string} cwd @param {string} [agentDirectory] */
export function preflightInterventionStorage(cwd, agentDirectory = getAgentDirectory()) {
	const { directory } = ensureStoreDirectories(agentDirectory, ["retro", projectKeyFor(cwd, agentDirectory), "interventions"]);
	const probe = join(directory, `.intervention-probe.${randomUUID()}.tmp`);
	let fd;
	try { fd = openSync(probe, "wx", 0o600); fsyncSync(fd); closeSync(fd); fd = undefined; unlinkSync(probe); }
	catch (error) { if (fd !== undefined) closeSync(fd); try { unlinkSync(probe); } catch { /* not created */ } throw error; }
}

/** Publish immutable intervention via exclusive hard-link publication, matching report storage. @param {unknown} record @param {{cwd:string,agentDirectory?:string,_testHooks?:{afterTempWrite?:()=>void}}} options */
export function saveIntervention(record, { cwd, agentDirectory = getAgentDirectory(), _testHooks } ) {
	const reportResult = isRecord(record) && typeof record.runId === "string" ? readRunReport(cwd, record.runId, { agentDirectory }) : undefined;
	if (!reportResult?.report) throw new Error("Originating run report is unavailable");
	const valid = validateIntervention(record, reportResult.report);
	const directory = dirname(interventionPathFor(cwd, valid.interventionId, agentDirectory));
	const path = interventionPathFor(cwd, valid.interventionId, agentDirectory);
	const temp = join(directory, `.intervention.${randomUUID()}.tmp`);
	let fd, tempCreated = false;
	try {
		ensureStoreDirectories(agentDirectory, ["retro", projectKeyFor(cwd, agentDirectory), "interventions"]);
		assertSafeReportDestination(path);
		fd = openSync(temp, "wx", 0o600); tempCreated = true; writeFileSync(fd, JSON.stringify(valid), "utf8"); fsyncSync(fd); closeSync(fd); fd = undefined;
		if (process.platform !== "win32") chmodSync(temp, 0o600);
		_testHooks?.afterTempWrite?.();
		assertSafeReportDestination(path);
		linkSync(temp, path); unlinkSync(temp); tempCreated = false;
	} catch (error) {
		if (fd !== undefined) closeSync(fd);
		if (tempCreated) try { unlinkSync(temp); } catch { /* not published */ }
		if (/** @type {NodeJS.ErrnoException} */ (error).code !== "EEXIST") {
			let recoveryPath;
			try {
				const recovery = ensureStoreDirectories(agentDirectory, ["retro", projectKeyFor(cwd, agentDirectory), "runs", valid.runId, "intervention-recovery"]);
				recoveryPath = join(recovery.directory, `${valid.interventionId}.json`);
				const recoveryTemp = join(recovery.directory, `.recovery.${randomUUID()}.tmp`);
				const recoveryFd = openSync(recoveryTemp, "wx", 0o600);
				try { writeFileSync(recoveryFd, JSON.stringify(valid), "utf8"); fsyncSync(recoveryFd); } finally { closeSync(recoveryFd); }
				try { linkSync(recoveryTemp, recoveryPath); } finally { try { unlinkSync(recoveryTemp); } catch { /* published or already removed */ } }
			} catch { recoveryPath = undefined; }
			if (recoveryPath) throw new Error(`${error instanceof Error ? error.message : String(error)}; recoverable private intervention data saved at ${recoveryPath}`);
		}
		throw error;
	}
	return path;
}

/** @param {string} cwd @param {string} runId @param {string} [agentDirectory] */
export function reportPathFor(cwd, runId, agentDirectory = getAgentDirectory()) {
	if (!isUuid(runId)) throw new Error("Invalid run ID");
	return join(projectStorePath(cwd, agentDirectory), runId, "report.json");
}
/** @param {unknown} value */
function isUuid(value) {
	return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

/** @param {string} cwd @param {{agentDirectory?:string,now?:string|Date}} [options] @returns {RunReportV3} */
export function createRunReport(cwd, { agentDirectory = getAgentDirectory(), now = new Date() } = {}) {
	const timestamp = (now instanceof Date ? now : new Date(now)).toISOString();
	return {
		schemaVersion: RUN_REPORT_VERSION, runId: randomUUID(), projectKey: projectKeyFor(cwd, agentDirectory), createdAt: timestamp, updatedAt: timestamp,
		status: "scoring", sources: [], evaluations: [], scoringErrors: [], candidates: [], decisions: [], guidance: [], proposals: [], outcomes: [], followups: [], warnings: [], usage: {}, reuseProvenance: [], previewDecisions: [], applyResults: [],
	};
}

/** @param {unknown} value @param {string} label */
function assertJsonSafe(value, label) {
	try { JSON.stringify(value); } catch { throw new Error(`${label} is not JSON serializable`); }
	/** @param {unknown} item */
	const visit = (item) => {
		if (typeof item === "string") {
			if (SECRET_TEXT.test(item) || SECRET_ASSIGNMENT.test(item)) throw new Error(`${label} contains credential-bearing text`);
			return;
		}
		if (Array.isArray(item)) { for (const child of item) visit(child); return; }
		if (!isRecord(item)) return;
		for (const [key, child] of Object.entries(item)) {
			if (SECRET_KEY.test(key) && child !== "[REDACTED]") throw new Error(`${label} contains an unredacted credential field`);
			visit(child);
		}
	};
	visit(value);
}

/** Validate without changing legacy bytes or inventing v2 provenance. @param {unknown} raw @param {string} cwd @param {string} [agentDirectory] @returns {StoredRunReport} */
export function validateRunReport(raw, cwd, agentDirectory = getAgentDirectory()) {
	if (!isRecord(raw)) throw new Error("Invalid run report fields");
	if (![1, 2, RUN_REPORT_VERSION].includes(raw.schemaVersion)) throw new Error("Unsupported run report version");
	const reportFields = raw.schemaVersion === 1 ? REPORT_FIELDS_V1 : raw.schemaVersion === 2 ? REPORT_FIELDS_V2 : REPORT_FIELDS_V3;
	if (Object.keys(raw).length !== reportFields.length || Object.keys(raw).some((key) => !reportFields.includes(key))) throw new Error("Invalid run report fields");
	const report = /** @type {Record<string, any>} */ (raw);
	if (!isUuid(report.runId) || report.projectKey !== projectKeyFor(cwd, agentDirectory) || !isoDate(report.createdAt) || !isoDate(report.updatedAt) || !STATUSES.has(report.status)) throw new Error("Invalid run report identity or status");
	for (const field of ["sources", "evaluations", "scoringErrors", "candidates", "decisions", "guidance", "proposals", "outcomes", "followups", "warnings"]) if (!Array.isArray(report[field])) throw new Error(`Run report ${field} must be an array`);
	if (!isRecord(report.usage)) throw new Error("Run report usage must be an object");
	const sources = new Map();
	for (const item of report.sources) {
		if (!isRecord(item) || Object.keys(item).some((key) => !["sourceId", "sessionId", "familyId", "name", "path", "cwd", "leafId", "cutoff", "fingerprint", "warnings", "selectionVersion", "availableRefs", "excerpts", "omissionAccounting"].includes(key))) throw new Error("Invalid stored source fields");
		if ((item.name !== undefined && (typeof item.name !== "string" || item.name.length > 500)) || ["sourceId", "sessionId", "familyId", "fingerprint", "selectionVersion"].some((key) => typeof item[key] !== "string" || !item[key]) || (item.path !== null && (typeof item.path !== "string" || !isAbsolute(item.path))) || (item.cwd !== null && (typeof item.cwd !== "string" || !isAbsolute(item.cwd))) || (item.leafId !== null && typeof item.leafId !== "string") || !isRecord(item.cutoff) || Object.keys(item.cutoff).some((key) => !["entryId", "line", "byteLength", "capturedAt"].includes(key)) || !isoDate(item.cutoff.capturedAt) || (item.cutoff.entryId !== undefined && item.cutoff.entryId !== null && typeof item.cutoff.entryId !== "string") || (item.cutoff.line !== undefined && item.cutoff.line !== null && (!Number.isSafeInteger(item.cutoff.line) || item.cutoff.line < 0)) || (item.cutoff.byteLength !== undefined && item.cutoff.byteLength !== null && (!Number.isSafeInteger(item.cutoff.byteLength) || item.cutoff.byteLength < 0)) || !Array.isArray(item.warnings) || !Array.isArray(item.availableRefs) || !Array.isArray(item.excerpts)) throw new Error("Invalid stored source metadata");
		if (!/^[a-f0-9]{64}$/i.test(item.fingerprint)) throw new Error("Stored source fingerprint must be SHA-256 hex");
		if (sources.has(item.sourceId) || item.warnings.some((warning) => typeof warning !== "string")) throw new Error("Duplicate source ID or invalid warnings");
		if (Buffer.byteLength(JSON.stringify(item.availableRefs), "utf8") > MAX_STORED_MANIFEST_BYTES) throw new Error("Stored evidence manifest exceeds 4,000 serialized bytes");
		const refs = new Set();
		for (const ref of item.availableRefs) {
			if (!isRecord(ref) || Object.keys(ref).some((key) => !["ref", "entryId", "line", "kind", "timelineIndex"].includes(key)) || typeof ref.ref !== "string" || !ref.ref || refs.has(ref.ref) || (ref.entryId !== undefined && ref.entryId !== null && typeof ref.entryId !== "string") || (ref.line !== undefined && ref.line !== null && (!Number.isSafeInteger(ref.line) || ref.line < 0)) || (ref.timelineIndex !== undefined && (!Number.isSafeInteger(ref.timelineIndex) || ref.timelineIndex < 0)) || (ref.kind !== undefined && !["user", "assistant", "tool-call", "tool-result", "nested-call", "instruction", "gap"].includes(ref.kind))) throw new Error("Invalid available evidence refs");
			refs.add(ref.ref);
		}
		let excerptChars = 0;
		const citationRefs = new Set();
		for (const excerpt of item.excerpts) {
			if (!isRecord(excerpt) || Object.keys(excerpt).some((key) => key !== "ref" && key !== "text") || typeof excerpt.ref !== "string" || typeof excerpt.text !== "string" || !excerpt.text || citationRefs.has(excerpt.ref)) throw new Error("Invalid stored excerpt");
			citationRefs.add(excerpt.ref);
			excerptChars += excerpt.text.length;
		}
		if (excerptChars > MAX_CITED_EXCERPTS_PER_SOURCE) throw new Error("Stored excerpts exceed the per-source limit");
		if (item.omissionAccounting !== undefined) {
			const omission = item.omissionAccounting;
			if (!isRecord(omission) || Object.keys(omission).some((key) => !["omittedEventCount", "omittedCharCount", "accounting"].includes(key)) || !Number.isSafeInteger(omission.omittedEventCount) || omission.omittedEventCount < 0 || !Number.isSafeInteger(omission.omittedCharCount) || omission.omittedCharCount < 0 || !isRecord(omission.accounting) || Object.keys(omission.accounting).some((key) => !["evidenceBytes", "manifestBytes", "warningBytes", "metadataBytes", "warningsOmitted", "manifestRefsOmitted", "promptContextTokens"].includes(key)) || Object.entries(omission.accounting).some(([key, value]) => key === "promptContextTokens" ? value !== null && (!Number.isSafeInteger(value) || value < 0) : !Number.isSafeInteger(value) || value < 0)) throw new Error("Invalid omission accounting");
		}
		if ([...citationRefs].some((ref) => refs.has(ref))) throw new Error("Manifest refs must not duplicate supplied evidence refs");
		assertJsonSafe(item, "Stored source");
		sources.set(item.sourceId, { source: item, citationRefs: [...citationRefs], expansionRefs: [...refs] });
	}
	for (const evaluation of report.evaluations) {
		if (!isRecord(evaluation)) throw new Error("Invalid stored evaluation");
		const source = sources.get(evaluation.sourceId);
		if (!source || source.source.fingerprint !== evaluation.sourceFingerprint || source.source.selectionVersion !== evaluation.selectionVersion) throw new Error("Evaluation does not match a stored source");
		try {
			validateEvaluation(evaluation, {
				sourceId: source.source.sourceId, sourceFingerprint: source.source.fingerprint, selectionVersion: source.source.selectionVersion,
				judge: evaluation.judge, citationRefs: source.citationRefs, expansionRefs: source.expansionRefs,
				rubricVersion: RUBRIC_VERSION, rubricHash: RUBRIC_HASH, promptVersion: PROMPT_VERSION,
			});
			if (!["2", SELECTION_VERSION].includes(evaluation.selectionVersion)) throw new Error(`selectionVersion ${evaluation.selectionVersion} is not supported`);
			// Older selections remain readable, but exact-version cache matching prevents their reuse for new scoring.
		} catch (error) {
			throw new Error(`Unsupported or invalid stored evaluation: ${error instanceof Error ? error.message : String(error)}`);
		}
	}
	if (report.candidates.length > 10) throw new Error("Too many persisted candidates");
	const eligibleSources = /** @type {any[]} */ (report.evaluations.flatMap((/** @type {any} */ evaluation) => {
		const source = sources.get(evaluation.sourceId)?.source;
		if (!source) return [];
		return [{ sourceId: source.sourceId, sessionId: source.sessionId, familyId: source.familyId, familyUncertain: source.warnings.some((/** @type {string} */ warning) => warning.includes("family is unverifiable") || warning.includes("family unverifiable")), evaluationId: `${source.sourceId}:${source.fingerprint}`, evidenceOrigins: evidenceOriginsFor(source.excerpts), observations: evaluation.observations.filter((/** @type {any} */ observation) => observation.dimensionIds.some((/** @type {string} */ id) => evaluation.dimensions.find((/** @type {any} */ dimension) => dimension.id === id)?.score !== null && evaluation.dimensions.find((/** @type {any} */ dimension) => dimension.id === id)?.score < 0.5)) }];
	}));
	const candidates = new Map();
	for (const stored of /** @type {any[]} */ (report.candidates)) {
		if (!isRecord(stored) || !isExecutableCandidateV2(stored) || candidates.has(stored.id)) throw new Error("Invalid persisted candidate");
		const { recurrence, impact, isolated, provenanceLimitations, ...modelFields } = stored;
		const validated = validateCandidateSynthesis({ schemaVersion: 2, candidates: [modelFields] }, eligibleSources).candidates[0];
		if (!isDeepStrictEqual(stored, validated)) throw new Error("Persisted candidate fields or derived provenance do not validate");
		candidates.set(stored.id, stored);
	}
	const decisions = new Set();
	for (const decision of /** @type {any[]} */ (report.decisions)) {
		if (!isRecord(decision) || Object.keys(decision).length !== 2 || typeof decision.candidateId !== "string" || !candidates.has(decision.candidateId) || !["accepted", "skipped", "cancelled"].includes(decision.decision) || decisions.has(decision.candidateId)) throw new Error("Invalid candidate decision");
		decisions.add(decision.candidateId);
	}
	const guidanceIds = new Set(), guidanceTargets = new Set();
	for (const guidance of report.guidance) {
		if (!isRecord(guidance) || Object.keys(guidance).some((key) => !["id", "candidateId", "target", "scopeApproved", "path", "originalPath", "kind", "scope", "hash", "sourceBytes", "content", "truncated", "omitted", "redacted", "capturedAt", "provenance", "origin", "missing", "unreadable", "oversized", "writable"].includes(key)) || typeof guidance.id !== "string" || (guidance.candidateId !== null && typeof guidance.candidateId !== "string") || typeof guidance.target !== "boolean" || typeof guidance.scopeApproved !== "boolean" || (guidance.scope === "global" && !guidance.scopeApproved) || typeof guidance.path !== "string" || !isAbsolute(guidance.path) || (guidance.originalPath !== undefined && (typeof guidance.originalPath !== "string" || !isAbsolute(guidance.originalPath) || guidance.originalPath === guidance.path)) || !["rule", "skill", "package-scripts", "tool-plan"].includes(guidance.kind) || !["repo", "global"].includes(guidance.scope) || typeof guidance.origin !== "string" || !guidance.origin || (guidance.hash !== null && (typeof guidance.hash !== "string" || !/^[a-f0-9]{64}$/i.test(guidance.hash))) || (guidance.sourceBytes !== null && (!Number.isSafeInteger(guidance.sourceBytes) || guidance.sourceBytes < 0)) || typeof guidance.content !== "string" || Buffer.byteLength(guidance.content, "utf8") > 32 * 1024 || typeof guidance.truncated !== "boolean" || typeof guidance.omitted !== "boolean" || typeof guidance.redacted !== "boolean" || !isoDate(guidance.capturedAt) || guidance.provenance !== "current-inspection" || ["missing", "unreadable", "oversized", "writable"].some((key) => typeof guidance[key] !== "boolean") || (guidance.missing && (guidance.hash !== null || guidance.sourceBytes !== null)) || (guidance.omitted && !guidance.truncated) || (guidance.redacted && guidance.content !== "" && !"[REDACTED]".startsWith(guidance.content))) throw new Error("Invalid current guidance inspection snapshot");
		if (guidanceIds.has(guidance.id) || (guidance.candidateId !== null && !candidates.has(guidance.candidateId)) || (guidance.target && (guidance.candidateId === null || guidanceTargets.has(guidance.candidateId)))) throw new Error("Guidance snapshot identity or candidate target is invalid");
		guidanceIds.add(guidance.id);
		if (guidance.target) guidanceTargets.add(guidance.candidateId);
		assertJsonSafe(guidance, "Guidance snapshot");
	}
	const guidanceBytesByCandidate = new Map();
	for (const guidance of report.guidance) {
		if (guidance.candidateId === null) continue;
		const bytes = (guidanceBytesByCandidate.get(guidance.candidateId) ?? 0) + Buffer.byteLength(guidance.content, "utf8");
		if (bytes > 32 * 1024) throw new Error("Guidance inspection content exceeds 32 KiB per candidate");
		guidanceBytesByCandidate.set(guidance.candidateId, bytes);
	}
	const proposalIds = new Set();
	for (const proposal of report.proposals) {
		if (!isRecord(proposal) || Object.keys(proposal).some((key) => !["schemaVersion","proposalId","candidateId","kind","scope","targetPath","beforeHash","afterContent","rationale","evidenceRefs","targetBehavior","warnings"].includes(key)) || proposal.schemaVersion !== 1 || typeof proposal.proposalId !== "string" || proposalIds.has(proposal.proposalId) || !candidates.has(proposal.candidateId) || !["rule","skill","tool-plan"].includes(proposal.kind) || !["repo","global"].includes(proposal.scope) || (proposal.scope === "global" && !report.guidance.some((/** @type {any} */ item) => item.candidateId === proposal.candidateId && item.scopeApproved)) || typeof proposal.targetPath !== "string" || !isAbsolute(proposal.targetPath) || (proposal.beforeHash !== null && (typeof proposal.beforeHash !== "string" || !/^[a-f0-9]{64}$/i.test(proposal.beforeHash))) || typeof proposal.afterContent !== "string" || !proposal.afterContent.trim() || Buffer.byteLength(proposal.afterContent, "utf8") > 64 * 1024 || typeof proposal.rationale !== "string" || !proposal.rationale.trim() || proposal.rationale.length > 2_000 || typeof proposal.targetBehavior !== "string" || !proposal.targetBehavior.trim() || proposal.targetBehavior.length > 2_000 || !Array.isArray(proposal.evidenceRefs) || !proposal.evidenceRefs.length || proposal.evidenceRefs.some((/** @type {unknown} */ ref) => typeof ref !== "string" || !candidates.get(proposal.candidateId)?.evidenceRefs.includes(ref)) || !Array.isArray(proposal.warnings) || proposal.warnings.some((/** @type {unknown} */ warning) => typeof warning !== "string" || warning.length > 2_000) || (proposal.kind === "skill" && !validateSkillFrontmatter(proposal.afterContent, proposal.targetPath))) throw new Error("Invalid stored text proposal");
		const target = report.guidance.find((/** @type {any} */ item) => item.candidateId === proposal.candidateId && item.target && item.path === proposal.targetPath && item.kind === proposal.kind && item.scope === proposal.scope);
		const candidate = candidates.get(proposal.candidateId);
		const compatibleKind = isProposalKindCompatible(candidate, proposal.kind);
		const baselineMatches = target && target.missing ? proposal.beforeHash === null && target.content === "" && target.sourceBytes === null : target && target.hash === proposal.beforeHash && target.sourceBytes === Buffer.byteLength(target.content, "utf8") && createHash("sha256").update(target.content, "utf8").digest("hex") === target.hash;
		if (!target || !compatibleKind || !baselineMatches || proposal.proposalId !== textProposalId(proposal) || !decisions.has(proposal.candidateId) || report.decisions.find((/** @type {any} */ item) => item.candidateId === proposal.candidateId)?.decision !== "accepted" || target.truncated || target.omitted || target.unreadable || target.oversized || target.redacted || !target.writable) throw new Error("Proposal does not match its accepted identity and complete inspected baseline");
		proposalIds.add(proposal.proposalId); assertJsonSafe(proposal, "Text proposal");
	}
	if (report.schemaVersion === 3) {
		if (!Array.isArray(report.previewDecisions) || !Array.isArray(report.applyResults) || report.previewDecisions.length > 1_000 || report.applyResults.length > 1_000) throw new Error("Invalid preview/apply event collections");
		const previewIds = new Set();
		for (const event of report.previewDecisions) {
			if (!isRecord(event) || Object.keys(event).some((key) => !["proposalId", "candidateId", "kind", "scope", "path", "beforeHash", "afterHash", "decision", "createdAt"].includes(key)) || typeof event.candidateId !== "string" || !candidates.has(event.candidateId) || !["rule", "skill", "tool-plan", "check"].includes(event.kind) || !["repo", "global"].includes(event.scope) || typeof event.path !== "string" || !isAbsolute(event.path) || (event.beforeHash !== null && (typeof event.beforeHash !== "string" || !/^[a-f0-9]{64}$/i.test(event.beforeHash))) || (event.afterHash !== null && (typeof event.afterHash !== "string" || !/^[a-f0-9]{64}$/i.test(event.afterHash))) || !["approved", "declined", "cancelled", "blocked", "agent_assisted_approved", "agent_assisted_declined"].includes(event.decision) || !isoDate(event.createdAt)) throw new Error("Invalid structured preview decision");
			if (event.kind === "check" ? event.proposalId !== null || event.afterHash !== null || candidates.get(event.candidateId)?.implementation !== "check" || event.scope !== "repo" : typeof event.proposalId !== "string" || !proposalIds.has(event.proposalId) || !report.proposals.some((/** @type {any} */ item) => item.proposalId === event.proposalId && item.candidateId === event.candidateId && item.kind === event.kind && item.scope === event.scope && item.targetPath === event.path && item.beforeHash === event.beforeHash && createHash("sha256").update(item.afterContent, "utf8").digest("hex") === event.afterHash)) throw new Error("Preview decision does not match proposal identity or hashes");
			const identity = `${event.proposalId ?? event.candidateId}:${event.decision}`;
			if (previewIds.has(identity)) throw new Error("Duplicate structured preview decision");
			previewIds.add(identity); assertJsonSafe(event, "Preview decision");
		}
		const applyIds = new Set();
		for (const event of report.applyResults) {
			if (!isRecord(event) || Object.keys(event).some((key) => !["proposalId", "candidateId", "kind", "scope", "path", "beforeHash", "afterHash", "changedPaths", "status", "appliedAt"].includes(key)) || typeof event.proposalId !== "string" || !proposalIds.has(event.proposalId) || typeof event.candidateId !== "string" || !candidates.has(event.candidateId) || !["rule", "skill", "tool-plan"].includes(event.kind) || !["repo", "global"].includes(event.scope) || typeof event.path !== "string" || !isAbsolute(event.path) || (event.beforeHash !== null && (typeof event.beforeHash !== "string" || !/^[a-f0-9]{64}$/i.test(event.beforeHash))) || (event.afterHash !== null && (typeof event.afterHash !== "string" || !/^[a-f0-9]{64}$/i.test(event.afterHash))) || !Array.isArray(event.changedPaths) || event.changedPaths.some((path) => typeof path !== "string" || !isAbsolute(path)) || !["applied", "file_changed_result_not_saved", "published_mismatch", "published_unverified", "blocked"].includes(event.status) || !isoDate(event.appliedAt)) throw new Error("Invalid structured apply result");
			const proposal = report.proposals.find((/** @type {any} */ item) => item.proposalId === event.proposalId);
			const expectedAfterHash = proposal && createHash("sha256").update(proposal.afterContent, "utf8").digest("hex");
			const approval = report.previewDecisions.some((/** @type {any} */ decision) => decision.proposalId === event.proposalId && decision.candidateId === event.candidateId && decision.kind === event.kind && decision.scope === event.scope && decision.path === event.path && decision.beforeHash === event.beforeHash && decision.afterHash === expectedAfterHash && decision.decision === "approved");
			if (!proposal || proposal.candidateId !== event.candidateId || proposal.kind !== event.kind || proposal.scope !== event.scope || proposal.targetPath !== event.path || proposal.beforeHash !== event.beforeHash || applyIds.has(event.proposalId) || (event.status === "blocked" ? event.changedPaths.length !== 0 : event.changedPaths.length !== 1 || event.changedPaths[0] !== event.path || (!["published_unverified", "file_changed_result_not_saved"].includes(event.status) && !event.afterHash)) || (event.status !== "blocked" && !approval) || (event.status === "applied" && event.afterHash !== expectedAfterHash) || (event.status === "published_mismatch" && event.afterHash === expectedAfterHash) || (event.status === "published_unverified" && event.afterHash !== null)) throw new Error("Apply result does not match proposal approval or published outcome");
			applyIds.add(event.proposalId); assertJsonSafe(event, "Apply result");
		}
	}
	if (new Set(/** @type {any[]} */ (report.outcomes).map((item) => item?.interventionId)).size !== report.outcomes.length) throw new Error("Duplicate intervention report link");
	for (const link of report.outcomes) {
		if (!isRecord(link) || Object.keys(link).length !== 1 || !isUuid(link.interventionId)) throw new Error("Invalid intervention report link");
		const interventionPath = interventionPathFor(cwd, link.interventionId, agentDirectory);
		assertSafeReportDestination(interventionPath);
		const interventionStat = lstatSync(interventionPath);
		if (!interventionStat.isFile() || interventionStat.size > MAX_INTERVENTION_BYTES) throw new Error("Intervention file exceeds safe storage bounds");
		const intervention = JSON.parse(readFileSync(interventionPath, "utf8"));
		if (intervention.interventionId !== link.interventionId) throw new Error("Intervention report link ID mismatch");
		validateIntervention(intervention, /** @type {StoredRunReport} */ (report));
	}
	const followupKeys = ["schemaVersion", "interventionId", "sourceId", "sourceFingerprint", "opportunity", "exposure", "result", "evidenceRefs", "reason", "limitations", "exposureRefs", "scopeConfirmation"];
	for (const item of report.followups) {
		if (!isRecord(item) || Object.keys(item).length !== followupKeys.length || Object.keys(item).some((key) => !followupKeys.includes(key)) || item.schemaVersion !== 1 || !isUuid(item.interventionId) || typeof item.sourceId !== "string" || !sources.has(item.sourceId) || sources.get(item.sourceId).source.fingerprint !== item.sourceFingerprint || !["yes", "no", "unknown"].includes(item.opportunity) || !["verified", "unknown"].includes(item.exposure) || !["desired_behavior", "recurrence", "mixed", "unknown"].includes(item.result) || !Array.isArray(item.evidenceRefs) || item.evidenceRefs.length > 20 || new Set(item.evidenceRefs).size !== item.evidenceRefs.length || !Array.isArray(item.exposureRefs) || item.exposureRefs.length > 20 || new Set(item.exposureRefs).size !== item.exposureRefs.length || item.scopeConfirmation !== null && typeof item.scopeConfirmation !== "string" || typeof item.reason !== "string" || !item.reason.trim() || item.reason.length > 2_000 || !Array.isArray(item.limitations) || item.limitations.length > 12 || item.limitations.some((/** @type {unknown} */ text) => typeof text !== "string" || !text.trim() || text.length > 2_000)) throw new Error("Invalid follow-up observation");
		const source = sources.get(item.sourceId).source;
		if (item.evidenceRefs.some((/** @type {string} */ ref) => !source.excerpts.some((/** @type {{ref:string}} */ excerpt) => excerpt.ref === ref)) || item.exposureRefs.some((/** @type {string} */ ref) => !source.excerpts.some((/** @type {{ref:string}} */ excerpt) => excerpt.ref === ref)) || item.result !== "unknown" && !item.evidenceRefs.length || (item.opportunity !== "yes" || item.exposure !== "verified") && item.result !== "unknown") throw new Error("Follow-up evidence or outcome is unsupported by stored source excerpts");
		const interventionRecord = JSON.parse(readFileSync(interventionPathFor(cwd, item.interventionId, agentDirectory), "utf8"));
		if (!(interventionRecord.status === "applied" || interventionRecord.status === "partial" && item.scopeConfirmation === interventionRecord.targetBehavior) || interventionRecord.status !== "partial" && item.scopeConfirmation !== null) throw new Error("Follow-up intervention status or partial scope is ineligible");
		if (item.exposure === "verified") {
			const interventionPath = interventionPathFor(cwd, item.interventionId, agentDirectory);
			const intervention = JSON.parse(readFileSync(interventionPath, "utf8"));
			const events = source.excerpts.map((/** @type {{text:string}} */ excerpt) => { try { return JSON.parse(excerpt.text); } catch { return null; } }).filter((/** @type {any} */ item) => item !== null);
			const proof = verifyHistoricalExposure({ intervention, source: source, events, proof: { sourceId: item.sourceId, sourceFingerprint: item.sourceFingerprint, evidenceRefs: item.exposureRefs }, behaviorRefs: item.evidenceRefs });
			if (!proof || proof.evidenceRefs.length !== item.exposureRefs.length) throw new Error("Stored follow-up exposure proof cannot be revalidated");
		} else if (item.exposureRefs.length) throw new Error("Unknown exposure cannot carry verified proof refs");
		if (report.followups.some((/** @type {any} */ other) => other !== item && other.interventionId === item.interventionId && other.sourceFingerprint === item.sourceFingerprint)) throw new Error("Repeated follow-up source fingerprint");
		if (!report.outcomes.some((/** @type {{interventionId:string}} */ link) => link.interventionId === item.interventionId)) throw new Error("Follow-up intervention reference is not linked to this report");
		assertJsonSafe(item, "Follow-up observation");
	}
	if (report.schemaVersion >= 2 && (!Array.isArray(report.reuseProvenance) || report.reuseProvenance.some((item) => !isRecord(item) || Object.keys(item).some((key) => !["sourceId", "runId", "originalSourceId"].includes(key)) || typeof item.sourceId !== "string" || !sources.has(item.sourceId) || !isUuid(item.runId) || typeof item.originalSourceId !== "string" || item.originalSourceId !== item.sourceId || !report.evaluations.some(/** @param {any} evaluation */ (evaluation) => evaluation.sourceId === item.sourceId)) || new Set(report.reuseProvenance.map((item) => item.sourceId)).size !== report.reuseProvenance.length)) throw new Error("Invalid reuse provenance");
	for (const item of report.scoringErrors) {
		if (!isRecord(item) || Object.keys(item).some((key) => !["sourceId", "code", "message"].includes(key)) || typeof item.sourceId !== "string" || !sources.has(item.sourceId) || typeof item.code !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(item.code) || typeof item.message !== "string" || !item.message || item.message.length > 500) throw new Error("Invalid scoring error metadata");
	}
	if (Object.keys(report.usage).some((key) => key !== "requests") || (report.usage.requests !== undefined && !Array.isArray(report.usage.requests))) throw new Error("Invalid run report usage metadata");
	for (const item of report.usage.requests ?? []) {
		const identity = /** @param {unknown} value */ (value) => isRecord(value) && Object.keys(value).every((key) => ["provider", "model", "responseModel"].includes(key)) && ["provider", "model", "responseModel"].every((key) => value[key] === null || typeof value[key] === "string");
		if (!isRecord(item) || Object.keys(item).some((key) => !["sourceId", "requestIndex", "requested", "reported", "usage"].includes(key)) || typeof item.sourceId !== "string" || !sources.has(item.sourceId) || !Number.isSafeInteger(item.requestIndex) || item.requestIndex < 0 || !identity(item.requested) || !identity(item.reported) || !isRecord(item.usage) || Object.keys(item.usage).some((key) => !["status", "value"].includes(key)) || !["available", "unavailable"].includes(item.usage.status)) throw new Error("Invalid run report usage entry");
		if (item.usage.status === "unavailable" && (item.usage.value !== undefined || Object.keys(item.usage).length !== 1)) throw new Error("Invalid unavailable usage metadata");
		if (item.usage.status === "available") {
			const value = item.usage.value;
			if (!isRecord(value) || Object.keys(value).some((key) => !["input", "output", "cacheRead", "cacheWrite", "cacheWrite1h", "reasoning", "totalTokens", "cost"].includes(key)) || !["input", "output", "cacheRead", "cacheWrite", "totalTokens"].every((key) => Number.isFinite(value[key]) && value[key] >= 0) || ["cacheWrite1h", "reasoning"].some((key) => value[key] !== undefined && (!Number.isFinite(value[key]) || value[key] < 0)) || !isRecord(value.cost) || Object.keys(value.cost).some((key) => !["input", "output", "cacheRead", "cacheWrite", "total", "totalFromProvider"].includes(key)) || !["input", "output", "cacheRead", "cacheWrite", "total"].every((key) => Number.isFinite(value.cost[key]) && value.cost[key] >= 0) || (value.cost.totalFromProvider !== undefined && typeof value.cost.totalFromProvider !== "boolean")) throw new Error("Invalid usage values");
		}
		assertJsonSafe(item, "Usage metadata");
	}
	if (report.warnings.some(/** @param {unknown} warning */ (warning) => typeof warning !== "string")) throw new Error("Run report warnings must be strings");
	assertJsonSafe(report, "Run report");
	const serialized = JSON.stringify(report);
	if (Buffer.byteLength(serialized, "utf8") > MAX_RUN_REPORT_BYTES) throw new Error("Run report exceeds 4 MiB");
	return /** @type {StoredRunReport} */ (report);
}

/** @param {string} directory */
function assertSafeDirectoryAncestors(directory) {
	for (let current = directory; ; current = dirname(current)) {
		const stat = lstatSync(current);
		if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`Unsafe report ancestor: ${current}`);
		if (current === dirname(current)) break;
	}
}

/** @param {string} path */
function assertSafeReportDestination(path) {
	assertSafeDirectoryAncestors(dirname(path));
	try {
		const stat = lstatSync(path);
		if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink > 1) throw new Error("Unsafe report destination (symlink, non-file, or hardlink)");
	} catch (error) {
		if (/** @type {NodeJS.ErrnoException} */ (error).code !== "ENOENT") throw error;
	}
}

/** @param {string} path @param {string} text @param {boolean} replaceExisting @param {(()=>void|Promise<void>)|undefined} afterTempWrite */
async function atomicWrite(path, text, replaceExisting, afterTempWrite) {
	assertSafeReportDestination(path);
	const tempPath = join(dirname(path), `.report.${randomUUID()}.tmp`);
	let fd;
	try {
		fd = openSync(tempPath, "wx", 0o600);
		writeFileSync(fd, text, "utf8");
		fsyncSync(fd);
		closeSync(fd); fd = undefined;
		if (process.platform !== "win32") chmodSync(tempPath, 0o600);
		if (afterTempWrite) await afterTempWrite();
		assertSafeReportDestination(path);
		// First publication is always exclusive, even if a report appeared during the write.
		if (replaceExisting) renameSync(tempPath, path);
		else {
			linkSync(tempPath, path);
			unlinkSync(tempPath);
		}
	} catch (error) {
		if (fd !== undefined) closeSync(fd);
		try { unlinkSync(tempPath); } catch { /* already removed or never created */ }
		throw error;
	}
}

/** Serialize same-process writes to the same unique run. @param {string} key @param {()=>void} operation */
function serializeWrite(key, operation) {
	const prior = writeQueues.get(key) ?? Promise.resolve();
	const current = prior.catch(() => {}).then(operation);
	writeQueues.set(key, current);
	return current.finally(() => { if (writeQueues.get(key) === current) writeQueues.delete(key); });
}

/** Existing cached judgments and their source snapshots are append-only. @param {StoredRunReport} previous @param {StoredRunReport} next */
function assertEvaluationAppendOnly(previous, next) {
	if (next.evaluations.length < previous.evaluations.length || previous.evaluations.some((evaluation, index) => !isDeepStrictEqual(evaluation, next.evaluations[index]))) throw new Error("Existing evaluations are immutable and cannot be removed or replaced");
	for (const evaluation of previous.evaluations) {
		const oldSource = previous.sources.find((source) => source.sourceId === evaluation.sourceId);
		const nextSource = next.sources.find((source) => source.sourceId === evaluation.sourceId);
		if (!oldSource || !nextSource || !isDeepStrictEqual(oldSource, nextSource)) throw new Error("A source referenced by a stored evaluation is immutable");
	}
}

/** Save atomically; the underscored hook is only for deterministic failure tests. @param {StoredRunReport} report @param {{cwd:string,agentDirectory?:string,_testHooks?:{afterTempWrite?:()=>void|Promise<void>}}} options */
export async function saveRunReport(report, { cwd, agentDirectory = getAgentDirectory(), _testHooks } ) {
	const snapshot = structuredClone(report);
	const valid = validateRunReport(snapshot, cwd, agentDirectory);
	const base = ensureStoreDirectories(agentDirectory, ["retro", valid.projectKey, "runs"]);
	const runDirectory = join(base.directory, valid.runId);
	try { mkdirSync(runDirectory, { mode: 0o700 }); }
	catch (error) { if (/** @type {NodeJS.ErrnoException} */ (error).code !== "EEXIST") throw error; }
	const runStat = lstatSync(runDirectory);
	if (runStat.isSymbolicLink() || !runStat.isDirectory()) throw new Error("Unsafe run directory");
	if (process.platform !== "win32") chmodSync(runDirectory, 0o700);
	const path = join(runDirectory, "report.json");
	const text = JSON.stringify(valid);
	return serializeWrite(path, async () => {
		const replaceExisting = existsSync(path);
		if (replaceExisting) {
			const existing = readRunReport(cwd, valid.runId, { agentDirectory });
			if (!existing.report) throw new Error(existing.warning ?? "Existing run report is invalid");
			assertEvaluationAppendOnly(existing.report, valid);
			if (valid.outcomes.length < existing.report.outcomes.length || existing.report.outcomes.some((item, index) => !isDeepStrictEqual(item, valid.outcomes[index]))) throw new Error("Existing intervention links are immutable and cannot be removed or replaced");
			if (valid.followups.length < existing.report.followups.length || existing.report.followups.some((item, index) => !isDeepStrictEqual(item, valid.followups[index]))) throw new Error("Existing follow-up observations are immutable and cannot be removed or replaced");
		}
		await atomicWrite(path, text, replaceExisting, _testHooks?.afterTempWrite);
		return path;
	});
}

/** Validate the old claim before removing only its unsupported exposure and outcome fields. @param {any} report @param {any} item */
function validateLegacyFollowupClaim(report, item) {
	const keys = ["schemaVersion", "interventionId", "sourceId", "sourceFingerprint", "opportunity", "exposure", "result", "evidenceRefs", "reason", "limitations", "exposureRefs", "scopeConfirmation"];
	if (!isRecord(item) || Object.keys(item).length !== keys.length || Object.keys(item).some((key) => !keys.includes(key)) || item.schemaVersion !== 1 || !isUuid(item.interventionId) || typeof item.sourceId !== "string" || typeof item.sourceFingerprint !== "string" || !["yes", "no", "unknown"].includes(item.opportunity) || item.exposure !== "verified" || !["desired_behavior", "recurrence", "mixed", "unknown"].includes(item.result) || !Array.isArray(item.evidenceRefs) || item.evidenceRefs.length > 20 || new Set(item.evidenceRefs).size !== item.evidenceRefs.length || item.evidenceRefs.some((ref) => typeof ref !== "string") || !Array.isArray(item.exposureRefs) || !item.exposureRefs.length || item.exposureRefs.length > 20 || new Set(item.exposureRefs).size !== item.exposureRefs.length || item.exposureRefs.some((ref) => typeof ref !== "string") || typeof item.reason !== "string" || !item.reason.trim() || item.reason.length > 2_000 || !Array.isArray(item.limitations) || item.limitations.length > 12 || item.limitations.some((text) => typeof text !== "string" || !text.trim() || text.length > 2_000) || item.scopeConfirmation !== null && typeof item.scopeConfirmation !== "string" || item.result !== "unknown" && (!item.evidenceRefs.length || item.opportunity !== "yes")) throw new Error("Invalid legacy follow-up observation schema or field types");
	const source = report.sources?.find((/** @type {any} */ candidate) => candidate.sourceId === item.sourceId);
	const citationRefs = new Set(source?.excerpts?.map((/** @type {any} */ excerpt) => excerpt.ref));
	if (!source || source.fingerprint !== item.sourceFingerprint || [...item.evidenceRefs, ...item.exposureRefs].some((ref) => !citationRefs.has(ref))) throw new Error("Invalid legacy follow-up citation references");
}

/** Old reports can contain exposure claims based only on rendered project_context. Keep the report readable, but remove their outcome and safety significance. @param {any} report */
function downgradeUnprovenFollowupExposure(report) {
	if (!Array.isArray(report.followups)) return report;
	for (const item of report.followups) {
		if (item?.exposure !== "verified") continue;
		validateLegacyFollowupClaim(report, item);
		item.exposure = "unknown";
		item.result = "unknown";
		item.exposureRefs = [];
		item.reason = "Legacy exposure claim is unverified because independent per-file provenance was not persisted.";
		const limitation = "Legacy rendered-text-only exposure claims are not independently verifiable.";
		if (!item.limitations.includes(limitation)) {
			if (item.limitations.length < 12) item.limitations.push(limitation);
			else item.limitations[11] = limitation;
		}
	}
	return report;
}

/** Read one report. Unsupported, corrupt, or oversized data is returned as a warning, not executable input. @param {string} cwd @param {string} runId @param {{agentDirectory?:string}} [options] @returns {ReadRunReportResult} */
export function readRunReport(cwd, runId, { agentDirectory = getAgentDirectory() } = {}) {
	const path = reportPathFor(cwd, runId, agentDirectory);
	try {
		assertSafeReportDestination(path);
		const stat = lstatSync(path);
		if (stat.size > MAX_RUN_REPORT_BYTES) return { report: undefined, warning: "Run report exceeds 4 MiB" };
		let parsed;
		try { parsed = JSON.parse(readFileSync(path, "utf8")); }
		catch { return { report: undefined, warning: "Run report is malformed JSON" }; }
		if (!isRecord(parsed) || parsed.runId !== runId) return { report: undefined, warning: "Run report ID does not match its directory" };
		try { return { report: validateRunReport(downgradeUnprovenFollowupExposure(parsed), cwd, agentDirectory), warning: undefined }; }
		catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			return { report: undefined, warning: message.startsWith("Unsupported") ? message : `Invalid run report: ${message}` };
		}
	} catch (error) {
		if (/** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT") return { report: undefined, warning: "Run report not found" };
		return { report: undefined, warning: `Could not read run report: ${error instanceof Error ? error.message : String(error)}` };
	}
}

/** List bounded run history and surface invalid records as warnings. @param {string} cwd @param {{agentDirectory?:string}} [options] @returns {ListedRunReports} */
export function listRunReports(cwd, { agentDirectory = getAgentDirectory() } = {}) {
	const runsDirectory = projectStorePath(cwd, agentDirectory);
	if (!existsSync(runsDirectory)) return { reports: [], warnings: [] };
	try {
		const stat = lstatSync(runsDirectory);
		if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error("Unsafe runs directory");
		const names = readdirSync(runsDirectory, { withFileTypes: true }).filter((entry) => entry.isDirectory() && isUuid(entry.name)).slice(0, MAX_LISTED_RUNS);
		const reports = [], warnings = [];
		for (const entry of names) {
			const result = readRunReport(cwd, entry.name, { agentDirectory });
			if (result.report) reports.push(result.report);
			else if (result.warning !== "Run report not found") warnings.push(`${entry.name}: ${result.warning}`);
		}
		return { reports, warnings };
	} catch (error) {
		return { reports: [], warnings: [`Could not list run reports: ${error instanceof Error ? error.message : String(error)}`] };
	}
}

/** @param {string} directory */
function listStoreEntries(directory) {
	try {
		assertSafeDirectoryAncestors(directory);
		return readdirSync(directory, { withFileTypes: true });
	} catch (error) {
		if (/** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT") return [];
		throw error;
	}
}

/** @param {string} directory */
function storedRunIds(directory) {
	return listStoreEntries(directory).filter((entry) => {
		if (!entry.isDirectory() || !isUuid(entry.name)) return false;
		try { lstatSync(join(directory, entry.name, "report.json")); return true; }
		catch (error) {
			if (/** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT") return false;
			throw error;
		}
	}).map((entry) => entry.name);
}

/** Count report files without loading their contents or applying the history listing cap. @param {string} cwd */
export function countStoredRunReports(cwd) {
	return storedRunIds(projectStorePath(cwd)).length;
}

/** @param {string} path */
function reportFileIdentity(path) {
	assertSafeReportDestination(path);
	const { dev, ino, size, mtimeMs, ctimeMs } = lstatSync(path);
	return { dev, ino, size, mtimeMs, ctimeMs };
}

/** Preview only. Unreadable records may protect other runs, so fail closed rather than guessing. @param {string} cwd @param {{agentDirectory?:string,now?:number}} [options] */
export function planRunReportPrune(cwd, { agentDirectory = getAgentDirectory(), now = Date.now() } = {}) {
	const directory = projectStorePath(cwd, agentDirectory);
	const runs = storedRunIds(directory).map((id) => {
		const path = join(directory, id, "report.json");
		const file = reportFileIdentity(path);
		const { report } = readRunReport(cwd, id, { agentDirectory });
		if (!report) throw new Error("Unreadable report; cannot determine which runs are safe to delete");
		const protectedRun = writeQueues.has(path) || report.status === "scoring" || /** @type {any[]} */ (report.decisions).some((item) => item.decision === "accepted") ||
			[report.guidance, report.proposals, report.outcomes, report.followups, ...(report.schemaVersion === 3 ? [report.previewDecisions, report.applyResults] : [])].some((items) => items.length) ||
			readdirSync(dirname(path)).some((name) => name !== "report.json");
		return { id, file, createdAt: Date.parse(report.createdAt), updatedAt: Date.parse(report.updatedAt), protectedRun, references: "reuseProvenance" in report ? report.reuseProvenance.map((item) => item.runId) : [] };
	}).sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
	const retained = new Set(runs.filter((run, index) => index < PRUNE_KEEP_RUNS || run.protectedRun || run.updatedAt >= now - PRUNE_MIN_AGE_MS || run.createdAt >= now - PRUNE_MIN_AGE_MS).map((run) => run.id));
	for (const entry of listStoreEntries(join(dirname(directory), "interventions"))) {
		const id = entry.name.slice(0, -5);
		if (!entry.name.endsWith(".json") || !isUuid(id)) continue;
		retained.add(readIntervention(cwd, id, { agentDirectory }).runId);
	}
	// Keep referenced runs even if their referrer is eligible: a partial prune must not break provenance.
	for (const run of runs) for (const reference of run.references) retained.add(reference);
	return { directory, total: runs.length, eligible: runs.filter((run) => !retained.has(run.id)).map(({ id, file }) => ({ id, file })) };
}

/** Recheck the approved preview, then delete only report files (never recursively). @param {string} cwd @param {ReturnType<typeof planRunReportPrune>} plan @param {{agentDirectory?:string,now?:number}} [options] */
export function pruneRunReports(cwd, plan, options) {
	const current = planRunReportPrune(cwd, options);
	if (!isDeepStrictEqual(current, plan)) return { changed: true, removed: 0, bytes: 0, failed: 0 };
	let removed = 0, bytes = 0, failed = 0;
	for (const { id, file } of current.eligible) {
		const dir = join(current.directory, id), path = join(dir, "report.json");
		try {
			if (writeQueues.has(path) || !isDeepStrictEqual(reportFileIdentity(path), file) || readdirSync(dir).some((name) => name !== "report.json")) { failed++; continue; }
			unlinkSync(path);
			removed++; bytes += file.size;
		} catch { failed++; continue; }
		try { rmdirSync(dir); } catch { /* Leave the directory if anything else appeared or removal fails. */ }
	}
	return { changed: false, removed, bytes, failed };
}

/** Cache key includes all contract inputs and is unavailable unless judge identity is known. @param {{sourceFingerprint:string,rubricHash:string,promptVersion:string,selectionVersion:string,judge:{provider:string|null,model:string|null}}} input */
export function evaluationCacheKey(input) {
	if (!input || typeof input.sourceFingerprint !== "string" || !input.sourceFingerprint || typeof input.rubricHash !== "string" || !input.rubricHash || typeof input.promptVersion !== "string" || !input.promptVersion || typeof input.selectionVersion !== "string" || !input.selectionVersion || !input.judge || typeof input.judge.provider !== "string" || !input.judge.provider || typeof input.judge.model !== "string" || !input.judge.model) return undefined;
	return sha256(JSON.stringify([input.sourceFingerprint, input.rubricHash, input.promptVersion, input.selectionVersion, input.judge.provider, input.judge.model]));
}

/** Find a prior validated evaluation by the exact contract cache key. Unknown judge identity disables reuse. @param {string} cwd @param {Parameters<typeof evaluationCacheKey>[0]} requested @param {{agentDirectory?:string}} [options] */
export function findReusableEvaluation(cwd, requested, { agentDirectory = getAgentDirectory() } = {}) {
	const key = evaluationCacheKey(requested);
	if (!key) return undefined;
	const listed = listRunReports(cwd, { agentDirectory });
	for (const report of listed.reports) for (const evaluation of report.evaluations) {
		const matchingRequest = ((/** @type {{requests?:any[]}} */ (report.usage)).requests ?? []).some((request) => request.sourceId === evaluation.sourceId && request.requested.provider === requested.judge.provider && request.requested.model === requested.judge.model && request.reported.provider === requested.judge.provider && (request.reported.responseModel ?? request.reported.model) === requested.judge.model && evaluation.judge.provider === requested.judge.provider && evaluation.judge.model === requested.judge.model);
		if (matchingRequest && evaluation.sourceFingerprint === requested.sourceFingerprint && evaluation.rubricHash === requested.rubricHash && evaluation.promptVersion === requested.promptVersion && evaluation.selectionVersion === requested.selectionVersion) return { evaluation, source: report.sources.find((source) => source.sourceId === evaluation.sourceId), runId: report.runId, sourceId: evaluation.sourceId };
	}
	return undefined;
}

/** Read and revalidate one immutable intervention record. @param {string} cwd @param {string} interventionId @param {{agentDirectory?:string}} [options] */
export function readIntervention(cwd, interventionId, { agentDirectory = getAgentDirectory() } = {}) {
	const path = interventionPathFor(cwd, interventionId, agentDirectory);
	assertSafeReportDestination(path);
	const stat = lstatSync(path);
	if (stat.size > MAX_INTERVENTION_BYTES) throw new Error("Intervention file exceeds 1 MiB");
	const raw = JSON.parse(readFileSync(path, "utf8"));
	const result = readRunReport(cwd, raw.runId, { agentDirectory });
	if (!result.report) throw new Error(result.warning ?? "Originating report unavailable");
	return validateIntervention(raw, result.report);
}

/** Persist a validated observation and only the bounded source excerpts it cites in the originating report. @param {string} cwd @param {string} interventionId @param {any} observation @param {{source:any,bundle:any,exposureEvents?:any[],persistedEvents:any[],judgeRequests?:any[],agentDirectory?:string}} options */
export async function saveFollowupObservation(cwd, interventionId, observation, { source, bundle, exposureEvents = [], persistedEvents, judgeRequests = [], agentDirectory = getAgentDirectory() }) {
	const intervention = readIntervention(cwd, interventionId, { agentDirectory });
	const result = readRunReport(cwd, intervention.runId, { agentDirectory });
	if (!result.report) throw new Error(result.warning ?? "Originating report unavailable");
	if (!source || !bundle || source.sourceId !== observation?.sourceId || source.fingerprint !== observation?.sourceFingerprint) throw new Error("Follow-up source identity mismatch");
	if (observation.interventionId !== interventionId || observation.schemaVersion !== 1 || !Array.isArray(observation.evidenceRefs) || observation.evidenceRefs.some((/** @type {string} */ ref) => !bundle.events.some((/** @type {any} */ event) => event.ref === ref))) throw new Error("Follow-up observation citations or identity are invalid");
	const report = structuredClone(result.report);
	if (report.followups.some((/** @type {any} */ item) => item.interventionId === interventionId && item.sourceFingerprint === observation.sourceFingerprint)) return readFollowupObservations(cwd, intervention.runId, { agentDirectory });
	let stored = report.sources.find((item) => item.sourceId === source.sourceId);
	const required = new Set([...bundle.events.map((/** @type {any} */ event) => event.ref), ...exposureEvents.map((/** @type {any} */ event) => event.ref)]);
	if (!Array.isArray(persistedEvents) || new Set(persistedEvents.map((/** @type {any} */ event) => event.ref)).size !== persistedEvents.length || persistedEvents.length !== required.size || persistedEvents.some((/** @type {any} */ event) => !required.has(event.ref))) throw new Error("Follow-up excerpts must preserve the evaluator's source-ordered evidence set");
	if (!Array.isArray(observation.exposureRefs) || observation.exposureRefs.some((/** @type {string} */ ref) => !exposureEvents.some((/** @type {any} */ event) => event.ref === ref))) throw new Error("Follow-up exposure proof events are missing");
	const persistedByRef = new Map(persistedEvents.map((/** @type {any} */ event) => [event.ref, event]));
	for (const event of [...bundle.events, ...exposureEvents]) {
		const expected = exposureEvents.find((/** @type {any} */ proof) => proof.ref === event.ref) ?? event;
		if (!isDeepStrictEqual(persistedByRef.get(event.ref), expected)) throw new Error("Follow-up excerpts must preserve bounded judge events and full exposure proof only");
	}
	const excerpts = persistedEvents.map((/** @type {any} */ event) => ({ ref: event.ref, text: JSON.stringify(event) }));
	if (excerpts.reduce((/** @type {number} */ total, excerpt) => total + excerpt.text.length, 0) > MAX_CITED_EXCERPTS_PER_SOURCE) throw new Error("Follow-up proof and bounded behavior excerpts exceed the storage budget");
	if (stored) {
		const prior = stored;
		if (prior.fingerprint !== source.fingerprint || excerpts.some((/** @type {any} */ excerpt) => !prior.excerpts.some((/** @type {any} */ item) => item.ref === excerpt.ref && item.text === excerpt.text))) throw new Error("Follow-up source conflicts with the report's frozen snapshot");
	} else {
		const excerptRefs = new Set(excerpts.map((item) => item.ref));
		stored = { ...source, selectionVersion: bundle.selectionVersion, availableRefs: bundle.availableRefs.filter((/** @type {any} */ item) => !excerptRefs.has(item.ref)), excerpts };
		report.sources.push(/** @type {StoredSource} */ (stored));
	}
	if (!stored) throw new Error("Follow-up source could not be stored");
	const savedSource = /** @type {StoredSource} */ (stored);
	const refSet = new Set(savedSource.excerpts.map((/** @type {any} */ item) => item.ref));
	if (observation.evidenceRefs.some((/** @type {string} */ ref) => !refSet.has(ref))) throw new Error("Follow-up citation is not stored in the originating report");
	report.followups.push(structuredClone(observation));
	const usage = /** @type {{requests:any[]}} */ (report.usage);
	usage.requests ??= [];
	for (const request of judgeRequests) usage.requests.push({ sourceId: source.sourceId, requestIndex: request.requestIndex, requested: { ...request.requested, responseModel: request.requested.responseModel ?? null }, reported: request.reported, usage: request.usage ? { status: "available", value: request.usage } : { status: "unavailable" } });
	await saveRunReport(report, { cwd, agentDirectory });
	return readFollowupObservations(cwd, intervention.runId, { agentDirectory });
}

/** Read only validated observations from a report. @param {string} cwd @param {string} runId @param {{agentDirectory?:string}} [options] */
export function readFollowupObservations(cwd, runId, { agentDirectory = getAgentDirectory() } = {}) {
	const result = readRunReport(cwd, runId, { agentDirectory });
	if (!result.report) throw new Error(result.warning ?? "Run report unavailable");
	return result.report.followups.map((item) => structuredClone(item));
}
