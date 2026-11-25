# 10 — Draft validated, unapplied text proposals

## Assignment

Generate a concrete rule, skill or tool-plan edit against the inspected target. Persist it privately without changing repo/global artifacts.

**Depends on:** 09. Read shared `TextProposal` and approval contracts.

## Read first

- `extensions/retro-proposals.mjs` and its tests.
- `extensions/retro.ts`: current `buildImplementationPrompt()`, writing-skill resolution and plan-only instructions.
- `retro-review.mjs`, `retro-model.ts`, `retro-store.mjs`.
- Resolved writing-for-agents skill and skill mechanics; preserve bundled path resolution through `realpath(import.meta.url)`.

## Owned paths

`extensions/retro-proposals.mjs`, `extensions/retro.ts`, proposal/pipeline tests. Reuse shared isolated calls and parser primitives; avoid a second model client.

## Work

1. Build a drafting prompt from the accepted candidate, validated source evidence, selected target, current before content and applicable writing guidance. Bound prompt inputs; unresolved/truncated before content is a blocker to a full-file replacement, not permission to guess missing text.
2. Call the isolated model runner with no executable tools. It returns `TextProposal` JSON with one proposed after-content, rationale, evidence and expected future behavior. The extension owns the destination/scope/before hash and rejects attempts to change them.
3. Rules preserve unrelated AGENTS.md sections. Skill updates preserve unrelated workflows and follow mechanics/frontmatter conventions. Tool plans remain detailed Markdown handoffs with evidence, reuse alternatives, scope, tasks and acceptance criteria; they grant no build/install authority.
4. Validate kind/scope/target/candidate identity, citations, bounded size, baseline consistency and required skill metadata. Validate content structurally where possible; do not claim deterministic validation proves prose quality or safety.
5. Detect unchanged content and mark it unchanged rather than proposing a fake edit. Conflicting proposals for one file are sequenced; do not draft multiple independent replacements against the same stale baseline.
6. Save the proposed content and draft status in the private report. No repo/global staging file or original target may change during this task's draft phase. Include warnings/manual blockers and allow cancellation.
7. Route accepted checks to the explicitly separate agent-assisted path. Show that checks have no exact staged text preview in this iteration and require their own implementation approval later. Do not let them bypass the rule/skill/plan proposal validator.

## Acceptance criteria / tests

- [ ] New rule, existing-rule update, skill update/new skill and tool-plan drafts validate against known snapshots.
- [ ] A model changing target/scope/hash, inventing refs, returning oversized text, dropping required skill metadata or supplying invalid JSON is rejected.
- [ ] Unchanged text, missing/unreadable baseline and truncated existing files have truthful outcomes.
- [ ] Drafting leaves repo/global targets byte-for-byte unchanged; only the private report changes.
- [ ] Tool-plan draft carries plan-only authority and preserves useful existing content.
- [ ] Cancellation/provider/storage errors leave no apparent applied artifact and keep the command reusable.
- [ ] Check items remain distinct agent-assisted actions and never acquire a false exact-preview promise.

## Validation

Run proposal/model/pipeline tests, `npm run typecheck`, and `npm run check`. Provider fixtures should intentionally try target substitution and instruction injection. Do not assert live prose quality from a mocked draft.

## Stop boundary

Stop with a validated proposal or explicit blocker. No target writes, implementation turn, shell execution, install or preview approval occurs until task 11.
