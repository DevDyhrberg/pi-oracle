# 15 — Verify the Gates A/B release and document rollout

**Status: Complete under revised scope.** See the [completion receipt](../README.md#task-15-completion-receipt). Verified historical exposure and Gate C closure moved to [Task 16](16-verified-exposure.md). This is not a release or deployment authorization.

## Assignment

Validate the integrated review-to-apply workflow on the supported host, fix only demonstrated integration defects, and document adoption and recovery. Confirm follow-up reports unknown when exposure cannot be verified.

**Depends on:** 14 and reviewed completion receipts for every preceding task.

## Read first

- Shared README/contracts and all completed task receipts.
- `package.json`, every extension module and affected test script.
- Installed Pi package-loading/reload guidance relevant to the final package.

## Owned paths

Affected deterministic tests, a new root `README.md`, and narrow integration fixes justified by failures. Update this plan's queue/status notes only from actual evidence. Avoid a broad cleanup/refactor pass.

## Work

1. Run clean-install validation with the documented development dependency setup. Confirm Pi entry points, peer dependencies and bundled writing-skill resolution work without duplicate global extension copies.
2. Exercise three independent synthetic sessions scored into one grouped candidate. Inspect an existing skill, preview the proposal, confirm decline leaves it unchanged, and confirm approval writes the exact staged bytes and stores the intervention. Check follow-up cancellation and unknown exposure separately; verified follow-up is Task 16.
3. Add complementary failure paths: partial/malformed source, foreign citations, missing historical instructions, provider cancellation/timeout, invalid draft, stale target, unsafe filesystem path, permission/storage failure, unknown exposure, duplicate session/fork evidence and incompatible scoring cohorts.
4. Re-run every original lifecycle/guard/history scenario. Explain intentionally changed expectations (for example isolated model requests replacing injected review turns); keep the original security/data-loss property covered. Remove obsolete bucket-digest/review parsing code only after all replacement behavior is covered and no callers remain.
5. Inspect prompt/citation behavior manually with a small approved fixture set. If authorized to use a live model, record model/provider/version and human-reviewed false positives/negatives. Do not make live-model assertions part of deterministic CI or promise accuracy from mocks. If no live check is authorized, list it as an explicit release limitation.
6. Verify model-call/input/output bounds, cancellation responsiveness, local report permissions and no unexpected full-transcript copies. Report actual measured behavior separately from configured limits; avoid performance claims without measurements.
7. Write root README usage for review/verify, score meanings, evidence/unknown semantics, local storage/privacy and configured-provider transmission, approval scopes, staged-vs-agent-assisted checks, plan-only actions, caching/version limits, errors and manual recovery. Include installation/reload commands verified against the actual package.
8. Document a reversible rollout: back up existing guidance, enable the new version through normal Pi package loading, try synthetic/approved sessions first, review scores before applying, and keep manual before/after recovery instructions. Do not change user settings or install the package as part of tests. Rolling back the extension does not automatically reverse previously approved guidance edits.
9. State remaining blockers/risks plainly: model judgment calibration, unknown historical exposure, unsupported modes/APIs, source-retention limits and cross-process filesystem races. Mark release gates passed only from demonstrated evidence.

## Acceptance criteria

- Clean dependency install, typecheck, deterministic checks, and installed-Pi package loading pass; record any warnings.
- Integrated review-to-apply and adversarial/partial/error scenarios pass.
- Original safety properties remain covered; dead replaced code is removed only with evidence.
- TUI review, preview, and unknown-exposure follow-up are manually checked; RPC limitations are explicit.
- Documentation accurately distinguishes scored, proposed, applied, plan-only, verified-command and observed-effectiveness states.
- Privacy/model transmission and the limits of exact preview for checks are visible to users.
- No automatic execution/application/rollback, new runtime service or unrelated code change appears.
- All unverified impact/accuracy/performance claims are labeled as limitations or follow-up work.

## Validation

Run all deterministic scripts through `npm run check`, `npm run typecheck`, clean-install/package-load checks, Markdown/link validation, and the recorded manual walkthrough. Review the final diff (or explicit changed-file comparisons in a non-Git checkout) for unintended modifications and sensitive fixture data.

## Stop boundary

Finish with a release-readiness report: gates passed, gates blocked, exact validation evidence, remaining risks and manual rollout/recovery steps. Do not deploy, publish, install globally or start a background grading job without separate user authorization.
