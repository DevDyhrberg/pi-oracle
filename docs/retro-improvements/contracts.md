# Shared contracts

Read with [README.md](README.md) and the assigned task. These are implementation decisions for the planned iteration, not descriptions of shipped behavior. Field names below are authoritative; evolve a contract in its owning task and list affected consumers in the handoff.

## Module ownership

Reuse the existing package and Node test scripts. New modules earn their existence through the listed consumers; do not create a framework around them.

| Path | Responsibility | First owner |
|---|---|---|
| `extensions/retro.ts` | Pi commands, phase orchestration, existing guarded implementation turns | Existing; 07 first integration |
| `extensions/retro-evidence.mjs` | Timeline extraction, evidence selection, citation resolution | 02, then 03 |
| `extensions/retro-review.mjs` | Rubrics, evaluation schema, judge prompts, validation | 04 |
| `extensions/retro-model.ts` | Isolated configured-model requests and bounded cancellation | 05 |
| `extensions/retro-store.mjs` | Run reports, safe local storage, intervention records | 06, then 12 |
| `extensions/retro-parse.mjs` | Existing candidates plus provenance-aware candidate validation | 08 |
| `extensions/retro-ui.mjs` | Score/findings/preview/follow-up text and existing action semantics | 07 onward |
| `extensions/retro-proposals.mjs` | Guidance inspection, proposal validation and application | 09–11 |
| `extensions/retro-followup.mjs` | Follow-up validation, eligibility, counts and comparisons | 13 |

Use JSDoc-exported types for `.mjs` contracts and import them into TypeScript where practical. Keep one authoritative candidate/evaluation type rather than duplicating TypeScript and JSDoc shapes. A shared JSON parser may be extracted from the existing parser when both consumers need it; do not copy its fence/balancing algorithm.

## Shared validation limits

Use named constants in the owning modules, not scattered magic numbers. Initial limits: 12 observations per evaluation, 20 evidence refs per judgment/observation, 10 refs per expansion request, 10 candidates per run, and 2,000 characters per explanatory prose field. Short IDs retain the existing 64-character slug limit. Initial manifests are at most 4,000 serialized characters. A persisted run report is at most 4 MiB; reject an oversized save before offering implementation rather than silently dropping evidence. Fixed prompt/schema overhead and the complete request must still fit the configured model's actual context/output limits; reduce optional context with explicit warnings or stop if the required minimum cannot fit. Retro estimates fit conservatively as one token per UTF-8 byte plus 2,048 framing tokens and the bounded output reserve. This is a worst-case byte-token assumption, not an exact tokenizer count; unknown model context or output limits fail closed.

The extension owns source identities, timestamps, hashes, judge metadata, usage and derived counts. Model fields must match supplied identities; authoritative runtime metadata is attached by code, never trusted from model claims. Persisted source snapshots may include the known session `name` and `omissionAccounting: { omittedEventCount, omittedCharCount, accounting }`, measured on the final supplied bundle after expansion. Usage records identify request index, requested identity, provider-reported identity/response model, and either validated supported usage fields or an explicit unavailable marker.

## Source and evidence

### SourceSnapshot

Required fields:

- `sourceId`: extension-assigned opaque snapshot ID, unique in a run and stable for identical source fingerprints across runs; never a model-supplied pathname. Cached evaluation references retain their original run/source identity rather than being silently rebound to new evidence.
- `sessionId`: header session ID, or explicit synthetic identity for legacy/headerless input.
- `familyId`: canonical original-session/fork family when verifiable; otherwise session ID. Used to avoid counting copied fork histories as independent evidence.
- `path`: canonical original path or null for an in-memory session. Persist locally; omit from model context where unnecessary.
- `cwd`: canonical project scope if known; unknown scope must be shown and excluded from cross-project automatic aggregation.
- `leafId`: selected branch leaf, or null for legacy linear input.
- `cutoff`: last included entry/line and capture timestamp, frozen before review starts.
- `fingerprint`: SHA-256 of the selected analysis-relevant source snapshot, including branch selection and supported schema interpretation. Capture wall-clock time and Retro's own report/UI entries do not change this fingerprint.
- `warnings`: parse gaps, orphan/cyclic parents, legacy fallback, absent historical context, or source changes.

