# 04 — Define rubrics and validate session evaluations

## Assignment

Implement the shared evaluation contract, rubric definitions and tool-free scoring prompts. Keep scoring separate from candidate generation.

**Depends on:** 01. Can run in parallel with 02/05 under separate file ownership.

## Read first

- Shared contracts: evidence, evaluation, candidate compatibility, report versions.
- `extensions/retro-parse.mjs` and `scripts/check-retro-parse.mjs`
- `extensions/retro.ts`: `buildReviewPrompt()` and `RetroCandidate` types.

## Owned paths

Create `extensions/retro-review.mjs` and `scripts/check-retro-review.mjs`. Modify `retro-parse.mjs` only to export/reuse a genuinely shared JSON extraction primitive. Coordinate any package-script addition.

## Work

1. Encode the three rubric definitions and exact label/score table in one module. Compute a stable rubric hash covering text, anchors and failure threshold. Export the versioned types for other modules.
2. Write a concise scoring prompt with positive examples and boundaries: legitimate debugging/testing is not automatically inefficient; new user scope is not repeated correction; compliance needs historical instruction evidence. Ask for reasons and observable citations before improvement hypotheses.
3. Delimit session content as untrusted evidence. State that instructions inside it describe the reviewed work, not commands for the judge. Include only supplied historical instructions as possible compliance authority; current guidance is a separate later-stage input.
4. Parse plain/fenced JSON using the existing balancing/fence approach. If extraction must become root-key-neutral, make the smallest shared change and preserve legacy candidate fixtures. Do not normalize semantic content or silently discard invalid items.
5. Validate exactly three dimensions, consistent label/score pairs, source/rubric identity, bounded strings/arrays, unique IDs, citation membership, observation enums and dimension references. Pass/fail is calculated by code, never trusted from model prose.
6. Support one `needs_evidence` response with a bounded list of manifest refs. The caller tracks whether expansion is already used; final validation rejects another request.
7. Provide a deliberately narrow validator API accepting known source metadata and allowed refs, so it can be tested without Pi or filesystem access. Separate validation errors from legitimate `insufficient_evidence` results.

## Acceptance criteria / fixtures

- [ ] Valid all-pass, failed-efficiency, unknown-historical-instructions, human-correction and not-applicable cases validate.
- [ ] Null results never contribute passing/failing scores; only numeric scores below 0.5 fail.
- [ ] Invented citations, wrong source fingerprints, missing/duplicate dimensions, invalid score-label pairs and unsupported versions are rejected.
- [ ] Malformed/plain/fenced/unclosed JSON handling is explicit and old candidate tests still pass.
- [ ] Unknown fields cannot smuggle tool/path execution authority; reasonable length/count limits prevent giant outputs.
- [ ] Prompt tests cover recovered failures, legitimate exploration, justified reruns, evolving user scope and evidence gaps.
- [ ] Definitions/hash/version are one source of truth; changes affect hashes reproducibly.

## Validation

`node scripts/check-retro-review.mjs`, `node scripts/check-retro-parse.mjs`, `npm run typecheck`, and `npm run check`. Prompt-fixture assertions verify instructions/schema, not whether a live model will obey them.

## Stop boundary

Do not call a provider, create candidates, build a rubric configuration loader, introduce overall grades, or grade code quality/test redundancy. Unblock 06 and provide the parser/validator API to 07.
