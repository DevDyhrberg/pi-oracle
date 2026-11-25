# 05 — Run isolated, bounded configured-model requests

## Assignment

Implement the small model-call boundary reused by scoring, synthesis, proposal drafting and follow-up. It must not inherit the live conversation or expose executable tools.

**Depends on:** 01. Read shared README/contracts.

## Read first

- Installed Pi extension docs: registry calls, command contexts, cancellation and UI modes.
- Installed `dist/core/model-registry.d.ts` and the Pi model/message option types it references.
- Installed `examples/extensions/summarize.ts` in full.
- `extensions/retro.ts`: `runRetroTurn()` and existing lifecycle cleanup.
- `scripts/check-extension-load.mjs`: loader-backed test pattern.

## Owned paths

Create `extensions/retro-model.ts` and `scripts/check-retro-model.mjs`. Do not rewrite the existing implementation-turn runner.

## Work

1. Use `ctx.modelRegistry.streamSimple()` with the active configured chat model and a newly constructed, minimal system/user context. Verify installed option types/public exports. Prefer provider-neutral streaming over hardcoded provider options or credentials.
2. Supply no tool declarations, live-session messages, full current system prompt, historical thinking or unrelated context. A returned tool call is unsupported output, not permission to execute it. Keep the current session model/tool configuration unchanged.
3. Accept an explicit caller `AbortSignal` and a deadline; idle command `ctx.signal` is not sufficient. Default deadline: 120 seconds per request, with a bounded constructor/test override. Relay abort to the provider and stop waiting on deadline/abort even if a provider ignores its signal. Ignore late results safely.
4. Bound generated output (default 8,000 output tokens where supported and 96 KiB collected text). Stop/error on output limit, `length`, `error`, `aborted`, deferred/unsupported completion, unexpected tools or empty text. Do not silently treat partial JSON as success.
5. Return text plus actual available model identity, usage and stop status to callers. Distinguish requested/actual/unknown identities; never invent pricing, tokens or a routed physical model.
6. Missing model/auth and unsupported direct-registry APIs are actionable errors. Use configured auth resolution; do not print secrets, switch providers, spawn another Pi process, or fallback to the live conversation.
7. Make the caller own progress/cancellation UI and workflow serialization. Export only the small call boundary needed by real callers; avoid a general agent-runner abstraction. Ensure timer/listener cleanup on all paths.

## Acceptance criteria / tests

- [ ] A provider spy sees exactly the supplied minimal context and no tools/live conversation.
- [ ] Current model, active tool set and source session contents remain unchanged.
- [ ] Success returns bounded text/usage; missing model/auth and provider errors are distinguishable.
- [ ] Abort before start, mid-stream abort, deadline, ignored abort and late provider resolution settle safely without unhandled rejection.
- [ ] Empty output, output overflow, length termination, returned tool calls and deferred results cannot masquerade as valid completion.
- [ ] Repeated calls do not leak timers/listeners; secrets do not appear in surfaced errors.

## Validation

Run `node scripts/check-retro-model.mjs`, `npm run typecheck`, and `npm run check`. Inject a fake configured registry/stream for deterministic tests. A live paid model check is optional and requires user approval; record it separately.

## Stop boundary

No candidate parsing, retry loop, new provider registration, model picker, child agent framework or command UI. Task 07 owns the cancellable progress dialog and integration.