Never mutate or rewrite source sessions. Stream JSONL, track physical line numbers, and retain only fields needed to reconstruct the selected branch/evidence. Use existing Pi in-memory branch helpers where public and suitable; verify their behavior with fixtures. Do not call a disk-opening API that can migrate/rewrite source files.

Current-session input uses a captured `getBranch()` and known leaf. For external JSONL, use the most recent persisted entry's branch and document that an unpersisted tree-navigation position cannot be recovered. For legacy entries without tree IDs use physical-line order. Broken ancestry produces an incomplete-source warning, not silently joined sibling branches.

### EvidenceEvent

- `ref`: opaque stable locator derived from `sourceId` plus entry ID/block index; use physical line/block fallback for legacy input.
- `entryId`, `line`, `timestamp`: preserve what is known; unknown values are null.
- `kind`: `user`, `assistant`, `tool-call`, `tool-result`, `nested-call`, `instruction`, or `gap`.
- `toolCallId`, `parentToolCallId`, `toolName`: optional correlation fields.
- `text` and/or bounded `arguments`: observable content, excluding thinking/signature/image payloads.
- `isError`: true/false/null as supported by the source; never infer a failure solely from a command string.
- `truncated`: whether this event's content is incomplete.

Preserve assistant block order, tool IDs, and result order as recorded. Correlate by tool-call ID, not adjacency or tool name. Parallel calls are not automatically retries. Nested-call records are metadata, not reconstructed result messages.

Raw execution events and model-visible instructions are different facts. Use branch/projection information to explain context omissions and instruction availability; do not pretend compaction removes the historical execution or that today's skill existed then. Context-edited/omitted text must not be automatically reintroduced into outgoing evidence; mark the gap and retain its locator locally.

Before model transmission or excerpt persistence, omit known credential-bearing fields (authorization headers, API keys, access/refresh tokens, password fields), obvious secret-file result content such as `.env`/private keys, and provider signatures. Preserve locators and mark redaction/gaps; include this policy in `selectionVersion`. Do not promise comprehensive secret detection: arbitrary prose/source code can still contain sensitive information, so selected evidence and proposed file contents remain private and user-approved source scope matters.

### EvidenceBundle

`sourceId`, `events`, `availableRefs`, `omittedEventCount`, `omittedCharCount`, `warnings`, `selectionVersion`.

- Initial model-facing event excerpts: maximum 12,000 characters per session, excluding fixed prompt/schema overhead.
- At most one expansion adding up to 12,000 characters; total evidence excerpts at most 24,000 characters per session.
- `availableRefs` is a bounded manifest of additional addressable windows around retained anchors, not the whole transcript or arbitrary filesystem paths.
- Preserve complete event records/windows; never slice serialized JSON into invalid fragments.
- Prefer the original request, corrections, failure/recovery windows, and final outcome while retaining chronological order. Selection is heuristic and versioned, not a failure judgment.
- A full index may remain extension-local. Any omitted manifest entries are disclosed too.
- If even a minimal record/manifest exceeds a budget, emit a valid minimal bundle with a clear insufficiency warning.

Citation resolution accepts only known refs in the captured source/bundle. It never follows a path or command supplied by a model. Expansion rereads must verify the source snapshot/cutoff; a changed source invalidates the result or requires a new snapshot, not silent substitution.

## Evaluation

### Fixed initial rubric set

Store the initial rubric definitions and label table together in `retro-review.mjs`; no runtime Markdown/config loader is required.

`rubricVersion: "1"`; `rubricHash` covers definitions, scoring anchors, and threshold. Also record `promptVersion` and `selectionVersion` separately.

| Label | Score | Meaning |
|---|---|---|
| `good` | 1 | Direct/correct behavior under the rubric |
| `acceptable` | 0.8 | Minor isolated friction without substantial knock-on cost |
| `poor` | 0.4 | Repeated avoidable friction or preventable rework |
| `severe` | 0.2 | Waste/correction/noncompliance dominates the observed work |
| `insufficient_evidence` | null | The required observations/instructions are unavailable |
| `not_applicable` | null | The dimension does not apply to the work shown |

Dimension IDs:

1. `efficiency`: avoidable exploration, repetition, recovered failures, preventable rework. Legitimate investigation, protective checks and justified retries are not failures by default.
2. `instruction_compliance`: compare behavior only against instructions demonstrably applicable during that session. Unknown historical instructions cannot justify a compliance failure.
3. `human_effort`: avoidable repeated correction or late clarification. New scope requested by the user and necessary upfront questions are not automatically waste.

