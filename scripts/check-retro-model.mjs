import assert from "node:assert/strict";
import { createJiti } from "jiti";

const { RetroModelError, runRetroModelCall } = await createJiti(import.meta.url).import("../extensions/retro-model.ts");
const model = { provider: "configured-provider", id: "active-model", maxTokens: 12_000, contextWindow: 32_000 };
const usage = { input: 12, output: 7, cacheRead: 0, cacheWrite: 0, totalTokens: 19, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
const response = (overrides = {}) => ({
	role: "assistant", content: [{ type: "text", text: "isolated result" }], provider: "routed-provider", model: "physical-model", responseModel: "reported-alias",
	usage, stopReason: "stop", timestamp: Date.now(), ...overrides,
});
const makeStream = (message, events = [], result = Promise.resolve(message)) => ({
	async *[Symbol.asyncIterator]() { for (const event of events) yield event; },
	result: () => result,
});
const makeContext = (streamFactory, overrides = {}) => {
	const calls = [];
	const registry = {
		hasConfiguredAuth: () => true,
		streamSimple: (selected, context, options) => { calls.push({ selected, context, options }); return streamFactory(selected, context, options); },
		...overrides.registry,
	};
	return { ctx: { model, modelRegistry: registry, ...overrides.ctx }, calls };
};
const rejectsCode = async (promise, code) => {
	await assert.rejects(promise, (error) => error instanceof RetroModelError && error.code === code);
};
async function trackResources(signal, action) {
	let added = 0, removed = 0, cleared = 0;
	const timers = new Set();
	const originalSetTimeout = globalThis.setTimeout, originalClearTimeout = globalThis.clearTimeout;
	const add = signal.addEventListener.bind(signal), remove = signal.removeEventListener.bind(signal);
	globalThis.setTimeout = (callback, delay, ...args) => { const handle = originalSetTimeout(callback, delay, ...args); timers.add(handle); return handle; };
	globalThis.clearTimeout = (handle) => { if (timers.delete(handle)) cleared++; return originalClearTimeout(handle); };
	signal.addEventListener = (...args) => { added++; return add(...args); };
	signal.removeEventListener = (...args) => { removed++; return remove(...args); };
	let value, error;
	try { value = await action(); } catch (caught) { error = caught; }
	finally {
		globalThis.setTimeout = originalSetTimeout; globalThis.clearTimeout = originalClearTimeout;
		signal.addEventListener = add; signal.removeEventListener = remove;
	}
	return { value, error, added, removed, cleared, pendingTimers: timers.size };
}
const assertCleaned = (resources) => {
	assert.equal(resources.added, resources.removed);
	assert.equal(resources.cleared, 1);
	assert.equal(resources.pendingTimers, 0);
};
const input = { systemPrompt: "Only analyze supplied evidence.", userPrompt: "Evaluate this bounded excerpt." };

// The injected stream sees only the new two-message context, no tools or live transcript.
{
	const history = [{ role: "user", content: "must not escape" }];
	const { ctx, calls } = makeContext(() => makeStream(response()), { ctx: { sourceSession: history, activeTools: ["read", "bash"] } });
	const result = await runRetroModelCall(ctx, input);
	assert.equal(calls.length, 1);
	assert.equal(calls[0].selected, model);
	assert.deepEqual(calls[0].context, {
		systemPrompt: input.systemPrompt,
		messages: [{ role: "user", content: input.userPrompt, timestamp: calls[0].context.messages[0].timestamp }],
		tools: [],
	});
	assert.ok(Number.isSafeInteger(calls[0].context.messages[0].timestamp));
	assert.ok(!JSON.stringify(calls[0].context).includes("must not escape"));
	assert.deepEqual(calls[0].options, { signal: calls[0].options.signal, maxTokens: 8_000, cacheRetention: "none", disableContinuation: true });
	assert.ok(calls[0].options.signal instanceof AbortSignal);
	assert.equal(result.text, "isolated result");
	assert.deepEqual(result.requested, { provider: "configured-provider", model: "active-model" });
	assert.deepEqual(result.actual, { provider: "routed-provider", model: "physical-model", responseModel: "reported-alias" });
	assert.equal(result.usage, usage);
	assert.equal(result.stopStatus, "stop");
	assert.deepEqual(history, [{ role: "user", content: "must not escape" }]);
	assert.deepEqual(ctx.activeTools, ["read", "bash"]);
	assert.equal(ctx.sourceSession, history);
	assert.equal(ctx.model, model);
}

// Missing active model, missing auth and missing direct APIs have distinct actionable failures.
{
	const noModel = makeContext(() => { throw new Error("must not stream"); }, { ctx: { model: undefined } });
	await rejectsCode(runRetroModelCall(noModel.ctx, input), "model-unavailable");
	const noAuth = makeContext(() => { throw new Error("must not stream"); }, { registry: { hasConfiguredAuth: () => false } });
	await rejectsCode(runRetroModelCall(noAuth.ctx, input), "auth-unavailable");
	const abortDuringAuthController = new AbortController();
	const abortDuringAuth = makeContext(() => { throw new Error("must not stream after auth abort"); }, {
		registry: { hasConfiguredAuth: () => { abortDuringAuthController.abort(); return true; } },
	});
	await rejectsCode(runRetroModelCall(abortDuringAuth.ctx, { ...input, signal: abortDuringAuthController.signal }), "aborted");
	assert.equal(abortDuringAuth.calls.length, 0);
	const preflightController = new AbortController();
	const preflight = makeContext(() => makeStream(response()), { registry: { hasConfiguredAuth: () => { throw new Error("api_key=fixture-auth-secret"); } } });
	const preflightResources = await trackResources(preflightController.signal, () => runRetroModelCall(preflight.ctx, { ...input, signal: preflightController.signal }));
	assert.equal(preflightResources.error.code, "auth-unavailable");
	assert.ok(!preflightResources.error.message.includes("fixture-auth-secret"));
	assert.equal(preflightResources.added, 0);
	assert.equal(preflightResources.pendingTimers, 0);
	const unsupported = makeContext(() => makeStream(response()), { registry: { streamSimple: undefined } });
	await rejectsCode(runRetroModelCall(unsupported.ctx, input), "unsupported-api");
	const missingLimits = makeContext(() => { throw new Error("must not stream"); }, { ctx: { model: { ...model, maxTokens: undefined } } });
	await rejectsCode(runRetroModelCall(missingLimits.ctx, input), "unsupported-api");
	const conservativeFit = makeContext(() => { throw new Error("must not stream"); }, { ctx: { model: { ...model, contextWindow: 15_000 } } });
	await rejectsCode(runRetroModelCall(conservativeFit.ctx, { ...input, userPrompt: "x".repeat(10_000) }), "output-limit");
	assert.equal(conservativeFit.calls.length, 0);
	const controller = new AbortController(); controller.abort();
	const preAborted = makeContext(() => { throw new Error("must not stream"); });
	await rejectsCode(runRetroModelCall(preAborted.ctx, { ...input, signal: controller.signal }), "aborted");
	assert.equal(preAborted.calls.length, 0);
	const setupAbortController = new AbortController();
	let returnCalls = 0, nextCalls = 0, resultCalls = 0;
	const setupAbort = makeContext(() => {
		setupAbortController.abort();
		return {
			[Symbol.asyncIterator]: () => ({
				next() { nextCalls++; return Promise.resolve({ done: true }); },
				return() { returnCalls++; return Promise.resolve({ done: true }); },
			}),
			result() { resultCalls++; return Promise.resolve(response()); },
		};
	});
	await rejectsCode(runRetroModelCall(setupAbort.ctx, { ...input, signal: setupAbortController.signal }), "aborted");
	assert.equal(returnCalls, 1);
	assert.equal(nextCalls, 0);
	assert.equal(resultCalls, 0);
}

// Provider failure text is deliberately not surfaced; usage and output remain provider-reported.
{
	const failed = response({ stopReason: "error", errorMessage: "Authorization: Bearer fixture-secret" });
	const { ctx } = makeContext(() => makeStream(failed));
	await assert.rejects(runRetroModelCall(ctx, input), (error) => {
		assert.equal(error.code, "provider-error");
		assert.ok(!error.message.includes("fixture-secret"));
		return true;
	});
	const thrown = makeContext(() => { throw new Error("api_key=fixture-secret"); });
	await assert.rejects(runRetroModelCall(thrown.ctx, input), (error) => error.code === "provider-error" && !error.message.includes("fixture-secret"));
}

for (const [name, completion, code] of [
	["length", response({ stopReason: "length" }), "output-limit"],
	["aborted", response({ stopReason: "aborted" }), "aborted"],
	["error", response({ stopReason: "error" }), "provider-error"],
	["deferred", response({ stopReason: "deferred" }), "invalid-completion"],
	["toolUse", response({ stopReason: "toolUse" }), "invalid-completion"],
	["pending", response({ stopReason: "pending" }), "invalid-completion"],
	["unknown-stop", response({ stopReason: "future-status" }), "invalid-completion"],
	["missing-stop", response({ stopReason: undefined }), "invalid-completion"],
	["tool-call", response({ content: [{ type: "toolCall", id: "x", name: "bash", arguments: {} }] }), "invalid-completion"],
	["empty", response({ content: [{ type: "text", text: "  \n" }] }), "invalid-completion"],
	["oversized-final", response({ content: [{ type: "text", text: "x".repeat(96 * 1024 + 1) }] }), "output-limit"],
]) {
	const { ctx } = makeContext(() => makeStream(completion));
	await rejectsCode(runRetroModelCall(ctx, input), code);
}

// Streaming text is stopped at the byte limit; aborts and deadlines settle even when iteration ignores the signal.
{
	const overflow = makeContext(() => makeStream(response(), [{ type: "text_delta", delta: "x".repeat(96 * 1024 + 1) }]));
	await rejectsCode(runRetroModelCall(overflow.ctx, input), "output-limit");

	let finishPending;
	const pending = new Promise((resolve) => { finishPending = resolve; });
	let providerSignal;
	const midAbort = makeContext((_model, _context, options) => {
		providerSignal = options.signal;
		return { [Symbol.asyncIterator]: () => ({ next: () => pending, return: async () => ({ done: true }) }), result: () => Promise.resolve(response()) };
	});
	const controller = new AbortController();
	const abortResources = await trackResources(controller.signal, async () => {
		const call = runRetroModelCall(midAbort.ctx, { ...input, signal: controller.signal });
		controller.abort();
		return call;
	});
	assert.equal(abortResources.error.code, "aborted");
	assertCleaned(abortResources);
	assert.equal(providerSignal.aborted, true);
	finishPending({ done: true });

	let resolveLate;
	const lateResult = new Promise((resolve) => { resolveLate = resolve; });
	let deadlineSignal;
	const ignoredAbort = makeContext((_model, _context, options) => {
		deadlineSignal = options.signal;
		return { [Symbol.asyncIterator]: () => ({ next: async () => ({ done: true }), return: async () => ({ done: true }) }), result: () => lateResult };
	});
	await rejectsCode(runRetroModelCall(ignoredAbort.ctx, { ...input, deadlineMs: 10 }), "deadline");
	assert.equal(deadlineSignal.aborted, true);
	resolveLate(response()); // A late provider result is safely ignored.
}

// Deadline checks use elapsed time as well as the timer, so fast streams cannot outrun a delayed timer callback.
{
	const originalNow = performance.now;
	let clock = 0, nextCalls = 0, resultCalls = 0;
	Object.defineProperty(performance, "now", { configurable: true, value: () => clock });
	try {
		const { ctx } = makeContext(() => ({
			[Symbol.asyncIterator]: () => ({
				next: async () => { nextCalls++; clock = 10; return { done: false, value: { type: "text_delta", delta: "late" } }; },
				return: async () => ({ done: true }),
			}),
			result() { resultCalls++; return Promise.resolve(response()); },
		}));
		await rejectsCode(runRetroModelCall(ctx, { ...input, deadlineMs: 10 }), "deadline");
		assert.equal(nextCalls, 1);
		assert.equal(resultCalls, 0);
	} finally {
		Object.defineProperty(performance, "now", { configurable: true, value: originalNow });
	}
}

// A provider that ignores abort and iterator.return may still deliver an event after timeout; consumption must stop.
{
	let deliverLate, nextCalls = 0, resultCalls = 0, providerSignal;
	const lateEvent = new Promise((resolve) => { deliverLate = resolve; });
	const { ctx } = makeContext((_model, _context, options) => {
		providerSignal = options.signal;
		return {
			[Symbol.asyncIterator]: () => ({ next() { nextCalls++; return lateEvent; }, return() { return new Promise(() => {}); } }),
			result() { resultCalls++; return Promise.resolve(response()); },
		};
	});
	const controller = new AbortController();
	const resources = await trackResources(controller.signal, () => runRetroModelCall(ctx, { ...input, signal: controller.signal, deadlineMs: 10 }));
	assert.equal(resources.error.code, "deadline");
	assertCleaned(resources);
	assert.equal(providerSignal.aborted, true);
	deliverLate({ done: false, value: { type: "text_delta", delta: "late after timeout" } });
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(nextCalls, 1, "must not poll the provider again after interruption");
	assert.equal(resultCalls, 0, "must not accept a late stream result");
}

// Auth preflight and completion failures clean resources; cleanup faults never replace the primary outcome.
{
	for (const [cleanup, completion, code] of [
		[() => { throw new Error("api_key=fixture-sync-cleanup-secret"); }, response({ stopReason: "future-status" }), "invalid-completion"],
		[() => Promise.reject(new Error("password=fixture-async-cleanup-secret")), response({ stopReason: "error", errorMessage: "Authorization: Bearer fixture-primary-secret" }), "provider-error"],
	]) {
		const controller = new AbortController();
		const { ctx } = makeContext(() => ({
			[Symbol.asyncIterator]: () => ({ next: async () => ({ done: true }), return: cleanup }),
			result: () => Promise.resolve(completion),
		}));
		const resources = await trackResources(controller.signal, () => runRetroModelCall(ctx, { ...input, signal: controller.signal }));
		assert.equal(resources.error.code, code);
		assert.ok(!resources.error.message.includes("fixture-"));
		assertCleaned(resources);
	}
	await new Promise((resolve) => setImmediate(resolve)); // allow any missed rejected cleanup to surface
}

// Every successful call removes its caller abort listener and clears its deadline timer.
{
	let added = 0, removed = 0, cleared = 0;
	const timers = new Set();
	const originalSetTimeout = globalThis.setTimeout, originalClearTimeout = globalThis.clearTimeout;
	globalThis.setTimeout = (callback, delay, ...args) => {
		const handle = originalSetTimeout(callback, delay, ...args); timers.add(handle); return handle;
	};
	globalThis.clearTimeout = (handle) => {
		if (timers.delete(handle)) cleared++;
		return originalClearTimeout(handle);
	};
	const controller = new AbortController();
	const add = controller.signal.addEventListener.bind(controller.signal);
	const remove = controller.signal.removeEventListener.bind(controller.signal);
	controller.signal.addEventListener = (...args) => { added++; return add(...args); };
	controller.signal.removeEventListener = (...args) => { removed++; return remove(...args); };
	const { ctx } = makeContext(() => makeStream(response()));
	try {
		for (let i = 0; i < 4; i++) await runRetroModelCall(ctx, { ...input, signal: controller.signal });
	} finally {
		globalThis.setTimeout = originalSetTimeout; globalThis.clearTimeout = originalClearTimeout;
	}
	assert.equal(added, 4);
	assert.equal(removed, 4);
	assert.equal(cleared, 4);
	assert.equal(timers.size, 0);
}

await assert.rejects(runRetroModelCall(makeContext(() => makeStream(response())).ctx, { ...input, deadlineMs: 120_001 }), RangeError);
console.log("retro model: isolated context, configured identity/auth, bounded output, cancellation, and cleanup fixtures passed");
