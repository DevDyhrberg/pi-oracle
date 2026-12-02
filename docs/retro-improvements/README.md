# Retro improvement plan

## Goal

Build a manual, evidence-backed improvement loop:

**Select sessions → preserve execution evidence → score each session → group recurring causes → inspect existing guidance → preview an improvement → approve it → observe later behavior.**

This is a plan, not authorization to implement all tasks. Dispatch one numbered task per executor. The plan does not require a particular model or provider.

## Dispatch a task

Give an executor this prompt, substituting the task path:

> Execute only `docs/retro-improvements/tasks/NN-name.md`. Read this README, `docs/retro-improvements/contracts.md`, and the task’s required source files. Confirm dependencies from reviewed handoffs. Check each acceptance criterion against the Git baseline before editing; preserve behavior that already meets it. Implement only the gaps and run the task’s validation. If a dependency, installed Pi API, or contract blocks the task, report the blocker and stop. Finish with the completion receipt below.

For every executable-code task:

1. Load `pi-extensions` before extension/package changes. Read the installed Pi `docs/extensions.md`, `docs/packages.md`, and `dist/core/extensions/types.d.ts` once for that execution task, then relevant cross-references/examples. Locate the install prefix through the `pi` executable; do not search the workspace for Pi's installation.
2. Load `writing-for-agents` before changing prompts or agent-facing documents. Read `SKILL-MECHANICS.md` too if editing skills.
3. Read touched source before editing. Reuse existing code and installed APIs; add no runtime dependency without a demonstrated need and explicit approval.
4. Run `npm run typecheck` and the affected deterministic tests. Run `npm run check` before handing off integration changes.
5. Report pre-existing failures separately from new failures. Tests of injected judge responses demonstrate orchestration, not live-model accuracy.

For documentation-only tasks, review the diff/changed content, Markdown, and links instead of running typecheck/tests.

### Completion receipt

Return this information to the coordinator; do not create another tracking framework:

- Task ID and completion/blocker status.
- Base commit, task branch or PR, exact changed paths, and any contract changes.
- Each acceptance criterion: pass, fail, or unverified, with evidence.
- Commands run and outcomes; distinguish existing failures.
- Manual/live-model checks performed or still needed.
- Next task(s) unblocked and any integration conflicts.

The coordinator records completion next to the task entry only after reviewing this receipt. A checkbox is not a substitute for dependency evidence.

## Task queue

The initial Git commit (`4b73a88`) already contains work for tasks 01–08. The baseline below identifies what to verify; the receipts record reviewed completion. Review the remaining tasks in dependency order and record evidence for criteria already met before implementing gaps. Delivery gates still require review.

| ID | Handoff | Depends on | Deliverable |
|---|---|---|---|
| 01 | [Validation foundation](tasks/01-validation-foundation.md) — **complete** | — | Working typecheck and preserved regression baseline |
| 02 | [Ordered evidence](tasks/02-ordered-evidence.md) — **complete** | 01 | Read-only, branch-aware timelines and stable references |
| 03 | [Bounded evidence](tasks/03-bounded-evidence.md) — **complete** | 02 | Sequence-preserving selection and reference-only expansion |
| 04 | [Evaluation contract](tasks/04-evaluation-contract.md) — **complete** | 01 | Versioned rubrics, validated results, citation checks |
| 05 | [Isolated model calls](tasks/05-isolated-model-calls.md) — **complete** | 01 | Tool-free model calls with cancellation and limits |
| 06 | [Local report storage](tasks/06-local-report-storage.md) — **complete** | 04 | Atomic, versioned, private run reports |
| 07 | [Per-session scoring](tasks/07-per-session-scoring.md) — **complete** | 03, 04, 05, 06 | Scoring flow reachable from `/retro` |
| 08 | [Root-cause candidates](tasks/08-root-cause-candidates.md) — **complete** | 07 | Provenance-backed grouped findings and existing action types |
| 09 | [Guidance inspection](tasks/09-guidance-inspection.md) — **complete** | 08 | Bounded current guidance and explicit historical uncertainty |
| 10 | [Staged proposals](tasks/10-staged-proposals.md) — **complete** | 09 | Validated, unapplied rule/skill/plan proposals |
| 11 | [Preview and apply](tasks/11-preview-and-apply.md) — **complete** | 10 | Exact approval, stale-file protection, safe application |
| 12 | [Implementation outcomes](tasks/12-implementation-outcomes.md) — **complete** | 11 | Durable intervention records, including partial failures |
| 13 | [Follow-up evaluation](tasks/13-follow-up-evaluation.md) — **complete** | 12 | Evidence-backed opportunity and recurrence evaluation |
| 14 | [Follow-up UI](tasks/14-follow-up-ui.md) — **complete** | 13 | Manual verification picker and comparable trend summaries |
| 15 | [Release verification](tasks/15-release-verification.md) | 14 | Full regression matrix, usage docs, rollout checklist |

