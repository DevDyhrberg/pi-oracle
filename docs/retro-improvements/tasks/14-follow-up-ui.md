# 14 — Expose manual follow-up and comparable trends

## Assignment

Add a manual follow-up entry point that uses task 13's engine and explains its evidence, sample size and uncertainty.

**Depends on:** 13. Read shared README/contracts and the follow-up engine handoff.

## Read first

- `extensions/retro.ts`: command argument handling, shared selection/progress/cancel flow and status cleanup.
- `retro-followup.mjs`, `retro-store.mjs`, `retro-ui.mjs`.
- Existing action/format/pipeline/loader tests.

## Owned paths

`extensions/retro.ts`, `extensions/retro-ui.mjs`, pipeline/loader/follow-up tests. Keep the existing review modes and explicit file argument working.

## Work

1. Add `/retro verify` as the explicit follow-up entry point. Preserve `/retro <session.jsonl>` and the existing default selectors. If a real file named `verify` is encountered, prefer the documented explicit `./verify` file form rather than an ambiguous silent choice.
2. List interventions from the current canonical project's private store with time, target behavior, kind, application and verification status. Explain ineligible plan/failed/unchanged records instead of silently treating them as implemented changes. A partial record requires explicit scope confirmation before evaluation.
3. Reuse existing session selection for later candidate sources, showing which are eligible after the intervention and why others are excluded. Do not crawl unrelated projects/global transcripts. Global rule interventions remain evaluated only against explicitly selected project sessions in this iteration; disclose the limited scope.
4. Run follow-up with the same cancellation/progress and report persistence rules as scoring. Capture cutoffs and provider identity. Missing sources, no opportunities or insufficient exposure are valid unverified outcomes, not user errors or success.
5. Render target behavior, summary state, desired/recurring/mixed counts, exposed-applicable denominator, unknown exposure/opportunity counts, excluded/reused counts and resolvable evidence. Highlight safety recurrence immediately.
6. Offer bounded evidence detail before any user decision. Display compatible per-dimension before/after summaries only when available, with versions/model/cohort sizes and task-mix caveats. Call them observations, not measured causal gains.
7. Save follow-up observations/report references even when no effectiveness conclusion is available. Repeated review of identical sources must not increase sample sizes. Allow the user to stop without changing installed guidance.
8. Keep workflow review output and verification metadata out of future work evidence. Restore guards/status/progress on every completion/error/cancel path and preserve existing check/tool-plan permission boundaries.

## Acceptance criteria / scenarios

- [x] `/retro`, explicit session files, picker/latest modes and `/retro verify` route unambiguously.
- [x] Intervention selection clearly distinguishes applied, plan-only, partial, failed and unchanged records.
- [x] Empty history, no later sessions, no opportunities, unknown exposure and missing sources produce truthful unverified reports.
- [x] Promising/recurring/mixed summaries show denominators, exclusions and citations; repeated reviews do not inflate counts.
- [x] Before/after score summaries separate incompatible versions/judges and never assert causation.
- [x] Cancellation/provider/storage failure releases all state; no artifact changes or autonomous rollback occurs.
- [x] Non-UI modes fail before data transmission; supported dialog modes honor cancellation as verified in 07.

## Validation

Run follow-up/pipeline/loader/UI tests, `npm run typecheck`, and `npm run check`. Manually inspect one small report and one evidence-heavy report in the TUI; document actual RPC verification or explicit limitations. A mocked trend is not real productivity evidence.

### Review evidence (Task 14 complete)

- Installed Pi 1.7.0, 100×40 pseudo-terminal, isolated synthetic project and private store. `/retro verify` rendered a small report (4 observations, 1 qualifying, `unverified`) and an evidence-heavy report (14 observations, 11 qualifying, `recurring`). Page Up reached the counts and safety warning; Page Down returned to the exclusions and score observations in both. Cited excerpts resolved. Both runs reused persisted observations and made no provider calls; this did not exercise cancellation or live classification in the TUI.
- Exposure provenance limitation: Installed Pi 1.7.0 persists rendered system-prompt sections, not the `contextFiles` input that produced them. A regression builds two distinct `contextFiles` inputs with Pi's `buildSystemPromptSections()` and confirms their `project_context` outputs are byte-identical. Another input includes an unrelated loaded file quoting the target wrapper and exact bytes. Because there is no independently recorded per-file load provenance in this session format, rendered text alone no longer establishes exposure; these cases are reported unknown. A future Pi/session format with independent per-file provenance can enable verification.
- Post-fix retest in Pi 1.7.0 at 100×40: the small report (5 observations) and evidence-heavy report (15 observations) both showed `unverified` and 0 qualifying outcomes, with no safety recurrence warning. Citations resolved; Page Up reached the counts and Page Down returned to exclusions and the no-compatible-cohort notice in both. The runs reused synthetic stored observations without provider calls.
- Store compatibility: a regression loads a report written by the previous verifier and confirms baseline scores and its linked intervention remain readable while its recurrence/exposure claim is downgraded and excluded from counts and safety warnings. Malformed legacy field types and foreign citation refs are rejected before downgrade; read-time compatibility does not rewrite the stored bytes.

## Stop boundary

No new command family, background scheduling, cross-project global analysis, charts or auto-tuning. Task 15 owns final compatibility/release documentation and quality gates.
