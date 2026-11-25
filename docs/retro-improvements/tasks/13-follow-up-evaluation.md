# 13 — Evaluate later opportunities and recurrence

## Assignment

Build the follow-up evaluation engine without adding its command UI. Determine what happened later, not whether the intervention causally improved productivity.

**Depends on:** 12. Read shared follow-up/exposure/summary contracts.

## Read first

- `retro-evidence.mjs`, `retro-review.mjs`, `retro-model.ts`, `retro-store.mjs`.
- New intervention records and outcome tests from 12.
- Existing source/family fingerprint, citation and rubric version validation.

## Owned paths

Create `extensions/retro-followup.mjs` and `scripts/check-retro-followup.mjs`. Use `retro-store.mjs` only for a minimal report-update/read API already needed by real callers; leave command integration to 14.

## Work

1. Select eligible intervention states. `applied` can be examined; plans/failed/unchanged are not treated as implemented improvements. Partial changes require explicit manually confirmed scope from the caller. Verify the applied file version still matches the selected intervention where current inspection is relevant; otherwise flag supersession.
2. Filter later source events by `appliedAt`. A session spanning the change requires reliable entry-level timestamps/cutoffs; otherwise mark it ineligible. Repeated source snapshots/fork copies do not increase independent counts.
3. Build a tool-free follow-up prompt from the intervention's target behavior, later bounded evidence and actual available historical exposure evidence. Reuse the model runner and evidence limits; one bounded expansion is allowed under the same validation rules as scoring.
4. Validate `opportunity`, `exposure`, `result`, citations, identity and limitations exactly against supplied evidence. Timestamps or current skill contents alone cannot establish exposure. A missing occurrence is not proof the problem disappeared.
5. Distinguish no relevant task, unknown opportunity, known opportunity without provable guidance exposure, desired behavior, recurrence and mixed evidence. Ask for observed behavior and reasons; preserve root-cause uncertainty.
6. Compute summary states and counts deterministically using the three-independent-exposed-applicable-session threshold in contracts. Highlight a single safety recurrence even when the statistical summary remains unverified. Null/unknown/excluded cases stay outside successful denominators and are shown separately.
7. Provide score-comparison helpers only for compatible known cohorts (rubric/prompt/selection versions and judge identity). Show denominators and missingness, not an invented overall grade. Mixed cohorts/task changes produce limitations or separate summaries.
8. Persist validated observations into the originating/private follow-up report with immutable intervention references. A failed follow-up request is not recurrence or success. Cancellation/partial batches must be recoverable without changing the intervention itself.

## Acceptance criteria / fixtures

- [ ] Three later exposed applicable sessions with desired behavior yield promising; fewer remain unverified.
- [ ] Recurring and mixed cases follow the exact count/state rules; one safety recurrence is immediately visible.
- [ ] Unrelated later sessions, unknown opportunity, unknown exposure, crossing-time sessions without reliable cutoffs and repeated grading never inflate success counts.
- [ ] A fixture with verifiable historical instruction content/version establishes exposure; today's disk snapshot alone does not.
- [ ] Plans/failed/unchanged interventions cannot be declared effective; superseded/partial states are explicit.
- [ ] Foreign refs, unsupported versions, provider/save errors and malformed output cannot enter summaries as valid observations.
- [ ] Incompatible scoring cohorts stay separate and every comparison carries sample size/limitations.

## Validation

Run `node scripts/check-retro-followup.mjs`, evidence/review/model/store tests, `npm run typecheck`, and `npm run check`. Use an injected fake judge; record live follow-up classification quality as unverified until manual review.

## Stop boundary

No dashboard, schedule, automatic rollback, causal claim or command redesign. Return a small evaluator/summarizer API for task 14.
