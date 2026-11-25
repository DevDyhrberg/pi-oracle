# 11 — Preview, approve and safely apply text proposals

## Assignment

Apply only the exact rule/skill/tool-plan text the user reviewed. Keep checks explicitly agent-assisted. This task owns target mutation; task 12 adds durable intervention interpretation.

**Depends on:** 10. Read shared proposal, storage, scope and approval contracts.

## Read first

- `extensions/retro-proposals.mjs`, `retro-store.mjs` and their tests.
- `extensions/retro.ts`: action/scope picker, `safePlanPath()`, tracked writes and guarded planning.
- `extensions/retro-ui.mjs` and installed diff/file-mutation-queue APIs.
- Existing symlink/hardlink/cancel/partial-output loader tests.

## Owned paths

`extensions/retro-proposals.mjs`, `retro-ui.mjs`, `retro.ts`, proposal/pipeline/loader tests. Do not introduce a custom full-screen TUI unless standard dialogs/renderers cannot meet the acceptance criteria.

## Work

1. Produce an exact before/after diff using the shared-contract approach: suitable existing host support first; otherwise bounded fixed-argv `git diff --no-index` on private temporary files. Inspect public exports/command availability rather than guessing. Treat diff exit code 1 as a difference, not an execution failure. No Git repository is required.
2. Show target path, kind, scope, rationale, evidence, warnings and the full reviewable diff. If display output must collapse, provide complete expansion/paging. A truncated/unavailable diff blocks approval; it cannot be called exact.
3. Bind approval to proposal ID, canonical destination, scope, baseline hash and after hash. Decline/Escape changes nothing. A revised proposal, changed target or changed scope needs a new preview and approval.
4. Revalidate safe paths, file type/link counts, parent safety and current hash immediately before applying. Use the host's file mutation queue for same-process coordination when exported. Refuse unsafe/currently changed targets and conflicting creation; regenerate rather than overwriting external work.
5. Apply a one-file text replacement atomically while preserving existing permissions. Create approved directories only as needed. Return before/after hashes and actual changed paths. Keep enough private baseline data for a manual reverse-diff; do not perform automatic rollback.
6. Apply multiple proposals for the same file serially with fresh inspection/drafting/approval after each change. One approval never authorizes a stale second full-file replacement.
7. Keep model analysis/drafting tool-free. Applying a tool plan is writing its approved Markdown, not executing its contents. Retain the existing plan-only guards for any remaining legacy planning path until safely retired with regression evidence.
8. Checks receive a separate, clearly labeled agent-assisted implementation confirmation with no exact-final-diff guarantee. Preserve current check-only intent and scope; do not execute validation commands parsed from untrusted JSON.
9. Persist the user's decision before mutation when possible and record actual apply results afterward. Persistence failure before apply blocks the write; failure after apply must say the file changed but the result could not be saved.

## Acceptance criteria / tests

- [ ] Approve applies exactly the displayed content; decline/cancel leaves targets unchanged.
- [ ] Diff is complete for new/existing/unchanged files, Unicode and large allowed content; missing diff support blocks apply.
- [ ] Stale hashes, symlink/dangling link/hardlink/unsafe parent and creation conflicts fail safely without overwriting unrelated files.
- [ ] Same-file proposals cannot overwrite one another's accepted content.
- [ ] An injected model path/scope cannot escape the selected destination or cause a shell command.
- [ ] Existing file permissions survive replacement; temporary files are private and cleaned up.
- [ ] Tool plans never trigger implementation; checks are separately approved and accurately labeled.
- [ ] Post-write logging failure is reported as a partial workflow, not a clean success.

## Validation

Run proposal/security/pipeline/loader tests, `npm run typecheck`, and `npm run check`. Include an integration fixture that edits the target between preview and apply. Document residual cross-process filesystem race limits; same-process queues are not an OS sandbox.

## Stop boundary

Do not add automatic application/rollback, multi-file product-code patches or intervention effectiveness claims. Hand task 12 the structured apply-result/decision events.