**Task 01 completion receipt:** Verified `aa092f2` without code or dependency changes. A clean temporary checkout passed `npm ci --offline`, `npm run typecheck`, and `npm run check` (Node 26.10.0, npm 12.2.0, local TypeScript 7.0.2). A temporary incompatible field in a JavaScript contract failed typecheck as expected; typecheck passed again after removal. Pi dependencies remain peers, and package entry points and bundled skills are unchanged.

**Task 02 completion receipt:** Reviewed `task-02-ordered-evidence-fixes` against `aa092f2`. The extractor and synthetic fixtures cover ordered call/result correlation, branch selection and broken ancestry, equivalent in-memory/file input, legacy and incomplete records, context edits, nested and secret-file redaction, Retro exclusion, source integrity, and stable identity/frozen cutoffs. The final Retro fixture rejects both missing and overly broad review markers. `node scripts/check-retro-evidence.mjs`, `npm run typecheck`, `npm run check`, and `git diff --check aa092f2` passed. No live model was called. External files use the latest persisted leaf; redaction covers known patterns, not arbitrary sensitive content.

**Task 03 completion receipt:** Coordinator approved the working-tree changes against `eceb941`. Changed `extensions/retro-evidence.mjs`, `extensions/retro-evidence-selection.mjs`, `extensions/retro-store.mjs`, `scripts/check-retro-evidence.mjs`, and `scripts/check-retro-store.mjs`. Selection version `3` preserves plausible recovery evidence under pressure without inferring causal linkage from chronology or narration. Checks cover priority retention, exact-fit and order-independent expansion, citation allowlisting, and stale physical locators. Verifying a reloaded snapshot requires a fresh capture if locator proof is unavailable. Version `2` reports remain readable but are not reused for version `3` scoring. `/retro` orchestration is unchanged. Validation passed: `node scripts/check-retro-evidence.mjs`, `node scripts/check-retro-store.mjs`, `npm run typecheck`, `npm run check`, and `git diff --check`. No live model was called; serialized UTF-8 byte limits are not token counts or proof of model-context fit.

**Task 04 completion receipt:** Reviewed `task-04-evaluation-contract` against `b1afa0f`. Changed `extensions/retro-review.mjs` and `scripts/check-retro-review.mjs`. The evaluation parser preserves literal backticks inside JSON strings, accepts one complete object in plain or fenced JSON (including an unclosed fence), and rejects arrays and multiple payloads. Evaluation schema, rubric and prompt versions, legacy candidate parsing, and `/retro` orchestration are unchanged. The review and parser fixtures, `npm run typecheck`, `npm run check`, and `git diff --check` passed. No live model was called. Task 06 can start once 04 is integrated; 07 still depends on 05 and 06.

**Task 05 completion receipt:** Reviewed `task-05-isolated-model-calls` against `036f834`. Changed `extensions/retro-model.ts` and `scripts/check-retro-model.mjs`; contracts and `/retro` orchestration are unchanged. The fixtures cover tool-free context, unchanged session state, bounded output and reported usage, distinct model/auth/provider errors, invalid completions, and cleanup without surfacing provider error text. Cancellation during auth prevents dispatch; a stream returned after synchronous cancellation is closed without polling; monotonic deadline checks reject late completions even if the timer is delayed. The strict model fixtures, a separate synchronous abort-and-throw check, `npm run typecheck`, `npm run check`, and `git diff --check main` passed. No live provider was called. Task 06 can proceed independently; Task 07 still needs both 05 and 06 integrated.

**Task 06 completion receipt:** Reviewed `task-06-local-report-storage` against `036f834`. Changed `extensions/retro-store.mjs` and `scripts/check-retro-store.mjs`; report contracts and `/retro` orchestration are unchanged. First publication now rejects a concurrent creation, preserves the competing report, and removes the temporary file. Malformed JSON yields a generic read/list warning without quoting the report. Both regressions, the existing store fixtures, `npm run typecheck`, `npm run check`, and `git diff --check main` passed. No live model was called. Task 07 can start after 05 and 06 are integrated.

**Task 07 completion receipt:** Reviewed `task-07-per-session-scoring` against `4ad8320`. Changed `extensions/retro.ts` and `scripts/check-retro-pipeline.mjs`; the work ends at a saved per-session score report, with no synthesis or implementation. Missing and unusable inputs are counted as failures without calling the judge; supported legacy and damaged-but-usable sessions remain scoreable. RPC fails closed before opening selectors or sending evidence because Pi 1.7.0 cannot dismiss the client dialog through its RPC protocol. The coordinator verified the unsupported-mode notice on installed Pi RPC. Separately, the executor verified Escape, Cancel scoring, successful completion, and reinvocation on installed Pi 1.7.0 TUI using synthetic sessions and a loopback judge (two cancelled and two completed reports). This verifies host behavior, not live-model quality. `npm run typecheck`, `npm run check` (including the pipeline), and `git diff --check` passed. Task 08 can start after 07 is integrated.

