import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addCreateTarget, buildProposalPrompt, guidanceInventory, guidanceTargetChoices, inspectGuidance, isProposalKindCompatible, trustedGuidanceTarget, validateSkillFrontmatter, validateTextProposal, GUIDANCE_LIMITS } from "../extensions/retro-proposals.mjs";
import { createRunReport, readRunReport, saveRunReport } from "../extensions/retro-store.mjs";

const temp = realpathSync(mkdtempSync(join(tmpdir(), "retro-guidance-")));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
try {
 const repo = join(temp, "repo"), agent = join(temp, "agent"), packageRoot = join(temp, "package"), foreign = join(temp, "foreign"), reportAgent = join(temp, "private-agent");
 for (const path of [join(repo, ".pi", "skills", "alpha"), join(agent, "skills", "beta"), join(packageRoot, "skills", "shared"), foreign]) mkdirSync(path, { recursive: true });
 writeFileSync(join(repo, "AGENTS.md"), "Current repo rule");
 writeFileSync(join(repo, ".pi", "skills", "alpha", "SKILL.md"), "alpha instructions");
 writeFileSync(join(agent, "skills", "beta", "SKILL.md"), "global instructions");
 const sharedFile = join(packageRoot, "skills", "shared", "SKILL.md");
 writeFileSync(sharedFile, "packaged shared guidance");
 symlinkSync(join(repo, ".pi", "skills", "alpha"), join(packageRoot, "skills", "shared-link"), "dir");
 writeFileSync(join(repo, "package.json"), JSON.stringify({ scripts: { check: "node test" }, secret: "must-not-be-inspected" }));
 writeFileSync(join(foreign, "AGENTS.md"), "foreign");
 const metadata = (path, scope, origin, baseDir, source = "fixture") => ({ path, scope, origin, baseDir, source });
 const options = { contextFiles: [{ path: join(foreign, "AGENTS.md"), content: "untrusted" }], skills: [
  { name: "beta", description: "global skill", filePath: join(agent, "skills", "beta", "SKILL.md"), sourceInfo: metadata(join(agent, "skills", "beta", "SKILL.md"), "user", "top-level", join(agent, "skills", "beta")) },
  { name: "duplicate skill", description: "project package", filePath: sharedFile, sourceInfo: metadata(sharedFile, "project", "package", join(packageRoot, "skills", "shared"), "package:one") },
  { name: "duplicate skill", description: "user package", filePath: sharedFile, sourceInfo: metadata(sharedFile, "user", "package", join(packageRoot, "skills", "shared"), "package:two") },
  { name: "symlinked resource", description: "read only", filePath: join(packageRoot, "skills", "shared-link", "SKILL.md"), sourceInfo: metadata(join(packageRoot, "skills", "shared-link", "SKILL.md"), "project", "package", join(packageRoot, "skills", "shared-link"), "package:link") },
  { name: "escape", description: "foreign", filePath: join(foreign, "AGENTS.md"), sourceInfo: metadata(join(foreign, "AGENTS.md"), "project", "package", packageRoot) },
  { name: "malformed", description: "bad", filePath: join(foreign, "AGENTS.md"), sourceInfo: { scope: "project", origin: "bogus", source: "", baseDir: "/tmp" } },
  { name: "path mismatch", description: "bad source identity", filePath: sharedFile, sourceInfo: { ...metadata(sharedFile, "project", "top-level", join(packageRoot, "skills", "shared")), path: join(foreign, "AGENTS.md") } },
 ] };
 const inventory = guidanceInventory({ cwd: repo, agentDirectory: agent, systemPromptOptions: options });
 assert.ok(inventory.entries.length <= GUIDANCE_LIMITS.inventory);
 assert.ok(inventory.warnings.some((warning) => warning.includes("Malformed")));
 assert.ok(inventory.warnings.some((warning) => warning.includes("containment")));
 assert.ok(!inventory.entries.some((entry) => entry.path.includes("foreign")), "foreign paths stay out");
 const aliases = inventory.entries.filter((entry) => entry.path === sharedFile);
 assert.deepEqual(aliases.map((entry) => entry.scope).sort(), ["global", "repo"], "cross-scope aliases retain distinct scope identities");
 assert.notEqual(aliases[0].origin, aliases[1].origin, "origin identity is preserved");
 const symlinked = inventory.entries.find((entry) => entry.origin === "package:package:link");
 assert.ok(symlinked && !symlinked.writable, "Pi-provenanced symlink roots remain inspectable but read-only");
 const selected = trustedGuidanceTarget(inventory, sharedFile, "repo", "package:package:one");
 assert.equal(selected.writable, false, "packaged resources are inspect-only");
 const sameNames = guidanceTargetChoices([aliases[0], aliases[1]]);
 assert.equal(sameNames.size, 2, "same-name cross-scope resources have distinct picker identities");
 assert.equal(sameNames.get([...sameNames.keys()][1]), aliases[1], "picker resolves the exact selected object, not its display name");
 assert.throws(() => trustedGuidanceTarget(inventory, sharedFile, "repo", "package:package:two"), /not an inventoried/);

 const createPath = join(repo, ".pi", "skills", "new-skill", "SKILL.md");
 mkdirSync(join(repo, ".pi", "skills", "new-skill"), { recursive: true });
 const emptyFile = join(repo, "empty.md"); writeFileSync(emptyFile, "");
 const unreadableFile = join(repo, "AGENTS-dir"); mkdirSync(unreadableFile);
 const emptyGuidance = { entries: [{ path: emptyFile, kind: "rule", scope: "repo", origin: "fixture", trustedRoot: repo, missing: false, writable: true }], warnings: [] };
 const empty = inspectGuidance(emptyGuidance, [emptyFile], { now: new Date("2025-01-01T00:00:00.000Z") }).snapshots[0];
 assert.equal(empty.sourceBytes, 0);
 assert.equal(empty.hash, hash(Buffer.alloc(0)));
 const unreadableInventory = { entries: [{ path: unreadableFile, kind: "rule", scope: "repo", origin: "fixture", trustedRoot: repo, missing: false, writable: true }], warnings: [] };
 assert.equal(inspectGuidance(unreadableInventory, [unreadableFile]).snapshots[0].unreadable, true);
 const malformedPackage = join(repo, "malformed-package.json"), oversized = join(repo, "oversized.md");
 writeFileSync(malformedPackage, "{broken"); writeFileSync(oversized, "z".repeat(GUIDANCE_LIMITS.fileBytes + 1));
 const unavailable = inspectGuidance({ entries: [malformedPackage, oversized].map((path, index) => ({ path, kind: index ? "rule" : "package-scripts", scope: "repo", origin: "fixture", trustedRoot: repo, missing: false, writable: true })), warnings: [] }, [malformedPackage, oversized]);
 assert.equal(unavailable.snapshots[0].unreadable, true);
 assert.equal(unavailable.snapshots[0].hash, hash(Buffer.from("{broken")), "malformed but readable input is hashed from source bytes");
 assert.equal(unavailable.snapshots[1].oversized, true);
 assert.equal(unavailable.snapshots[1].sourceBytes, GUIDANCE_LIMITS.fileBytes + 1);
 const outsideRoot = join(temp, "outside-skills"); mkdirSync(outsideRoot);
 symlinkSync(outsideRoot, join(repo, ".pi", "skills", "escape"), "dir");
 assert.throws(() => addCreateTarget(inventory, join(repo, ".pi", "skills", "escape", "new", "SKILL.md"), "skill", "repo"), /safe path/);
 const missingEntry = addCreateTarget(inventory, createPath, "skill", "repo");
 missingEntry.selectedTarget = true;
 const missing = inspectGuidance(inventory, [missingEntry], { candidateId: "candidate" }).snapshots[0];
 assert.equal(missing.target, true);
 assert.equal(missing.candidateId, "candidate");
 assert.equal(missing.missing, true);
 assert.equal(missingEntry.origin, "candidate-create");
 assert.ok(!missing.hash && missing.sourceBytes === null);

 const exact = join(repo, "exact.md"), afterExact = join(repo, "after-exact.md");
 writeFileSync(exact, "x".repeat(GUIDANCE_LIMITS.contentBytes));
 writeFileSync(afterExact, "later");
 const cappedInventory = { entries: [exact, afterExact].map((path) => ({ path, kind: "rule", scope: "repo", origin: "fixture", trustedRoot: repo, missing: false, writable: true })), warnings: [] };
 const capped = inspectGuidance(cappedInventory, [exact, afterExact]);
 assert.equal(Buffer.byteLength(capped.snapshots[0].content), GUIDANCE_LIMITS.contentBytes);
 assert.equal(capped.snapshots[0].truncated, false);
 assert.equal(capped.snapshots[1].omitted, true, "the next file is disclosed as omitted at an exactly exhausted byte budget");
 assert.ok(capped.warnings.some((warning) => warning.includes("omitted at the 32768-byte")));
 const utf8 = join(repo, "utf8.md"); writeFileSync(utf8, "aéz");
 const utf8Inventory = { entries: [{ path: utf8, kind: "rule", scope: "repo", origin: "fixture", trustedRoot: repo, missing: false, writable: true }], warnings: [] };
 const clipped = inspectGuidance(utf8Inventory, [utf8], { maxBytes: 2 }).snapshots[0];
 assert.equal(clipped.content, "a");
 assert.equal(clipped.hash, hash(Buffer.from("aéz")));
 assert.equal(clipped.truncated, true);

 const manyRoot = join(temp, "many"); mkdirSync(join(manyRoot, ".pi", "skills"), { recursive: true });
 writeFileSync(join(manyRoot, "package.json"), JSON.stringify({ scripts: { test: "private target" } }));
 for (let i = 0; i < 110; i++) mkdirSync(join(manyRoot, ".pi", "skills", `s${i}`), { recursive: true });
 const many = guidanceInventory({ cwd: manyRoot, agentDirectory: join(temp, "many-agent") });
 assert.equal(many.entries.length, GUIDANCE_LIMITS.inventory);
 assert.ok(many.warnings.some((warning) => warning.includes("capped at 100")));
 const uncapped = guidanceInventory({ cwd: repo, agentDirectory: agent });
 const discoveredPackage = uncapped.entries.find((entry) => entry.path === join(repo, "package.json"));
 assert.ok(discoveredPackage && discoveredPackage.kind === "package-scripts" && discoveredPackage.writable, "uncapped package.json discovery has the expected kind and writeability");
 const capTarget = addCreateTarget(many, join(manyRoot, "package.json"), "rule", "repo");
 capTarget.selectedTarget = true;
 assert.equal(many.entries.length, GUIDANCE_LIMITS.inventory, "the selected absent target does not expand the bounded discovery inventory");
 assert.equal(capTarget.origin, "known-location", "an existing code-derived target is resolved despite the discovery cap");
 assert.equal(capTarget.kind, "package-scripts", "fallback applies discovery's package.json classification");
 assert.equal(capTarget.writable, true, "regular code-derived files retain discovery writeability metadata");
 const capSnapshot = inspectGuidance(many, [capTarget]).snapshots[0];
 assert.equal(capSnapshot.missing, false);
 assert.ok(capSnapshot.content.includes("private target"));
 const capReport = createRunReport(manyRoot, { agentDirectory: reportAgent }); capReport.guidance.push({ ...capSnapshot, target: false, candidateId: null, scopeApproved: false });
 await saveRunReport(capReport, { cwd: manyRoot, agentDirectory: reportAgent });
 const capReloaded = readRunReport(manyRoot, capReport.runId, { agentDirectory: reportAgent }).report.guidance[0];
 assert.equal(capReloaded.path, capSnapshot.path, "inventory-cap target persists in private report storage");
 assert.equal(capReloaded.kind, discoveredPackage.kind, "cap fallback matches ordinary discovery kind");
 assert.equal(capReloaded.writable, discoveredPackage.writable, "cap fallback matches ordinary discovery writeability");
 assert.equal(capReloaded.writable, true, "inventory-cap writeability survives private report reload");

 const symlinkRepo = join(temp, "symlink-repo"), ruleTarget = join(symlinkRepo, "rules", "real-rule.md");
 mkdirSync(join(symlinkRepo, "rules"), { recursive: true }); writeFileSync(ruleTarget, "Symlinked current rule."); symlinkSync(ruleTarget, join(symlinkRepo, "AGENTS.md"));
 const symlinkInventory = guidanceInventory({ cwd: symlinkRepo, agentDirectory: agent });
 const symlinkRule = symlinkInventory.entries.find((entry) => entry.kind === "rule" && entry.scope === "repo");
 assert.equal(symlinkRule.path, join(symlinkRepo, "AGENTS.md"), "original symlink path is retained for identity and symlink checks");
 assert.equal(symlinkRule.readPath, ruleTarget);
 assert.equal(symlinkRule.writable, false);
 const symlinkTarget = addCreateTarget(symlinkInventory, symlinkRule.path, "rule", "repo");
 assert.equal(symlinkTarget.origin, "known-location", "an existing symlinked rule is an inspection target, not a create target");
 const symlinkSnapshot = inspectGuidance(symlinkInventory, [symlinkRule]).snapshots[0];
 assert.equal(symlinkSnapshot.path, ruleTarget, "persisted inspection path is canonical");
 assert.equal(symlinkSnapshot.originalPath, symlinkRule.path, "original alias is retained for symlink checks");
 assert.equal(symlinkSnapshot.content, "Symlinked current rule.");
 const symlinkReport = createRunReport(symlinkRepo, { agentDirectory: reportAgent }); symlinkReport.guidance.push({ ...symlinkSnapshot, target: false, candidateId: null, scopeApproved: false });
 await saveRunReport(symlinkReport, { cwd: symlinkRepo, agentDirectory: reportAgent });
 const storedSymlink = readRunReport(symlinkRepo, symlinkReport.runId, { agentDirectory: reportAgent }).report.guidance[0];
 assert.equal(storedSymlink.writable, false, "symlinked rule persists as inspect-only");
 assert.equal(storedSymlink.path, ruleTarget);
 assert.equal(storedSymlink.originalPath, symlinkRule.path);
 const dangling = join(symlinkRepo, "dangling.md"); symlinkSync(join(symlinkRepo, "not-created.md"), dangling);
 const danglingTarget = addCreateTarget(symlinkInventory, dangling, "rule", "repo");
 assert.equal(danglingTarget.writable, false, "dangling symlinks are never marked writable");
 assert.equal(inspectGuidance(symlinkInventory, [danglingTarget]).snapshots[0].missing, true);

 const oneRemainingInventory = { entries: ["a".repeat(11), "password=secret"].map((content, index) => {
  const path = join(repo, `redaction-${index}.md`); writeFileSync(path, content);
  return { path, kind: "rule", scope: "repo", origin: `fixture-${index}`, trustedRoot: repo, missing: false, writable: true };
 }), warnings: [] };
 const oneRemaining = inspectGuidance(oneRemainingInventory, oneRemainingInventory.entries.map((entry) => ({ path: entry.path, scope: entry.scope, origin: entry.origin })), { maxBytes: 12 });
 assert.equal(oneRemaining.snapshots[1].redacted, true);
 assert.equal(oneRemaining.snapshots[1].content, "", "redaction is represented by metadata when only one byte remains, without exceeding the budget");
 assert.equal(oneRemaining.snapshots.reduce((sum, snapshot) => sum + Buffer.byteLength(snapshot.content), 0), 11);
 const redactionReport = createRunReport(repo, { agentDirectory: reportAgent }); redactionReport.guidance.push(...oneRemaining.snapshots.map((snapshot) => ({ ...snapshot, target: false, candidateId: null, scopeApproved: false })));
 await saveRunReport(redactionReport, { cwd: repo, agentDirectory: reportAgent });
 assert.equal(readRunReport(repo, redactionReport.runId, { agentDirectory: reportAgent }).report.guidance[1].content, "", "redacted secondary snapshot persists privately");

 const draftSnapshot = { ...missing, kind: "rule", scope: "repo", path: join(repo, "AGENTS.md"), hash: hash(Buffer.from("# Existing unrelated section\\nKeep me.")), missing: false, sourceBytes: Buffer.byteLength("# Existing unrelated section\\nKeep me."), content: "# Existing unrelated section\\nKeep me.", candidateId: "candidate", writable: true };
 const draftCandidate = { id: "candidate", implementation: "rule", evidenceRefs: ["ev_valid"], evidence: "Observed", why: "Impact", change: "Improve", targetBehavior: "Desired" };
 const proposalJson = JSON.stringify({ schemaVersion: 1, afterContent: "# Existing unrelated section\\nKeep me.\\n\\n## Focused rule\\nAct on the trigger.", rationale: "Evidence supports this focused addition.", evidenceRefs: ["ev_valid"], targetBehavior: "Act on the trigger.", warnings: [] });
 const proposal = validateTextProposal(proposalJson, draftCandidate, draftSnapshot, new Set(["ev_valid"]));
 assert.equal(proposal.beforeHash, draftSnapshot.hash);
 assert.equal(proposal.targetPath, draftSnapshot.path);
 assert.throws(() => validateTextProposal(proposalJson.replace('"afterContent":', '"targetPath":"/foreign","afterContent":'), draftCandidate, draftSnapshot, new Set(["ev_valid"])), /fields/);
 assert.throws(() => validateTextProposal(proposalJson.replace("ev_valid", "ev_invented"), draftCandidate, draftSnapshot, new Set(["ev_valid"])), /citations/);
 assert.throws(() => validateTextProposal(JSON.stringify({schemaVersion:1,afterContent:"x".repeat(65*1024),rationale:"r",evidenceRefs:["ev_valid"],targetBehavior:"b",warnings:[]}), draftCandidate, draftSnapshot, new Set(["ev_valid"])), /limits/);
 assert.throws(() => buildProposalPrompt(draftCandidate, { ...draftSnapshot, truncated:true }, ""), /complete writable baseline/);
 const skillSnapshot = { ...draftSnapshot, kind:"skill" };
 const skillCandidate = { ...draftCandidate, implementation:"skill" };
 assert.throws(() => validateTextProposal(JSON.stringify({schemaVersion:1,afterContent:"No metadata",rationale:"r",evidenceRefs:["ev_valid"],targetBehavior:"b",warnings:[]}), skillCandidate, skillSnapshot, new Set(["ev_valid"])), /frontmatter/);
 const skillPath = join(repo, ".pi", "skills", "candidate", "SKILL.md");
 const validMultiline = `---
name: candidate
description: |
  Explain the workflow in detail.
  Describe when to use it.
---

Skill body.`;
 assert.equal(validateSkillFrontmatter(validMultiline, skillPath), true, "Pi YAML parsing accepts valid multiline descriptions");
 const invalidFrontmatter = [
  `---
name: candidate
description: [broken
---
body`,
  `---
name: candidate
---
body`,
  `---
name: candidate
description: '   '
---
body`,
  `---
name: candidate
description: 42
---
body`,
  `---
name: other
description: valid
---
body`,
 ];
 for (const invalid of invalidFrontmatter) assert.equal(validateSkillFrontmatter(invalid, skillPath), false, `invalid skill metadata rejected: ${invalid}`);
 const flexibleCandidate = { implementation:"rule-or-skill", recommended:"rule" };
 assert.equal(isProposalKindCompatible(flexibleCandidate, "rule"), true);
 assert.equal(isProposalKindCompatible(flexibleCandidate, "skill"), true, "explicitly selected non-recommended skill remains valid");
 const before = readdirSync(repo, { recursive: true }).sort();
 assert.throws(() => inspectGuidance(inventory, [selected.path]), /ambiguous/);
 const inspected = inspectGuidance(inventory, [join(repo, "AGENTS.md"), { path: selected.path, scope: selected.scope, origin: selected.origin }, join(repo, "package.json")]);
 assert.equal(inspected.snapshots.length, 3);
 assert.equal(inspected.snapshots[0].scope, "repo");
 assert.equal(inspected.snapshots[1].origin, selected.origin);
 assert.equal(inspected.snapshots[2].content.includes("must-not-be-inspected"), false, "package inspection retains scripts only");
 assert.equal(inspected.snapshots[2].hash, hash(readFileSync(join(repo, "package.json"))), "package snapshot hashes the original source bytes, not its scripts projection");
 assert.equal(inspected.snapshots[2].sourceBytes, readFileSync(join(repo, "package.json")).byteLength);
 assert.deepEqual(readdirSync(repo, { recursive: true }).sort(), before, "inspection writes no repo artifacts");
 console.log("retro proposal inventory: provenance, scope aliases, malformed/foreign paths, caps, byte hashes, missing/unreadable targets, and read-only inspection passed");
} finally { rmSync(temp, { recursive: true, force: true }); }
