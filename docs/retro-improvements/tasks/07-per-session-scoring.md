# 07 — Integrate per-session scoring into `/retro`

## Assignment

Replace the bucketed review input with the new evidence → isolated scoring → saved report flow. Candidate synthesis comes in task 08; this intermediate commit ends with a score report.

**Depends on:** 03, 04, 05, 06 and their tested handoffs.

## Read first

- `extensions/retro.ts` in full, especially command selection, input guards, review tool guard, `runRetroTurn()` and cleanup.
- All new evidence/review/model/store modules and their tests.
- `extensions/retro-ui.mjs`, `scripts/check-extension-load.mjs`.
- Installed dialog AbortSignal and UI-mode docs.

## Owned paths

`extensions/retro.ts`, `extensions/retro-ui.mjs`, `scripts/check-extension-load.mjs`; a focused `scripts/check-retro-pipeline.mjs` if the existing scenario script would become harder to read. Wire its script into `check`.

## Work

1. Preserve the existing latest-10 selector, session picker and explicit file argument. Capture sources/cutoffs before analysis. When a selected path is the current session, use its captured live branch/leaf rather than guessing from the last disk entry. Deduplicate identical selected sources. Report missing/invalid files without pretending they were scored.
2. Score one session at a time with the isolated runner. Maximum ten selected sessions, one initial scoring request each, at most one permitted evidence expansion per session. Show count/progress and cancellation; do not change the user's chosen model.
3. Implement a cancellable progress boundary with standard UI dialogs that works in TUI and RPC: race the model work with a cancel selection and programmatically close the dialog on completion using its own AbortController. Distinguish dialog closure caused by completion from user Escape/cancel. Verify actual RPC behavior; if cancellation cannot be guaranteed, stop with an explicit unsupported-mode message before sending data rather than hanging.
4. Keep a workflow-local controller for direct calls; abort it on user cancellation/session shutdown. Guard concurrent `/retro` calls and session replacement while work is pending. Restore status/input/tool state in `finally`. Direct scoring must not depend on `ctx.isIdle()` becoming false.
5. Validate every response with source identity and supplied refs. Resolve one evidence request through the safe resolver; require a final result afterward. No arbitrary tool execution, live-conversation fallback or hidden retry loop.
6. Reuse valid cached evaluations with a visible reused count. Record per-source errors and valid partial results. Failed/unscored sessions do not receive passing labels.
7. Save the valid report before presenting actionable results. On persistence failure show an unsaved report warning and end without implementation. Cancellation/errors retain only valid bounded partial data where saving is possible.
8. Render concise per-session dimension labels/reasons and evidence/omission counts. Keep machine JSON and long briefs collapsed/out of normal conversation. Reuse existing renderers where appropriate and avoid making scored output future review evidence.

## Acceptance criteria / scenarios

- [ ] Existing selection modes work; each selected source receives its own validated evaluation.
- [ ] Scores display reasons, unknowns and cited locators; summaries show actual scored/failed/reused counts.
- [ ] One expansion works; foreign refs, repeated expansion, invalid JSON and wrong source identity are safely reported.
- [ ] Cancel, shutdown, source change, startup failure, provider timeout, missing auth, partial batch failure and save failure release every guard/status.
- [ ] Current-session evaluation receives no unrelated conversation and performs no writes/tools during model analysis.
- [ ] Repeated invocation can start cleanly and reuse only valid exact-match evaluations.
- [ ] Existing implementation/plan helpers remain intact for task 08; no permission weakening or history rewriting occurs.

## Validation

Run pipeline/loader tests, evidence/review/model/store scripts, `npm run typecheck`, and `npm run check`. Mock UI completion-vs-cancel races deterministically. Record TUI/RPC manual verification separately from mocks.

## Stop boundary

Do not generate new candidates, stage proposals or evaluate improvement effectiveness. Task 08 reconnects the candidate picker. Document this intermediate score-only behavior in the handoff so it is not mistaken for the Gate A release.