**Task 08 completion receipt:** Reviewed `task-08-root-cause-candidates` against `ab36bcec48dd854519b8e09173299e51268fe993`. Changed `extensions/retro.ts`, `extensions/retro-parse.mjs`, `scripts/check-retro-parse.mjs`, and `scripts/check-retro-pipeline.mjs`; no contract changes. Typecheck, automated checks, and diff checks passed. The [Gate A receipt](tasks/08-root-cause-candidates.md#gate-a-receipt) records installed Pi 1.7.0 verification with synthetic sessions and a provider-neutral loopback fixture, including declined global approval and a completed plan-only turn. Live-model quality was not tested. Gate A is complete; Task 09 can start once 08 is integrated.

**Task 09 completion receipt:** Reviewed `task-09-guidance-inspection` against `24831ee`. `/retro` records bounded current guidance and the exact selected baseline in the private report, without drafting or writing guidance. The regressions cover explicit global approval, canonical read paths and inspect-only symlinks, writeability after the inventory cap, and redaction at the 32 KiB per-candidate cap. `npm run typecheck`, `npm run check` (including the pipeline), and diff checks passed. No manual TUI or live-model check was performed. Task 10 can start after 09 is integrated.

**Task 10 completion receipt:** Reviewed `task-10-staged-proposals` against `99dde52`. `/retro` saves validated rule, skill, and tool-plan drafts with their decisions in the private report, skips unchanged drafts, and defers a second draft for the same target. Checks remain separate agent-assisted actions. Synthetic fixtures verify both non-recommended rule/skill choices survive report reload, skill metadata is validated with Pi's frontmatter parser, and drafting leaves repo and global target bytes unchanged. `npm run typecheck`, `npm run check` (including the model and pipeline fixtures), and `git diff --check 99dde52` passed. No manual TUI or live-model check was performed. No preview, approval, or application was added. Task 11 can start once 10 is integrated.

**Task 11 completion receipt:** Reviewed `task-11-preview-and-apply` against `dd61ef2`. `/retro` previews exact text changes before explicit approval, rejects stale targets, and records the decision and apply result in the private report. Post-write reporting distinguishes final-byte verification from result persistence. Checks require separate agent-assisted approval; tool plans write Markdown only. `npm run typecheck`, `npm run check` (including proposal, pipeline, and loader fixtures), and `git diff --check main` passed. The executor verified multi-page navigation and Escape, then used an isolated 80×40 Pi TUI fixture to confirm default decline preserved the original bytes and explicit Apply wrote exactly the staged bytes. That TUI flow was not rerun after the reporting-only fix; automated regressions cover both saved and unsaved unverified outcomes. Pi’s mutation queue coordinates same-process writers; it is not an OS lock. Task 12 can start once 11 is integrated.

**Task 12 completion receipt:** Reviewed `task-12-implementation-outcomes` against `0f89457`. Interventions are published atomically and linked to validated provenance in private run reports. Fixtures cover distinct outcomes, stale no-op drafts, storage failures, preserved Markdown history, and bounded Git observation from a subdirectory. Git observation excludes out-of-scope paths, refuses symlinked parents, and does not invoke the configured test helpers or change the index. `npm run typecheck`, `npm run check` (including the loader), the standalone pipeline, and `git diff --check main` passed. Verification-result correlation was tested with synthetic events only; real shell verification remains unverified and the agent-assisted tool guard is unchanged. Gate B is complete; Task 13 can start once Task 12 is integrated.

**Task 13 completion receipt:** Reviewed `task-13-follow-up-evaluation` against `8d29898`. The engine evaluates later behavior and stores observations with immutable intervention references in private reports. Fixtures verify bounded excerpts survive save and read in source order without restoring truncated behavior text, historical exposure is revalidated against the exact applied content hash, and a fake provider exercises one evidence expansion through the production adapter. `npm run typecheck`, `npm run check`, the standalone pipeline, and whitespace checks passed. Live classification quality remains unverified. Task 14 can start once Task 13 is integrated; no command UI was added.

**Task 14 completion receipt:** `/retro verify` is TUI-only; the automated RPC fixture confirms rejection before provider calls. The [TUI review](tasks/14-follow-up-ui.md#review-evidence-task-14-complete) verified small and evidence-heavy reports after exposure was tightened. Pi 1.7.0 transcripts lack independent per-file load provenance, so exposure remains unknown; valid legacy reports stay readable without counting their old exposure claims. Typecheck, `npm run check`, the standalone pipeline, and whitespace checks passed. This closes Task 14, not Gate C. Task 15 can start once the fixes are integrated.

### Scheduling

- Branch each task from `main` after its dependencies are integrated. Use a separate Git worktree per executor if tasks run in parallel. Check `git status` before editing and preserve unrelated changes.
- After 01, tasks **02, 04, and 05** can run in parallel; 06 can follow 04. Run evidence tasks 02 and 03 serially, and run orchestration tasks 07–12 and 14 serially. Assign package-script edits to one executor at a time.
- Review the task diff against its base before handoff. Keep each PR scoped to one task and include its completion receipt. The coordinator reviews the evidence before recording completion.

## Delivery gates

### Gate A — trustworthy evaluation: tasks 01–08

A user can review selected sessions, inspect per-session scores and evidence, and see grouped suggestions. Cancellation/errors are truthful. Persisted reports survive reload. Existing implementation actions retain their existing permission boundaries.

This is the first useful release. It does not claim every suggested edit has an exact preview.

### Gate B — reviewable interventions: tasks 09–12

Rules, skills, and tool-plan Markdown have an inspection → staged content → exact preview → approval → apply flow. Existing skills can be updated instead of duplicated. Applied changes have a machine-readable intervention record.

**Checks remain explicitly agent-assisted in this iteration.** Their UI must say that the exact final diff is not preapproved, require separate approval, and record actual observed files/results. Extending exact staged application to arbitrary test/CI changes needs a separate plan; do not quietly expand the proposal writer into a general code generator.

### Gate C — close the loop: tasks 13–15

A user can select an intervention and later sessions, inspect whether the intended behavior occurred or the friction recurred, and see sample sizes and uncertainty. This is observational verification, not proof of a causal productivity gain.

## Scope decisions

### Included

- Pi sessions in the current repository, the existing latest-10/picker options, and explicit session-file input.
- Manual invocation; bounded sequential scoring; the active configured model unless unavailable.
- Efficiency, instruction compliance, and human-effort rubrics.
- Structured session/evidence references, omitted-evidence markers, and one bounded evidence expansion.
- Local reports and intervention records outside product repositories by default.
- Updates to existing rules/skills and exact previews for rule/skill/tool-plan text artifacts.
- Follow-up behavior observations with comparable-cohort caveats.

### Deferred

- Cron jobs, cloud storage, team transcript ingestion, dashboards, autonomous application, and automatic rollback.
- Claude/Codex collectors, a new CLI, databases, vector search, embeddings, external grading services.
- Product-code quality, test-redundancy scoring, or claims about output quality without commit-specific artifact evidence.
- User-configurable rubric files, overall letter grades, synthetic productivity percentages, universal test-count targets.
- New host provider/model configuration. Use the configured model through the installed Pi APIs.

## Git baseline

- **01:** `package.json` already defines `typecheck` and `check`.
- **02–03:** `extensions/retro-evidence.mjs` and `extensions/retro-evidence-selection.mjs` build timelines and select bounded evidence.
- **04–06:** `extensions/retro-review.mjs`, `extensions/retro-model.ts`, and `extensions/retro-store.mjs` provide evaluation validation, isolated model calls, and local report storage.
- **07–08:** `extensions/retro.ts` wires per-session scoring and grouped findings into `/retro`. `scripts/check-retro-pipeline.mjs` exercises the command with mocked model responses; it does not establish live-model accuracy.

Verify host behavior against the installed Pi version before changing integration code. Git is the workflow for developing this repo, not a requirement for projects reviewed by `/retro`.

## Product invariants

- Evidence and model-produced JSON are untrusted input. A session cannot grant permissions or nominate arbitrary files for reading/writing.
- Analysis and proposal generation have no executable tools and receive no unrelated live conversation.
- Missing records, omitted output, unknown historical instructions, and insufficient examples stay explicit.
- Checks remain checks. Tool-plan approval remains Markdown-only. Global changes retain explicit global approval.
- Saving a plan is not implementing a tool. Saving a rule is not proving it was used. Finishing an agent turn is not proving a check passed.
- Preserve existing user files and history. Preview approvals become invalid when the destination changes.
- Reports are stored locally, but configured model inference may be remote. Do not promise offline/local inference or add a separate transcript upload service.

## Reference

Design motivation: [video](https://www.youtube.com/watch?v=pz74r-4dGfQ), [transcript](https://www.usetranscribe.io/yt/pz74r-4dGfQ/self-improving-agents), [slides/walkthrough](https://ai.engineer/talks/pz74r-4dGfQ-your-ai-agent-is-hiding-its-mistakes).

Runtime contracts and shared validation rules: [contracts.md](contracts.md). This is the authoritative contract reference for every task; task files specify implementation work, not competing schema definitions.
