# 08 — Synthesize provenance-backed root-cause candidates

## Assignment

Turn scored observations into grouped suggestions and reconnect the existing candidate actions. Complete delivery Gate A.

**Depends on:** 07. Read shared README/contracts and 07's integration handoff.

## Read first

- `extensions/retro.ts`: candidate type, review prompt, picker, destination resolution and guarded implementation turns.
- `extensions/retro-parse.mjs`, `extensions/retro-ui.mjs`, their tests.
- `extensions/retro-review.mjs`, `retro-model.ts`, `retro-store.mjs`.

## Owned paths

`extensions/retro-parse.mjs`, `extensions/retro-ui.mjs`, `extensions/retro.ts`, parser/pipeline/loader test scripts. Keep candidate synthesis prompt beside the other review prompts unless a real shared boundary warrants another module.

## Work

1. Extend candidate parsing with the v2 provenance contract while preserving v1 parsing for historical display/tests. Consolidate duplicate candidate types using the parser's exported JSDoc type.
2. Feed only validated observations attached to failed dimensions into one isolated synthesis request. Include source/family provenance, not every full transcript again. Bound aggregate input to 24,000 characters; if supporting observations exceed it, disclose deterministic selection/omissions. Empty failed evidence yields no synthesis call/candidates.
3. Ask for shared causes, evidence, uncertainty and the smallest preventive remedy. Distinguish stale instructions, missed triggers, missing configuration/checks and legitimate exploration. Reuse the existing category/implementation matrix; no skill/rule workaround for a mechanical check.
4. Validate every observation/evidence ref against the supplied failed inputs. Compute distinct-session/family recurrence in code, deduplicating verifiable copied fork evidence. Reject invented counts and orphan provenance. Label isolated findings; allow a single safety finding without claiming recurrence.
5. Rank by observed impact/severity/independent recurrence. Display the source sessions, root-cause hypothesis, expected future behavior, evidence access and limitations. Offer inspection of bounded cited excerpts/locators before acceptance, using existing dialogs/rendering rather than a new dashboard.
6. Reconnect the existing action picker and explicit repo/global scope selection. Only new provenance-valid candidates may execute. Keep plan-first separation, plan-only tool guards, safe destinations and history logging. At this gate, clearly identify implementation as the existing agent-assisted flow, not an exact preapproved diff.
7. Save all candidates and accept/skip/cancel decisions in the report, including empty findings and skipped suggestions. A declined item is not a failed intervention. Keep the review/scoring output excluded from later session analysis.

## Acceptance criteria / scenarios

- [ ] Three independent sessions with the same failure produce a grouped, cited finding with counts derived by code.
- [ ] Repeated scoring/cached reports/copied fork history do not manufacture independent recurrence.
- [ ] Different causes with similar wording remain distinguishable; an uncertain cause is labeled a hypothesis.
- [ ] Passing/null dimensions cannot seed a failure suggestion; no findings is a valid outcome.
- [ ] v1 remains displayable, but the new execution path refuses candidates lacking v2 provenance.
- [ ] Existing checks/rules/skills/tool-plan action semantics, cancellation and explicit global approval remain intact.
- [ ] Every implemented or skipped candidate can be traced from report → observation → supplied source evidence.
- [ ] No unsupported elapsed-time/cost-savings claim is produced from tool counts.

## Validation

Run parser/action/format tests, pipeline and loader scenarios, `npm run typecheck`, and `npm run check`. Add rejected foreign-ref/invalid-matrix fixtures and successful empty/safety/grouped cases. Gate A manual check uses synthetic/local approved sessions only; live-model quality remains a separate verification item.

## Stop boundary

Do not crawl skills, preview/apply generated full-file replacements, or claim later effectiveness. Existing implementation is deliberately retained until 09–12; document its limits honestly.
