# 03 — Select bounded evidence without destroying sequence

## Assignment

Build the model-facing evidence bundle and safe, reference-only expansion on top of task 02's timeline.

**Depends on:** 02. Read the shared README/contracts and 02's handoff.

## Read first

- `extensions/retro-evidence.mjs`, `scripts/check-retro-evidence.mjs`
- Existing `buildDigests()` in `extensions/retro.ts` for the behavior being replaced later.

## Owned paths

`extensions/retro-evidence.mjs`, `scripts/check-retro-evidence.mjs`. No command integration yet.

## Work

1. Implement deterministic selection with `selectionVersion`. Include original task context, user corrections, representative error/recovery neighborhoods and the final outcome where available. Preserve source chronology and complete event records, not bucket ordering.
2. Enforce the contract's initial 12,000-character evidence budget. Bound per-event arguments/output and include per-event truncation flags. Budget metadata/manifests separately with a fixed small bound and report their own omissions. Verify the complete serialized request can fit its eventual model context; do not equate characters with exact tokens.
3. Emit omitted-event/character counts and source warnings. Missing outcome or incomplete recovery is explicit. An exceptionally large event becomes a valid bounded excerpt rather than preventing every other fact from fitting.
4. Build a bounded `availableRefs` manifest of extension-known windows around retained anchors. Keep any larger index extension-local. A model can ask for known refs only; no free-text filename, glob, line-command or shell expansion is accepted.
5. Resolve at most one expansion, adding up to 12,000 evidence characters and keeping the total at 24,000. Preserve original context needed by expanded windows. Reject foreign-source refs, invalid locators and refs omitted from the offered manifest.
6. Verify snapshot fingerprint/cutoff when rereading. Changed/truncated files or missing sources require a fresh snapshot or explicit failure. Never substitute current content for the cited historical record.
7. Provide a citation resolver used by validation/UI. Distinguish addressable source evidence from excerpts actually supplied to a judge: final judgments may cite only evidence supplied in that request or its permitted expansion.

## Acceptance criteria / fixtures

- [ ] The failure/recovery example remains understandable within budget even when large successful outputs surround it.
- [ ] Original request, final result and late corrections are not systematically lost to early error volume.
- [ ] Serialized bundles remain valid at exact limits, with Unicode, giant arguments, many calls, empty input and tiny test budgets.
- [ ] Omission counts/truncation flags are accurate; deterministic identical input yields identical selection.
- [ ] An expansion stays inside one source and the declared total budget; a second expansion is rejected.
- [ ] Unknown/foreign refs, path traversal strings, changed source files and unavailable source paths fail safely.
- [ ] Resolver output identifies exact source entry/block/line and never reads a model-selected arbitrary path.

## Validation

`node scripts/check-retro-evidence.mjs`, `npm run typecheck`, and `npm run check`. Include assertions on serialized size, not just pre-serialization text lengths. Use fixed fixtures; no live model required.

## Stop boundary

Do not add full-transcript upload, new file-reading tools, automatic model retry loops, source-storage duplication or a selection UI. Task 04 validates judge evidence requests; task 07 orchestrates the one permitted expansion.
