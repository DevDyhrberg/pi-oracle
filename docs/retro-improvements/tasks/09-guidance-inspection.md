# 09 — Inspect relevant existing guidance before drafting

## Assignment

Collect bounded current guidance and let users choose an existing target when appropriate. Do not draft or write proposals yet.

**Depends on:** 08. Read shared contracts on guidance provenance and trusted paths.

## Read first

- `extensions/retro.ts`: `findWritingForAgents()`, resource/path handling, destination selection and scope picker.
- Installed `ctx.getSystemPromptOptions()`, command/resource provenance APIs and skill metadata types.
- Existing bundled `skills/writing-for-agents/SKILL.md` and `SKILL-MECHANICS.md` (read-only).
- `retro-evidence.mjs`, `retro-store.mjs` and source instruction provenance.

## Owned paths

Create `extensions/retro-proposals.mjs` and `scripts/check-retro-proposals.mjs`. Integrate target inspection/selection in `retro.ts` only after candidate acceptance. Add the deterministic test script to `check`.

## Work

1. Build a bounded inventory from trusted known repo/global instruction locations and current Pi resource provenance. Reuse loaded metadata instead of recursively crawling home or searching unrelated repositories. Initial cap: 100 inventory entries and 32 KiB inspected guidance content per proposal; disclose omissions.
2. Select relevant rule/skill files using candidate topic plus known inventory metadata. Allow the user to choose an existing inventoried skill or explicitly create the candidate slug. Do not always force a new skill directory.
3. Canonicalize read paths and retain source scope/origin. Known packaged or symlinked resource roots can be inspected read-only; do not turn that into write-through-symlink permission. An unsupported writable packaged target becomes an adoption/manual-edit blocker.
4. Read current AGENTS.md, selected skill, relevant package scripts, and an existing tool plan where applicable. Capture bytes/hash and truncation flags. Treat missing/unreadable/oversized files as explicit facts. Exclude secrets and unrelated configuration.
5. Keep historical applicability separate: an instruction read now cannot retroactively make a past run noncompliant. Use historical instruction evidence only when verifiable. Current guidance informs whether to update, fix a trigger, use a check, or skip as already covered.
6. Preserve explicit repo/global scope approval. A candidate/model-supplied path is never authorization to read arbitrary files or choose a global write target. Validate path containment and inventory membership in code.
7. Save the inspected snapshots/provenance in the private report with bounded content. Present an already-covered/manual-review result when appropriate instead of duplicating guidance.

## Acceptance criteria / tests

- [ ] An existing relevant skill can be selected for update rather than creating a duplicate slug.
- [ ] Existing equivalent guidance can result in skip/trigger-fix/manual-review instead of another rule.
- [ ] Today's contents are labeled current inspection; unknown historic instructions stay unknown.
- [ ] Global targets require explicit global selection, and untrusted/foreign paths cannot enter the inventory.
- [ ] Symlinked known resources are inspectable read-only, but writes remain blocked.
- [ ] Inventory/content caps, unreadable files, malformed metadata, missing skills and same-name resources have truthful behavior.
- [ ] No home crawl, secret-file ingestion, external request or artifact mutation occurs during inspection.

## Validation

Run proposal-inventory tests, pipeline/loader tests, `npm run typecheck`, and `npm run check`. Use synthetic project/global/package resource trees. Assert exact files read and zero writes outside the private report store.

## Stop boundary

Do not add a filesystem-search model tool, edit bundled writing skills, draft content, or apply fixes. Hand task 10 the validated target and captured before hash/content.