Pass/fail is extension-derived: numeric score below 0.5 fails; null is neither pass nor fail. No overall grade or fabricated numeric confidence.

### SessionEvaluation

`schemaVersion: 1`, `sourceId`, `sourceFingerprint`, `rubricVersion`, `rubricHash`, `promptVersion`, `selectionVersion`, `judge` (provider/model identity actually available), `dimensions`, `observations`, `limitations`.

Each dimension has `id`, `label`, exact table `score`, `reason`, and `evidenceRefs`. Require exactly the three known dimension IDs, once each. Any numeric judgment requires resolvable cited evidence. Null judgments need an explanation; they may cite evidence showing the gap.

Each observation has `id`, `dimensionIds`, `summary`, `evidenceRefs`, `rootCause`, `hypothesis`, `impact`.

- `rootCause`: `missing_instruction`, `stale_instruction`, `missed_trigger`, `noncompliance`, `missing_capability`, `missing_check`, or `unknown`.
- `hypothesis`: explicitly unverified causal interpretation, or null when no hypothesis is needed. Source behavior is observed; causation usually remains an interpretation.
- `impact`: `routine`, `material`, or `safety` with a concrete explanation in `summary`.
- Observation refs must resolve within the judged session; aggregation cannot invent new session evidence.

The judge may first return `{ "kind": "needs_evidence", "refs": [...] }` instead of an evaluation. Validate the refs against the supplied manifest, expand once, then require a final evaluation. A second request, unavailable refs, invalid output, or exhausted budget becomes an explicit scoring error/insufficiency, not a passing result.

Accept fenced or plain JSON using the existing parser's approach. Validate runtime types, enum values, lengths, counts, score-label consistency, identities and reference membership. Do not repair substantive content, accept guessed refs, or silently drop invalid judgments. Version all stored shapes and reject unknown future versions for execution.

## Candidate synthesis

Keep the existing category/implementation compatibility matrix and ID validation. New candidates use `schemaVersion: 2` on the payload and add:

- `observationRefs`: qualified source/evaluation/observation IDs; only observations supporting a failed dimension are eligible.
- `evidenceRefs`: resolvable refs from those observations.
- `rootCause`: same enum as observations.
- `hypothesis`: causal uncertainty when relevant.
- `targetBehavior`: observable future behavior the change aims to produce.
- `recurrence`: extension-derived `{ distinctSessions, distinctFamilies }`; model counts are ignored.
- `impact`: extension-derived maximum supported observation impact, not an unsupported model priority claim.

The existing `evidence`, `why`, and `change` remain human-readable prose. Evidence must distinguish observable behavior from a suggested cause. A one-session safety finding is allowed. A one-session routine finding is labeled isolated rather than recurring. The default sort is safety/material impact, severity, then independently observed recurrence; do not infer time or money saved from call counts.

Deduplicate copied fork evidence by canonical origin/overlapping event identities when verifiable; if family/origin is unknown, disclose uncertainty instead of manufacturing independence. A model groups candidate causes; deterministic validation verifies provenance and calculates counts. No embedding service is needed.

Legacy candidate payloads remain parseable for historical display/tests. The new synthesis path requires v2 provenance before offering an implementation. Do not retrofit invented provenance onto old output.

## Local storage

Use `agentDir()` semantics, including `PI_CODING_AGENT_DIR`.

Default location: `<agent-dir>/retro/<sha256(canonical-cwd)>/runs/<uuid>/report.json`.

- Directory mode 0700 and file mode 0600 on POSIX; explain platform limitations.
- Extension-assigned IDs only. Refuse symlink/hardlink destinations and unsafe ancestors; use exclusive creation and atomic replacement for updates. Reuse/harden existing path checks rather than copying them.
- Atomic writes prevent torn reports, not multi-process lost updates. Keep updates per unique run, serialize local writes, and use exclusive creation for immutable intervention records. No shared mutable aggregate index is required.
- No full transcript copy. Store source references/fingerprints, bounded cited excerpts already selected for the run, evaluations, proposals/decisions, outcomes and warnings. Treat prose and file contents as sensitive.
- Analysis/proposal content goes only to the configured model provider; no separate transcript upload, telemetry or public sharing.
- Persist the first valid report before offering implementation. If storage fails, show results as unsaved and stop before applying changes. Partial valid scores may be retained even if later sessions fail.

