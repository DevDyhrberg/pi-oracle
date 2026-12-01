import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { runRetroModelCall } from "./retro-model";
import { evaluateFollowup } from "./retro-followup.mjs";

type ModelContext = Pick<ExtensionContext, "model" | "modelRegistry">;
type Input = {
	ctx: ModelContext;
	intervention: any;
	sourceResult: any;
	exposureProof?: any;
	currentFiles?: Record<string, string | null>;
	confirmedPartialScope?: string;
	safetyRelevant?: boolean;
	signal?: AbortSignal;
	judge?: (prompt: string, context: any) => Promise<unknown>;
};

/** Production adapter; callers can inject a deterministic judge without model access. */
export async function evaluateFollowupWithModel(input: Input) {
	const { ctx, judge, ...evaluation } = input;
	const judgeRequests: any[] = [];
	const result = await evaluateFollowup({
		...evaluation,
		judge: judge ?? (async (userPrompt, context) => {
			const response = await runRetroModelCall(ctx, { systemPrompt: "You are a follow-up evidence evaluator. Return contract JSON only. Do not call tools.", userPrompt, signal: input.signal });
			judgeRequests.push({ sourceId: context.identity.sourceId, requestIndex: context.requestIndex, requested: response.requested, reported: { provider: response.actual.provider, model: response.actual.model, responseModel: response.actual.responseModel }, usage: response.usage });
			let parsed: unknown;
			try { parsed = JSON.parse(response.text); } catch { throw new Error("Follow-up judge returned malformed JSON"); }
			return parsed;
		}),
	});
	return { ...result, judgeRequests };
}
