# 15 — Verify the full loop and document rollout

## Assignment

Validate the integrated manual loop, fix only demonstrated integration defects, and write user-facing adoption/recovery documentation. Complete delivery Gate C.

**Depends on:** 14 and reviewed completion receipts for every preceding task.

## Read first

- Shared README/contracts and all completed task receipts.
- `package.json`, every extension module and affected test script.
- Installed Pi package-loading/reload guidance relevant to the final package.

## Owned paths

Affected deterministic tests, a new root `README.md`, and narrow integration fixes justified by failures. Update this plan's queue/status notes only from actual evidence. Avoid a broad cleanup/refactor pass.

## Work

1. Run clean-install validation with the documented development dependency setup. Confirm Pi entry points, peer dependencies and bundled writing-skill resolution work without duplicate global extension copies.
2. Add a full synthetic scenario: three independent sessions hide recovered setup failures → each is scored → one grouped candidate cites all three → an existing skill is inspected → proposed text is previewed → user approves → file changes exactly → intervention is stored → later exposed applicable sessions are evaluated → follow-up reports promising/recurring/mixed truthfully.
3. Add complementary failure paths: partial/malformed source, foreign citations, missing historical instructions, provider cancellation/timeout, invalid draft, stale target, unsafe filesystem path, permission/storage failure, unknown exposure, duplicate session/fork evidence and incompatible scoring cohorts.
4. Re-run every original lifecycle/guard/history scenario. Explain intentionally changed expectations (for example isolated model requests replacing injected review turns); keep the original security/data-loss property covered. Remove obsolete bucket-digest/review parsing code only after all replacement behavior is covered and no callers remain.
5. Inspect prompt/citation behavior manually with a small approved fixture set. If authorized to use a live model, record model/provider/version and human-reviewed false positives/negatives. Do not make live-model assertions part of deterministic CI or promise accuracy from mocks. If no live check is authorized, list it as an explicit release limitation.
6. Verify model-call/input/output bounds, cancellation responsiveness, local report permissions and no unexpected full-transcript copies. Report actual measured behavior separately from configured limits; avoid performance claims without measurements.
7. Write root README usage for review/verify, score meanings, evidence/unknown semantics, local storage/privacy and configured-provider transmission, approval scopes, staged-vs-agent-assisted checks, plan-only actions, caching/version limits, errors and manual recovery. Include installation/reload commands verified against the actual package.
8. Document a reversible rollout: back up existing guidance, enable the new version through normal Pi package loading, try synthetic/approved sessions first, review scores before applying, and keep manual before/after recovery instructions. Do not change user settings or install the package as part of tests. Rolling back the extension does not automatically reverse previously approved guidance edits.
9. State remaining blockers/risks plainly: model judgment calibration, unknown historical exposure, unsupported modes/APIs, source-retention limits and cross-process filesystem races. Mark release gates passed only from demonstrated evidence.

## Acceptance criteria

- [ ] Clean install, `npm run typecheck`, `npm run check` and extension load complete with no new errors/warnings.
- [ ] Full-loop synthetic scenario and adversarial/partial/error scenarios pass.
- [ ] Original safety properties remain covered; dead replaced code is removed only with evidence.
- [ ] TUI review/preview/verify are manually checked; RPC support or limitations are explicit.
- [ ] Documentation accurately distinguishes scored, proposed, applied, plan-only, verified-command and observed-effectiveness states.
- [ ] Privacy/model transmission and the limits of exact preview for checks are visible to users.
- [ ] No automatic execution/application/rollback, new runtime service or unrelated code change appears.
- [ ] All unverified impact/accuracy/performance claims are labeled as limitations or follow-up work.

## Validation

Run all deterministic scripts through `npm run check`, `npm run typecheck`, clean-install/package-load checks, Markdown/link validation, and the recorded manual walkthrough. Review the final diff (or explicit changed-file comparisons in a non-Git checkout) for unintended modifications and sensitive fixture data.

## Stop boundary

Finish with a release-readiness report: gates passed, gates blocked, exact validation evidence, remaining risks and manual rollout/recovery steps. Do not deploy, publish, install globally or start a background grading job without separate user authorization.
