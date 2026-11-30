import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { AssistantMessage, Model } from "@earendil-works/pi-ai";

export const RETRO_MODEL_LIMITS = Object.freeze({ deadlineMs: 120_000, outputTokens: 8_000, outputBytes: 96 * 1024 });
const MAX_TEST_DEADLINE_MS = 120_000;

type ModelCallContext = Pick<ExtensionContext, "model" | "modelRegistry">;
type ModelCallOptions = {
	systemPrompt: string;
	userPrompt: string;
	signal?: AbortSignal;
	/** Bounded override for deterministic tests and callers with a stricter deadline. */
	deadlineMs?: number;
};
type ModelIdentity = { provider: string; model: string };
export type RetroModelResult = {
	text: string;
	requested: ModelIdentity;
	actual: ModelIdentity & { responseModel: string | null };
	usage: AssistantMessage["usage"];
	stopStatus: "stop";
};
export type RetroModelErrorCode = "model-unavailable" | "auth-unavailable" | "unsupported-api" | "provider-error" | "aborted" | "deadline" | "output-limit" | "invalid-completion";

export class RetroModelError extends Error {
	readonly code: RetroModelErrorCode;
	constructor(code: RetroModelErrorCode, message: string) {
		super(message);
		this.name = "RetroModelError";
		this.code = code;
	}
}

function textFromMessage(message: AssistantMessage): string {
	if (message.content.some((part) => part.type === "toolCall")) {
		throw new RetroModelError("invalid-completion", "Configured model returned unsupported tool output.");
	}
	return message.content.filter((part) => part.type === "text").map((part) => part.text).join("");
}

function completionError(message: AssistantMessage): RetroModelError | undefined {
	switch (message.stopReason) {
		case "stop": return undefined;
		case "length": return new RetroModelError("output-limit", "Configured model reached its output-token limit.");
		case "aborted": return new RetroModelError("aborted", "Model request was cancelled.");
		case "error": return new RetroModelError("provider-error", "Configured model request failed.");
		case "toolUse": return new RetroModelError("invalid-completion", "Configured model returned unsupported tool output.");
		case "deferred": return new RetroModelError("invalid-completion", "Configured model returned an unsupported deferred completion.");
		case "pending": return new RetroModelError("invalid-completion", "Configured model did not complete the request.");
		default: return new RetroModelError("invalid-completion", "Configured model returned an unknown completion status.");
	}
}

