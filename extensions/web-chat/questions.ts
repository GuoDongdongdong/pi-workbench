import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export type QuestionAnswer = { kind: "option"; index: number } | { kind: "options"; indexes: number[] } | { kind: "text"; text: string };
export type QuestionResponse = QuestionAnswer | { kind: "cancel" };

export type QuestionPrompt = { question: string; options?: readonly string[]; multiple?: boolean };
export type QuestionBatch = { kind: "batch"; id: string; questions: readonly QuestionPrompt[] };
export type QuestionBatchResponse = { kind: "answers"; answers: QuestionAnswer[] } | { kind: "cancel" };

export type WebQuestion = QuestionPrompt & {
	kind?: never;
	id: string;
	position: number;
	total: number;
	allowText: boolean;
	prefill?: string;
};

export const workspaceQuestionEnv = "PI_WEB_WORKSPACE_QUESTION";
export const workspaceQuestionPrefix = "PI_WEB_QUESTION:";
export const questionTranscriptEntryType = "web-chat:question-exchange";

export function readWorkspaceQuestion(title: string): QuestionBatch | undefined {
	if (!title.startsWith(workspaceQuestionPrefix)) return;
	try {
		const data: unknown = JSON.parse(title.slice(workspaceQuestionPrefix.length));
		// The RPC title carries the tool's question and display metadata, not HTML.
		if (!data || typeof data !== "object" || !("id" in data) || typeof data.id !== "string"
			|| !("questions" in data) || !Array.isArray(data.questions) || data.questions.length < 1 || data.questions.length > 4) return;
		const questions: QuestionPrompt[] = [];
		for (const item of data.questions as unknown[]) {
			if (!item || typeof item !== "object" || !("question" in item) || typeof item.question !== "string") return;
			const options = "options" in item ? item.options : undefined;
			if (options !== undefined && (!Array.isArray(options) || !options.every((option: unknown) => typeof option === "string"))) return;
			questions.push({ question: item.question, options, multiple: "multiple" in item && item.multiple === true });
		}
		return { kind: "batch", id: data.id, questions };
	} catch {
		return undefined;
	}
}

export type QuestionNotice = {
	question: WebQuestion;
	signal: AbortSignal;
	respond: (answer: QuestionResponse) => void;
};

export function createQuestionBridge(pi: ExtensionAPI) {
	let pending: QuestionNotice | undefined;

	pi.events.on("ask-user-question:prompt", (data) => {
		// Private in-process event emitted by the ask-user-question extension.
		const notice = data as QuestionNotice;
		if (notice.signal.aborted) return;
		pending = notice;
		notice.signal.addEventListener("abort", () => {
			if (pending === notice) pending = undefined;
		}, { once: true });
	});

	return {
		getQuestion: () => pending?.question,
		respond(body: string): 204 | 400 | 409 {
			if (!pending) return 409;
			const answer = parseQuestionResponse(body, pending.question);
			if (typeof answer === "number") return answer;
			const notice = pending;
			pending = undefined;
			notice.respond(answer);
			return 204;
		},
	};
}

export function parseQuestionResponse(body: string, question: WebQuestion): QuestionResponse | 400 | 409 {
	const input = parseBody(body);
	// A browser can only answer the pending question using its declared input modes.
	if (input === null || typeof input !== "object" || !("id" in input) || !("kind" in input)) return 400;
	if (input.id !== question.id) return 409;
	if (input.kind === "cancel") return { kind: "cancel" };
	return parseAnswer(input, question, question.allowText) ?? 400;
}

export function parseQuestionBatchResponse(body: string, batch: QuestionBatch): QuestionBatchResponse | 400 | 409 {
	const input = parseBody(body);
	if (!input || typeof input !== "object" || !("id" in input) || !("kind" in input)) return 400;
	if (input.id !== batch.id) return 409;
	if (input.kind === "cancel") return { kind: "cancel" };
	if (input.kind !== "answers" || !("answers" in input) || !Array.isArray(input.answers) || input.answers.length !== batch.questions.length) return 400;
	const answers: QuestionAnswer[] = [];
	for (const [index, question] of batch.questions.entries()) {
		const answer = parseAnswer(input.answers[index], question, true);
		if (!answer) return 400;
		answers.push(answer);
	}
	return { kind: "answers", answers };
}

function parseBody(body: string): unknown {
	try {
		return JSON.parse(body);
	} catch {
		return undefined;
	}
}

function parseAnswer(input: unknown, { options, multiple }: QuestionPrompt, allowText: boolean): QuestionAnswer | undefined {
	if (!input || typeof input !== "object" || !("kind" in input)) return;
	const validIndex = (index: unknown): index is number => typeof index === "number" && Number.isInteger(index) && index >= 0 && index < (options?.length ?? 0);
	if (!multiple && input.kind === "option" && "index" in input && validIndex(input.index)) {
		return { kind: "option", index: input.index };
	}
	if (multiple && input.kind === "options" && "indexes" in input && Array.isArray(input.indexes)) {
		const indexes: unknown[] = input.indexes;
		if (indexes.length && indexes.every(validIndex) && new Set(indexes).size === indexes.length) {
			return { kind: "options", indexes: indexes.sort((a, b) => a - b) };
		}
	}
	if (input.kind === "text" && "text" in input && typeof input.text === "string" && allowText && input.text.trim()) {
		return { kind: "text", text: input.text.trim() };
	}
}
