# 01 — Establish executable validation

## Assignment

Create a reliable typecheck and record the current deterministic regression baseline. Do not implement new Retro behavior.

**Dependencies:** none. Read [../README.md](../README.md) and [../contracts.md](../contracts.md).

## Read first

- `package.json`
- `extensions/retro.ts`, `extensions/retro-parse.mjs`, `extensions/retro-ui.mjs`
- `scripts/check-retro-parse.mjs`, `scripts/check-extension-load.mjs`
- Installed Pi extension/package docs and types; the loader import used by the current test.

## Owned paths

`package.json`; a lockfile if development tooling installation requires one; minimal typecheck configuration or a small `scripts/typecheck.mjs` only if required; existing extension files only for genuine type errors exposed by this task.

## Work

1. Run the existing `npm run check` and save its results in the handoff. Classify any failures before changing code.
2. Add `npm run typecheck` covering the executable extension TypeScript and its imported `.mjs` modules with `allowJs`/`checkJs`, Node types, and no emitted output. Start with a script-only compiler invocation; introduce a config only if needed to keep the command readable/correct.
3. Inspect available compiler/development tooling. If absent, use local development dependencies (`typescript`, `@types/node`), retaining host packages as peer dependencies. Do not depend on a global `tsc`, use a downloading `npx` command, bundle Pi runtime packages, or install a second extension copy. Ensure type resolution uses actual public host types rather than `any` stubs.
4. Fix only type errors necessary to establish this baseline. Keep runtime behavior unchanged. Prefer inferred/imported JSDoc types over duplicate declarations.
5. Keep `check` deterministic and offline. Future task scripts must be easy to append to it. Do not require paid model calls or access to real session history.
6. If a harness export cannot be resolved, report its actual installed version/API and the smallest required compatibility decision. Do not silence it with blanket ignores or `skip` tests.

## Acceptance criteria

- [ ] A clean local setup can run the documented install command, `npm run typecheck`, and `npm run check` without global compiler assumptions.
- [ ] Typecheck includes `retro.ts` and imported JavaScript contracts; an intentional temporary incompatible field is caught, then removed.
- [ ] Existing parser/action fixtures and every current lifecycle/guard/history scenario still pass, or an independently demonstrated pre-existing blocker is reported.
- [ ] No new runtime dependency or behavior change is introduced.
- [ ] Host dependencies remain peers; package entry points and bundled-skill resolution remain unchanged.

## Validation

Run `npm run typecheck` and `npm run check`. Inspect package/lockfile changes and confirm no generated build output or local sessions are committed. Include exact command results and tooling versions in the receipt.

## Stop boundary

Stop once the baseline works. Do not extract the digest, introduce rubric/report types, refactor the lifecycle runner, or enlarge the test suite into a new test framework.

## Handoff

Return the completion receipt from the README. Explicitly unblock 02, 04, and 05, and document how later tasks should add their test scripts without conflicting package edits.