/** Make one isolated, tool-free request through Pi's configured active model. */
export async function runRetroModelCall(ctx: ModelCallContext, input: ModelCallOptions): Promise<RetroModelResult> {
	const model = ctx.model;
	if (!model) throw new RetroModelError("model-unavailable", "No active chat model is configured.");
	const registry = ctx.modelRegistry;
	if (typeof registry.streamSimple !== "function" || typeof registry.hasConfiguredAuth !== "function") throw new RetroModelError("unsupported-api", "The installed Pi model registry does not support configured direct streaming.");
	if (input.signal?.aborted) throw new RetroModelError("aborted", "Model request was cancelled before it started.");
	const deadlineMs = input.deadlineMs ?? RETRO_MODEL_LIMITS.deadlineMs;
	if (!Number.isSafeInteger(deadlineMs) || deadlineMs < 1 || deadlineMs > MAX_TEST_DEADLINE_MS) throw new RangeError(`deadlineMs must be between 1 and ${MAX_TEST_DEADLINE_MS}`);
	let configuredAuth: boolean;
	try { configuredAuth = registry.hasConfiguredAuth(model); }
	catch { throw new RetroModelError("auth-unavailable", "Could not verify configured authentication for the active model."); }
	if (input.signal?.aborted) throw new RetroModelError("aborted", "Model request was cancelled.");
	if (!configuredAuth) throw new RetroModelError("auth-unavailable", "No configured authentication is available for the active model.");
	if (!Number.isSafeInteger(model.contextWindow) || model.contextWindow < 1 || !Number.isSafeInteger(model.maxTokens) || model.maxTokens < 1) throw new RetroModelError("unsupported-api", "The active model does not expose valid context and output limits; refusing to transmit an unbounded Retro request.");
	const promptBytes = Buffer.byteLength(input.systemPrompt, "utf8") + Buffer.byteLength(input.userPrompt, "utf8");
	const framingReserve = 2_048;
	const outputReserve = Math.min(model.maxTokens, RETRO_MODEL_LIMITS.outputTokens);
	// Assume the worst byte-level tokenizer (one token per UTF-8 byte), plus explicit framing/output reserves.
	if (promptBytes + framingReserve + outputReserve > model.contextWindow) throw new RetroModelError("output-limit", "The conservatively bounded Retro request and output reserve do not fit the configured model context.");

	const controller = new AbortController();
	let rejectInterruption!: (error: RetroModelError) => void;
	const interrupted = new Promise<never>((_resolve, reject) => { rejectInterruption = reject; });
	// The provider setup can throw after synchronously aborting the caller, before Promise.race subscribes.
	void interrupted.catch(() => {});
	let settled = false;
	let interruption: RetroModelError | undefined;
	const interrupt = (code: "aborted" | "deadline", reason: string) => {
		if (settled) return;
		settled = true;
		interruption = new RetroModelError(code, reason);
		controller.abort();
		rejectInterruption(interruption);
	};
	const onAbort = () => interrupt("aborted", "Model request was cancelled.");
	input.signal?.addEventListener("abort", onAbort, { once: true });
	const deadlineAt = performance.now() + deadlineMs;
	const timer = setTimeout(() => interrupt("deadline", "Model request exceeded its deadline."), deadlineMs);
	const checkDeadline = () => {
		if (!interruption && performance.now() >= deadlineAt) interrupt("deadline", "Model request exceeded its deadline.");
		if (interruption) throw interruption;
	};
	let iterator: AsyncIterator<import("@earendil-works/pi-ai").AssistantMessageEvent> | undefined;
	try {
		checkDeadline();
		const stream = registry.streamSimple(model, {
			systemPrompt: input.systemPrompt,
			messages: [{ role: "user", content: input.userPrompt, timestamp: Date.now() }],
			tools: [],
		}, { signal: controller.signal, maxTokens: Math.min(model.maxTokens, RETRO_MODEL_LIMITS.outputTokens), cacheRetention: "none", disableContinuation: true });
		iterator = stream[Symbol.asyncIterator]();
		checkDeadline();
		const consume = async () => {
			let collectedBytes = 0;
			while (true) {
				checkDeadline();
				let next: IteratorResult<import("@earendil-works/pi-ai").AssistantMessageEvent>;
				try { next = await iterator!.next(); }
				catch (error) { if (interruption) throw interruption; throw error; }
				checkDeadline();
				if (next.done) break;
				if (next.value.type === "text_delta") {
					collectedBytes += Buffer.byteLength(next.value.delta, "utf8");
					if (collectedBytes > RETRO_MODEL_LIMITS.outputBytes) {
						controller.abort();
						throw new RetroModelError("output-limit", "Configured model exceeded the 96 KiB output limit.");
					}
				}
			}
			checkDeadline();
			return stream.result();
		};
		const message = await Promise.race([consume(), interrupted]);
		checkDeadline();
		settled = true;
		const stopError = completionError(message);
		if (stopError) throw stopError;
		const text = textFromMessage(message);
		if (!text.trim()) throw new RetroModelError("invalid-completion", "Configured model returned no text.");
		if (Buffer.byteLength(text, "utf8") > RETRO_MODEL_LIMITS.outputBytes) throw new RetroModelError("output-limit", "Configured model exceeded the 96 KiB output limit.");
		return {
			text,
			requested: { provider: model.provider, model: model.id },
			actual: { provider: message.provider, model: message.model, responseModel: message.responseModel ?? null },
			usage: message.usage,
			stopStatus: "stop",
		};
	} catch (error) {
		if (interruption) throw interruption;
		if (error instanceof RetroModelError) throw error;
		if (input.signal?.aborted) throw new RetroModelError("aborted", "Model request was cancelled.");
		// Provider error text can contain credentials or request payloads; do not surface it.
		throw new RetroModelError("provider-error", "Configured model request failed.");
	} finally {
		settled = true;
		clearTimeout(timer);
		input.signal?.removeEventListener("abort", onAbort);
		try {
			const cleanup = iterator?.return?.();
			if (cleanup) void Promise.resolve(cleanup).catch(() => {});
		} catch { /* Cleanup cannot replace the request outcome or expose provider error text. */ }
	}
}
