# 12 — Record actual interventions and verification outcomes

## Assignment

Make every accepted improvement traceable to what actually changed and what verification actually ran. Complete delivery Gate B.

**Depends on:** 11. Read shared Intervention and storage contracts.

## Read first

- `extensions/retro.ts`: `runLoggedTurn()`, `appendHistory()`, tool tracking, plan verification and implementation completion checks.
- `retro-proposals.mjs` apply results, `retro-store.mjs`, `retro-ui.mjs`.
- `scripts/check-extension-load.mjs`: unchanged/partial/error/history cases, especially assertions about historical status fields.
- Installed tool execution/result events and nested-call metadata documentation.

## Owned paths

`extensions/retro-store.mjs`, `retro.ts`, `retro-ui.mjs`, store/pipeline/loader tests. Preserve existing human-readable history files.

## Work

1. Persist immutable `Intervention` records under the project store with extension-generated IDs, baseline evaluation refs, source evidence, target behavior and actual changed-file hashes. Use task 06's safe storage primitives.
2. Map exact text application to `applied`/`unchanged`/`failed`; map plan-file creation to `plan_saved`. A saved plan must never be counted as a built tool. Capture errors after partial mutation as `partial` with precise paths/hashes.
3. Instrument the existing agent-assisted check path with observed pre/post file states and actual tool results. Track write/edit changes plus a bounded before/after repository diff where Git exists to account for shell-created files. In a non-Git project, explicitly report untracked shell-write coverage as unknown; do not claim exhaustive change tracking.
4. Correlate verification commands/results using tool-call IDs and known result fields. Record observed exit/error status and bounded relevant output. A missing command, missing exit status, unchanged package file or zero tool errors does not prove a check passed. Model statements such as “tests passed” are claims unless matched to observed results.
5. Distinguish workflow completion, artifact application and verification. Summaries show applied/unchanged/partial/failed/plan-only plus verification passed/failed/not-run/unknown as supported. Do not mark a change effective yet.
6. Keep Markdown history append-only and preserve its existing entries. New machine records are the source of truth for follow-up. Add concise references/notes for new entries where useful, but do not infer statuses for historical records or silently rewrite them.
7. Persist user decisions for skipped/cancelled items separately from interventions. If post-write persistence fails, retain recoverable private data where possible and notify the user with exact changed paths/hashes and manual recovery instructions.
8. Serialize updates and keep immutable records unique across concurrent sessions. Bound captured diffs/output; no unbounded repository snapshot or destructive rollback.

## Acceptance criteria / scenarios

- [ ] Applied rule/skill, unchanged rule, saved plan, successful check, failed check, partial write and aborted implementation have distinct truthful records.
- [ ] A plan-only intervention is visibly ineligible for implemented-tool effectiveness claims.
- [ ] Verification status derives from observed results; unsupported/missing results remain unknown/not-run.
- [ ] Shell-created check files are tracked when a verified repository diff is available; non-Git/oversized coverage gaps are disclosed.
- [ ] Existing Markdown history survives; legacy entries are not retroactively assigned fabricated status.
- [ ] Every new intervention links to candidate → evaluation → original evidence and before/after hashes.
- [ ] Storage failure before mutation blocks it; storage failure after mutation never reports clean completion.

## Validation

Run store/proposal/pipeline/loader tests, `npm run typecheck`, and `npm run check`. Update old tests only where the approved new semantics intentionally change; preserve their original data-loss/permission assertions. Include non-Git and dirty-worktree fixtures without touching real user files.

## Stop boundary

Do not grade effectiveness, retry failed checks automatically, reset user files or migrate historical Markdown into invented interventions. Unblock task 13 only after outcomes are durably trustworthy.