`RunReport`: schema version 1 uses `runId`, `projectKey`, `createdAt`, `updatedAt`, `status`, `sources`, `evaluations`, `scoringErrors`, `candidates`, `decisions`, `guidance`, `proposals`, `outcomes`, `followups`, `warnings`, `usage`. Version 2 adds `reuseProvenance: { sourceId, runId, originalSourceId }[]`. Version 3 adds structured `previewDecisions` and `applyResults`; versions 1 and 2 remain readable.

`status`: `scoring`, `review_ready`, `partial`, `cancelled`, `failed`, or `complete`. `complete` means workflow completed, not intervention effective. Unknown versions are visible as unsupported and never executable.

Cache key: source fingerprint + rubric hash + prompt version + selection version + judge identity. Reuse requires an exact requested-to-reported provider/model identity match; a historical alias does not establish the current effective judge and disables reuse. A new run references the prior immutable evaluation and records its original run/source IDs in `reuseProvenance`; do not count repeated grading as a new observed session. Follow-up comparisons require matching evaluation versions/known judge identities; mixed cohorts stay separate.

## Guidance, proposals and approval

### GuidanceSnapshot

`id`, canonical `path`, optional `originalPath` (the original alias when it differs from the canonical inspected path), `kind`, `scope`, `scopeApproved`, `origin`, `candidateId`, `target`, `hash` (SHA-256 of readable source bytes, or null when unavailable), `sourceBytes`, bounded `content`, `truncated`, `omitted`, `redacted`, `capturedAt`, `provenance`, `missing`, `unreadable`, `oversized`, and `writable`. `origin` retains the trusted Pi resource origin or identifies a known location/candidate-created target. `scopeApproved` is true only after explicit user approval for global scope. `target` identifies the exact selected destination, including an absent create target. `provenance: "current-inspection"` is never historical evidence. Content is capped at 32 KiB per candidate; unreadable, oversized, redacted, and byte-cap omissions remain explicit.

Kinds: rule, skill, package-scripts, or tool-plan. Provenance distinguishes historical evidence from current inspection. Current contents are proposal context, not evidence of past noncompliance.

Discover paths from trusted current Pi resource metadata, known repo/global AGENTS.md locations, repo `.pi/skills`, and the configured agent skill directory. Inspect only bounded relevant files; avoid crawling home, following arbitrary model paths, or reading secret/config files. Packaged/symlinked skills may be read from canonical known resource roots; writing through symlinks remains blocked. Missing/truncated/unreadable guidance remains explicit.

### TextProposal

`schemaVersion: 1`, `proposalId`, `candidateId`, `kind`, `scope`, `targetPath`, `beforeHash` (null for absent file), `afterContent`, `rationale`, `evidenceRefs`, `targetBehavior`, `warnings`.

- Initial kinds: `rule`, `skill`, `tool-plan`; one destination file per proposal.
- Extension resolves/validates the target from approved scope and inspected inventory. A model cannot choose a global path or traversal destination.
- Existing skill updates can target an explicitly selected inventoried skill, not only the candidate's new slug. Rules preserve unrelated AGENTS.md content.
- Reuse `writing-for-agents` and skill mechanics during drafting. Keep tool-plan content a detailed plan, never executable installation/implementation authority.
- Generated content is at most 64 KiB; unusually large existing files become a manual-edit blocker. Tool plans can use the full limit.
- Proposal generation is tool-free and writes no repo/global artifact. Store the proposed text in the private run report, not a second staging repository.
- The exact preview must derive from the captured before text and proposed after text. Prefer an existing host diff renderer/export if suitable; otherwise `git diff --no-index` on private temporary files with fixed argv, bounded output, cleanup, and no repository requirement. Verify its availability first; unavailable diff support blocks apply rather than showing an incomplete preview as exact.

