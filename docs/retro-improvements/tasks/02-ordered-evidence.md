# 02 — Preserve ordered execution evidence

## Assignment

Implement a read-only session-to-timeline extractor. Keep the existing `/retro` flow active until task 07 integrates the new pipeline.

**Depends on:** 01. Read the shared README/contracts.

## Read first

- `extensions/retro.ts`: `messageText`, Retro-marker helpers, digest ingestion, JSONL reader.
- `scripts/check-extension-load.mjs`: digest/exclusion fixtures.
- Installed Pi `docs/session-format.md`, `docs/message-types.md`, public exports, and session-manager declarations.

## Owned paths

Create `extensions/retro-evidence.mjs` and `scripts/check-retro-evidence.mjs`. Add its test to `package.json` when integrated. Avoid changing command orchestration.

## Work

1. Implement extraction from both captured current-branch entries and streamed JSONL. Return `SourceSnapshot` and ordered `EvidenceEvent` records as defined in contracts.
2. Preserve entry IDs/physical lines, assistant block indices, timestamps, call IDs, tool names, arguments, results and error flags. Match calls/results by ID. Represent absent results and bounded nested metadata honestly.
3. Reuse public, in-memory Pi branch/projection helpers if they are safe and exported. Test that they do not write source files. Do not use disk-opening session APIs that can migrate/rewrite files. Use a short explicit branch walk only where existing helpers cannot preserve the required raw execution history.
4. Respect the selected branch. Current input uses its captured leaf. External JSONL uses its most recent persisted branch, not concatenated sibling branches. Legacy/headerless sessions use documented linear fallback. Detect broken parents/cycles and return warnings.
5. Exclude Retro's own review, implementation/planning messages and custom report entries, while allowing subsequent normal user work. Reuse the existing marker logic, extending it for new custom types. Do not remove ordinary work merely because a user discusses Retro.
6. Keep instruction provenance separate from execution. Retain historical instruction references when available; label today's guidance as unknown at this stage. Respect context-edited/omitted outgoing text and represent the omission rather than resurrecting it.
7. Freeze a cutoff before analysis, derive the source fingerprint from analysis-relevant captured data, and assign stable refs. File appends after the cutoff must not become accidental review input. Fingerprint changes must reflect actual branch/content changes, not Retro UI/report entries.
8. Exclude thinking/signatures/base64 images. Apply the shared known-credential/secret-file redaction policy before outgoing excerpts or report persistence, preserving locators and explicit gaps. Test known secret fixtures without claiming universal secret detection. Treat malformed messages and unknown future entry kinds as warned gaps, not crashes or fabricated evidence. Keep extraction memory bounded by useful normalized data; do not accumulate giant unused outputs.

## Acceptance criteria / fixtures

- [ ] A stale-instruction → failed command → workaround → successful conclusion fixture retains all four facts in sequence and links the correct call/result.
- [ ] Parallel same-name calls with out-of-order results remain correctly correlated.
- [ ] Forked/sibling paths do not merge; cyclic/orphan parents produce incomplete-source warnings.
- [ ] Current-branch and equivalent file input produce equivalent normalized evidence.
- [ ] Legacy lines, malformed JSON, unknown blocks, compaction, context edits and missing tool results have explicit behavior.
- [ ] Nested calls retain available metadata and disclose missing output/incomplete records; known credential/secret-file fixtures are redacted before outgoing/persisted evidence.
- [ ] Prior Retro work is excluded, later normal work survives, and source files are byte-for-byte unchanged.
- [ ] Same snapshot yields stable refs/fingerprint; changed branch/content changes identity; later Retro-only entries do not.

## Validation

`node scripts/check-retro-evidence.mjs`, `npm run typecheck`, and `npm run check`. Use temporary synthetic session files only. Record any unresolved legacy semantics rather than guessing.

## Stop boundary

Do not implement budget selection, model calls, scoring, new UI, or storage. Task 03 owns evidence selection and expansion; task 07 owns replacing the old digest path.
