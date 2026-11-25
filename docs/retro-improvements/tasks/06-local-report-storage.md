# 06 — Persist private, versioned run reports

## Assignment

Implement the local report store and evaluation reuse lookup. No command UI or implementation outcomes yet.

**Depends on:** 04. Evidence/model modules can still be in progress; use synthetic contract fixtures.

## Read first

- Shared contracts: source identity, `RunReport`, storage, caching and privacy.
- `extensions/retro-review.mjs`
- `extensions/retro.ts`: `agentDir()`, `safePlanPath()`, `appendHistory()` and file-content helpers.
- `scripts/check-extension-load.mjs`: symlink/hardlink/history-error tests.

## Owned paths

Create `extensions/retro-store.mjs` and `scripts/check-retro-store.mjs`. Reuse or move an existing path-safety primitive only when both current callers and the new store can share it without behavior drift. Do not duplicate path safety silently.

## Work

1. Resolve the agent directory with current `PI_CODING_AGENT_DIR` semantics. Canonicalize the project root and derive the store key from its SHA-256, rather than unsafe repo-name interpolation.
2. Create run directories/reports with extension-generated UUIDs, restrictive POSIX permissions and supported schema versions. Store references, validated evaluations, bounded cited excerpts, decisions and placeholders for later outcomes—not raw transcripts.
3. Write reports atomically using a same-directory temporary file, exclusive creation where appropriate, and safe rename/replacement. Refuse symlink/hardlink report destinations and unsafe ancestors. Clean up temporary files after errors.
4. Serialize same-run updates within the process and preserve unrelated runs. Do not introduce a global mutable index or imply atomic rename solves multi-process read/modify/write races.
5. Read reports with bounded file size and structural/version validation. Corrupt and unsupported reports produce warnings and are never executable input. Preserve valid older reports unchanged.
6. Implement lookup of reusable complete evaluations by the exact cache key in contracts. New runs reference their source evaluation; re-grading a session never adds another independent session. Unknown effective model identity or mismatched evidence/rubric/prompt/selection inputs disables reuse.
7. Expose save/read/list APIs sufficient for 07 and later intervention/follow-up work. Keep output/logs free of credentials. Document that local report storage does not mean local model inference.

## Acceptance criteria / tests

- [ ] Store location honors custom agent directories and isolates different canonical projects with identical names.
- [ ] A completed evaluation round-trips with its citations, limitations, versions and identity intact.
- [ ] Interrupted/failed writes leave either the prior valid report or no new report, never truncated JSON.
- [ ] Symlink file/parent, dangling link, hardlink, conflicting creation and unwritable-directory cases fail safely.
- [ ] Modes are restrictive on POSIX; permission limitations are explicit elsewhere.
- [ ] Corrupt/oversized/future-version files cannot enter an executable workflow.
- [ ] Exact cache keys reuse valid scores; any relevant changed input prevents reuse; no session count inflation occurs.
- [ ] No full source transcript or raw credential fixture is persisted accidentally.

## Validation

`node scripts/check-retro-store.mjs`, `npm run typecheck`, and `npm run check`. Use temporary roots and synthetic reports; never write into the user's real agent history.

## Stop boundary

Do not migrate Markdown history, create a database/cache daemon, implement intervention/follow-up interpretation, or change `/retro`. Task 07 must stop before applying if the report cannot be saved; return enough error detail to support that gate.
