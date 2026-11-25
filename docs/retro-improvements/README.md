# Retro improvement plan

## Goal

Build a manual, evidence-backed improvement loop:

**Select sessions → preserve execution evidence → score each session → group recurring causes → inspect existing guidance → preview an improvement → approve it → observe later behavior.**

This is a plan, not authorization to implement all tasks. Dispatch one numbered task at a time. Luna is the intended implementation-model family; this plan assumes no particular Luna model ID, context window, tool capability, or concurrency feature.

## Dispatch a task

Give an executor this prompt, substituting the task path:

> Execute only `docs/retro-improvements/tasks/NN-name.md`. Read this README and `docs/retro-improvements/contracts.md`, then that task's required source files. Confirm its dependencies are completed from their handoff evidence. Implement its acceptance criteria and run its validation. Stop at its scope boundary. If a dependency, installed Pi API, or contract does not support the task, report the blocker rather than implementing another task. Finish with changed paths, validation results, acceptance-criteria results, and remaining risks.

For every executable-code task:

1. Load `pi-extensions` before extension/package changes. Read the installed Pi `docs/extensions.md`, `docs/packages.md`, and `dist/core/extensions/types.d.ts` once for that execution task, then relevant cross-references/examples. Locate the install prefix through the `pi` executable; do not search the workspace for Pi's installation.
2. Load `writing-for-agents` before changing prompts or agent-facing documents. Read `SKILL-MECHANICS.md` too if editing skills.
3. Read touched source before editing. Reuse existing code and installed APIs; add no runtime dependency without a demonstrated need and explicit approval.
4. Run `npm run typecheck` and the affected deterministic tests. Task 01 creates the typecheck command. Run `npm run check` before handing off integration changes.
5. Report pre-existing failures separately from new failures. Tests of injected judge responses demonstrate orchestration, not live-model accuracy.

For documentation-only tasks, review the diff/changed content, Markdown, and links instead of running typecheck/tests.

### Completion receipt

Return this information to the coordinator; do not create another tracking framework:

- Task ID and completion/blocker status.
- Exact changed paths and any contract changes.
- Each acceptance criterion: pass, fail, or unverified, with evidence.
- Commands run and outcomes; distinguish existing failures.
- Manual/live-model checks performed or still needed.
- Next task(s) unblocked and any integration conflicts.

The coordinator records completion next to the task entry only after reviewing this receipt. A checkbox is not a substitute for dependency evidence.

## Task queue

All tasks start **not started**. Dependencies are gates, not suggestions.

| ID | Handoff | Depends on | Deliverable |
|---|---|---|---|
| 01 | [Validation foundation](tasks/01-validation-foundation.md) | — | Working typecheck and preserved regression baseline |
| 02 | [Ordered evidence](tasks/02-ordered-evidence.md) | 01 | Read-only, branch-aware timelines and stable references |
| 03 | [Bounded evidence](tasks/03-bounded-evidence.md) — **complete** | 02 | Sequence-preserving selection and reference-only expansion |

| 04 | [Evaluation contract](tasks/04-evaluation-contract.md) | 01 | Versioned rubrics, validated results, citation checks |
| 05 | [Isolated model calls](tasks/05-isolated-model-calls.md) | 01 | Tool-free model calls with cancellation and limits |
| 06 | [Local report storage](tasks/06-local-report-storage.md) | 04 | Atomic, versioned, private run reports |
| 07 | [Per-session scoring](tasks/07-per-session-scoring.md) | 03, 04, 05, 06 | Scoring flow reachable from `/retro` |
| 08 | [Root-cause candidates](tasks/08-root-cause-candidates.md) | 07 | Provenance-backed grouped findings and existing action types |
| 09 | [Guidance inspection](tasks/09-guidance-inspection.md) | 08 | Bounded current guidance and explicit historical uncertainty |
| 10 | [Staged proposals](tasks/10-staged-proposals.md) | 09 | Validated, unapplied rule/skill/plan proposals |
| 11 | [Preview and apply](tasks/11-preview-and-apply.md) | 10 | Exact approval, stale-file protection, safe application |
| 12 | [Implementation outcomes](tasks/12-implementation-outcomes.md) | 11 | Durable intervention records, including partial failures |
| 13 | [Follow-up evaluation](tasks/13-follow-up-evaluation.md) | 12 | Evidence-backed opportunity and recurrence evaluation |
| 14 | [Follow-up UI](tasks/14-follow-up-ui.md) | 13 | Manual verification picker and comparable trend summaries |
| 15 | [Release verification](tasks/15-release-verification.md) | 14 | Full regression matrix, usage docs, rollout checklist |

**Task 03 completion receipt:** Changed `extensions/retro-evidence.mjs`, `extensions/retro-evidence-selection.mjs`, and `scripts/check-retro-evidence.mjs`. Acceptance fixtures cover ordered bounded evidence, request/correction/outcome retention, failure/recovery correlation including ambiguous/reused IDs, serialized size and omissions, guarded single expansion, citation allowlisting, and frozen-source verification. Validation passed: `node scripts/check-retro-evidence.mjs`, `npm run typecheck`, and `npm run check`. Evidence limits use conservative UTF-8 serialized-byte accounting; this is not a token estimate or proof of model-context fit.

### Scheduling

- Safe parallel work after 01: **02, 04, 05** have separate primary ownership. Task 06 can follow 04 while evidence/model work continues.
- Task 03 follows 02 and owns the same evidence module; do not run them concurrently.
- Tasks 07–12 and 14 touch the command orchestration; execute them serially.
- Keep package-script edits under one owner. Add each test command when its task is integrated, not from competing branches.
- If the checkout has no Git metadata, use separate copies or serialize work. Do not assume commits, branches, or `git diff` are available. At planning time this directory was not a Git repository.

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
- New host provider/model configuration. Executors use available APIs rather than hardcoding a Luna provider.

## Verified starting points

Inspected files:

- `extensions/retro.ts`: session selection, bucketed digest, no-tool review turn, candidate picker, guarded plan turn, implementation turn, Markdown history.
- `extensions/retro-parse.mjs`: candidate validation and tolerant fenced-JSON parsing.
- `extensions/retro-ui.mjs`: action options and findings formatting.
- `scripts/check-retro-parse.mjs`: parser/action/format fixtures.
- `scripts/check-extension-load.mjs`: loader-backed mocks for lifecycle, guardrails, history, and artifact checks.
- `package.json`: Pi package with peer host dependencies and a `check` script; no typecheck script.

At planning time the installed prefix was `/opt/homebrew/lib/node_modules/@earendil-works/pi-coding-agent`. Its documentation/types confirm:

- `ctx.modelRegistry.streamSimple()` and `complete()` resolve configured providers/auth and accept an explicitly constructed context.
- `ctx.signal` is commonly undefined in idle command handlers; a separate cancellation controller is necessary for direct model work.
- `ctx.ui.custom()` supports TUI cancellation; dialogs work in TUI and RPC, while custom TUI components do not work in RPC.
- `agent_settled` is the final completion boundary for implementation turns. `agent_end` alone is not final.
- Session files are trees. Nested tool calls have bounded metadata in `toolResult.nestedCalls`; nested output may not be recoverable.
- `SessionManager.inMemory(..., entries)` and branch/projection methods exist. Verify public exports and whether helpers mutate supplied arrays before using them.

These are API observations, not proof that the new workflow works. Re-read the installed version during execution.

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