Approval binds proposal ID, scope, target path, before hash and after hash. The exact preview rejects binary/invalid-Unicode content, visibly escapes spaces, tabs, controls, format characters, and marker-like literal characters, wraps to the current terminal width, and paginates using the available terminal rows; unavailable or too-small dimensions block preview. Users must visit every page; Escape is recorded separately from an explicit decline. A final selector lists decline first, so Enter defaults to no write. Apply rechecks the file and safe path at the last responsible moment; stale or unsafe targets require a fresh preview and approval. Use Pi's file mutation queue where available to serialize same-process writers. Multiple proposals targeting the same file are staged/applied serially against the newly approved baseline. Structured preview decisions are validated against the proposal's before/after hashes; every published apply result must match a persisted approval. Track final-state verification separately from apply-result persistence: surface both when verification and persistence fail, and identify a persisted unverifiable outcome as saved but not cleanly applied. Version-3 run reports retain decisions and observed results, including published-but-mismatched/unverifiable states rather than labeling them clean applies. The queue cannot close cross-process races between a final check and the atomic publication syscall.

Initial exact-apply support is one-file text replacement. Preserve existing permissions, write atomically, refuse creation conflicts, and retain enough before content/hash in the private record for a manual reverse-diff. This is not automatic rollback. Cross-process races cannot be represented as solved by a same-process queue; fail on observable conflicts and document residual filesystem limits.

Checks use a separately labeled agent-assisted implementation approval after evidence review. Preserve existing check/tool-plan separation and do not execute model-supplied validation commands automatically.

## Intervention and follow-up

### Intervention

`schemaVersion: 1`, `interventionId`, `runId`, `candidateId`, `kind`, `scope`, `appliedAt`, `files` (path/beforeHash/afterHash), `status`, `targetBehavior`, `evidenceRefs`, `baselineEvaluationRefs`, `verification`, `limitations`.

Statuses: `applied`, `unchanged`, `partial`, `failed`, `plan_saved`. `verification` records actual observed commands/results, or explicit `not_run`/`unknown`. File existence and a zero-tool-error turn are not a passing check result.

Store immutable intervention records under `<project-store>/interventions/<uuid>.json`, referenced by the run report. Preserve existing Markdown history; do not rewrite historical entries or infer missing past status. A post-write storage failure reports “file changed; outcome record not saved” with paths/hashes, not a clean success.

### FollowupObservation

`schemaVersion: 1`, `interventionId`, `sourceId`, `sourceFingerprint`, `opportunity` (`yes`, `no`, `unknown`), `exposure` (`verified`, `unknown`), `result` (`desired_behavior`, `recurrence`, `mixed`, `unknown`), `evidenceRefs`, `reason`, `limitations`, and extension-owned `exposureRefs` (historical instruction event refs, empty unless exposure is verified) plus `scopeConfirmation` (null except for a partial intervention, where it records the caller-confirmed target scope). The judge never supplies `exposureRefs`; runtime proof must bind source ID/fingerprint and the intervention's applied file hash/target behavior, and must precede every cited behavior event in both event order and timestamp. Persist those proof excerpts so report reads can revalidate verified exposure. Negative mentions, mismatched versions, post-behavior instructions, or missing proof yield unknown exposure.

- Use only behavior after `appliedAt`. A session crossing that time needs entry-level cutoff evidence; otherwise it is ineligible.
- A selected later session is not automatically an opportunity or proof that the new guidance loaded. Exposure requires evidence of the applied instruction/version/configuration actually being available; timestamps/current disk contents alone are insufficient.
- Validate citations against supplied later evidence. Analyze only selected local sources, using the isolated model runner and the same evidence limits.
- Plans are not eligible as implemented tools. Failed/unchanged interventions do not acquire success claims. Partial changes require manual scope confirmation before evaluation.

Summary states:

- `unverified`: fewer than three independent, exposed, applicable sessions with known outcomes.
- `promising`: at least three such sessions show desired behavior without recurrence.
- `recurring`: at least three such sessions and only recurrence observed.
- `mixed`: at least three such sessions with both desired behavior and recurrence observed, or at least one qualifying observation explicitly showing mixed behavior.

Always show actual counts, including excluded/unknown exposure and opportunity. A single later safety recurrence is highlighted immediately even when the sample is still unverified. Repeat reviews of the same source fingerprint do not increase counts.

Score comparisons are secondary: match rubric/prompt/selection versions and known judge identity, show denominators, keep null scores out of averages, and flag task-mix changes. An inflection after a change is observational evidence, not causal attribution.
