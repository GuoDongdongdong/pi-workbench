import { randomUUID } from "node:crypto";
import { type ExtensionAPI, type ExtensionToolContext, truncateHead } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { parseQuestionBatchResponse, type QuestionAnswer, type QuestionBatch, type QuestionNotice, type QuestionPrompt, type QuestionResponse, questionTranscriptEntryType, type WebQuestion, workspaceQuestionEnv, workspaceQuestionPrefix } from "./web-chat/questions.ts";

const parameters = Type.Object({
	questions: Type.Array(
		Type.Object({
			question: Type.String({ minLength: 1, maxLength: 300, description: "Question in the user's language" }),
			type: Type.Optional(Type.Union([Type.Literal("single"), Type.Literal("multiple"), Type.Literal("yes_no"), Type.Literal("text")], {
				description: "Use single for one choice, multiple for one or more choices, yes_no for decisions, or text for a free-text answer. Default: single when options are given, otherwise text.",
			})),
			options: Type.Optional(
				Type.Array(Type.String({ minLength: 1, maxLength: 80 }), {
					minItems: 1,
					maxItems: 6,
					description: "Short option labels in the user's language. Required for single and multiple (at least two for multiple). For yes_no, optionally supply exactly two labels in yes/no order; defaults to Yes and No. Omit for text. A custom answer is always available.",
				}),
			),
		}),
		{ minItems: 1, maxItems: 4, description: "Questions to ask in order" },
	),
});

interface Answer {
	question: string;
	answer: string;
	source: "option" | "options" | "text";
	selections?: string[];
	truncated?: true;
}

type QuestionResult =
	| { status: "answered"; answers: Answer[] }
	| { status: "cancelled"; answers: Answer[]; unanswered: string[] }
	| { status: "unavailable"; unanswered: string[] };

function result(details: QuestionResult) {
	return { content: [{ type: "text" as const, text: JSON.stringify(details, null, 2) }], details };
}

export default function askUserQuestion(pi: ExtensionAPI) {
	pi.registerTool({
		name: "ask_user_question",
		label: "Ask User Question",
		description:
			"Pause to ask the user up to four single-choice, multiple-choice, yes/no, or free-text questions. Free-text answers are limited to 4 KiB or 50 lines in the result.",
		promptSnippet: "Ask the user for a decision or clarification and wait for their answer",
		promptGuidelines: [
			"Use ask_user_question when a missing requirement or meaningful choice needs the user's input. Call it before doing work that depends on the answer, not in the same batch.",
			"If ask_user_question is cancelled, do not assume answers to unanswered questions or immediately reopen the dialog. If unavailable, ask in chat instead.",
		],
		exposure: "model-only",
		executionMode: "sequential",
		parameters,
		async execute(_id, { questions }, signal, _onUpdate, ctx) {
			if (!ctx.hasUI) {
				return result({ status: "unavailable", unanswered: questions.map(({ question }) => question) });
			}

			const prompts = questions.map(({ question, type, options }): QuestionPrompt => {
				// The schema checks field types; the question type determines how many labels it needs.
				if (type === "multiple" && (options?.length ?? 0) < 2) throw new Error("Multiple-choice questions require at least two options.");
				if (type === "single" && !options?.length) throw new Error("Single-choice questions require options.");
				if (type === "yes_no" && options && options.length !== 2) throw new Error("Yes/no questions require exactly two labels, or no custom labels.");
				if (type === "text" && options) throw new Error("Free-text questions must omit options.");
				return { question, options: type === "yes_no" ? options ?? ["Yes", "No"] : options, multiple: type === "multiple" };
			});
			if (ctx.mode === "rpc" && process.env[workspaceQuestionEnv] === "1") {
				return result(await askWorkspace(pi, ctx, signal, prompts));
			}
			const answers: Answer[] = [];
			for (const [index, item] of prompts.entries()) {
				if (signal?.aborted) break;
				const prompt: WebQuestion = { ...item, id: randomUUID(), position: index + 1, total: prompts.length, allowText: true };
				const reply = await ask(pi, ctx, signal, prompt);
				if (signal?.aborted || reply.kind === "cancel") break;
				answers.push(formatAnswer(prompt, reply));
			}

			if (answers.length === questions.length) return result({ status: "answered", answers });
			return result({
				status: "cancelled",
				answers,
				unanswered: questions.slice(answers.length).map(({ question }) => question),
			});
		},
	});
}

async function askWorkspace(pi: ExtensionAPI, ctx: ExtensionToolContext, signal: AbortSignal | undefined, questions: readonly QuestionPrompt[]): Promise<QuestionResult> {
	const batch: QuestionBatch = { kind: "batch", id: randomUUID(), questions };
	if (!signal?.aborted) {
		for (const [index, { question }] of questions.entries()) {
			pi.appendEntry(questionTranscriptEntryType, { kind: "question", text: numbered(question, index, questions.length) });
		}
		const value = await ctx.ui.input(`${workspaceQuestionPrefix}${JSON.stringify(batch)}`, undefined, { signal });
		const reply = value === undefined ? 409 : parseQuestionBatchResponse(value, batch);
		if (!signal?.aborted && typeof reply !== "number" && reply.kind === "answers") {
			const answers = questions.map((question, index) => formatAnswer(question, reply.answers[index]));
			for (const [index, { answer }] of answers.entries()) {
				pi.appendEntry(questionTranscriptEntryType, { kind: "answer", text: numbered(answer, index, answers.length) });
			}
			return { status: "answered", answers };
		}
	}
	return { status: "cancelled", answers: [], unanswered: questions.map(({ question }) => question) };
}

function numbered(text: string, index: number, count: number) {
	return count > 1 ? `${index + 1}. ${text}` : text;
}

function formatAnswer({ question, options }: QuestionPrompt, reply: QuestionAnswer): Answer {
	if (reply.kind === "option") {
		const answer = options?.[reply.index];
		if (answer === undefined) throw new Error("Unknown option returned by the UI");
		return { question, answer, source: "option" };
	}
	if (reply.kind === "options") {
		const selections = reply.indexes.map((index) => {
			const option = options?.[index];
			if (option === undefined) throw new Error("Unknown option returned by the UI");
			return option;
		});
		return { question, answer: selections.join("\n"), selections, source: "options" };
	}
	const { content, truncated } = truncateHead(reply.text, { maxBytes: 4096, maxLines: 50 });
	return { question, answer: content, source: "text", ...(truncated ? { truncated: true } : {}) };
}

async function ask(pi: ExtensionAPI, ctx: ExtensionToolContext, signal: AbortSignal | undefined, question: WebQuestion) {
	const controller = new AbortController();
	const promptSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
	const web = Promise.withResolvers<QuestionResponse>();
	const notice: QuestionNotice = { question, signal: promptSignal, respond: web.resolve };
	pi.events.emit("ask-user-question:prompt", notice);
	try {
		return await Promise.race([askTerminal(ctx, promptSignal, question), web.promise]);
	} finally {
		// Close the terminal dialog after a web answer, or expire the web question after a terminal answer.
		controller.abort();
	}
}

async function askTerminal(ctx: ExtensionToolContext, signal: AbortSignal, question: WebQuestion): Promise<QuestionResponse> {
	const { options, position, total } = question;
	const title = total === 1 ? question.question : `(${position}/${total}) ${question.question}`;
	if (question.multiple && options) {
		const reply = await selectMultiple(ctx, title, options, signal);
		if (reply) return reply;
	} else if (options) {
		const labels = options.map((option, index) => `${index + 1}. ${option}`);
		const other = `${options.length + 1}. Other (type an answer)`;
		labels.push(other);
		const selected = await ctx.ui.select(title, labels, { signal });
		if (signal.aborted || selected === undefined) return { kind: "cancel" };
		const index = labels.indexOf(selected);
		if (index >= 0 && index < options.length) return { kind: "option", index };
		if (selected !== other) throw new Error("Unknown option returned by the UI");
	}
	const text = (await ctx.ui.input(title, undefined, { signal }))?.trim();
	return signal.aborted || !text ? { kind: "cancel" } : { kind: "text", text };
}

async function selectMultiple(ctx: ExtensionToolContext, title: string, options: readonly string[], signal: AbortSignal): Promise<QuestionResponse | undefined> {
	const selected = new Set<number>();
	const done = "Submit selected options";
	const other = "Other (type an answer)";
	while (!signal.aborted) {
		const labels = options.map((option, index) => `[${selected.has(index) ? "x" : " "}] ${index + 1}. ${option}`);
		const choice = await ctx.ui.select(`${title} (select one or more)`, [...labels, ...(selected.size ? [done] : []), other], { signal });
		if (signal.aborted || choice === undefined) break;
		if (choice === other) return undefined;
		if (choice === done && selected.size) return { kind: "options", indexes: [...selected].sort((a, b) => a - b) };
		const index = labels.indexOf(choice);
		if (index < 0) throw new Error("Unknown option returned by the UI");
		if (!selected.delete(index)) selected.add(index);
	}
	return { kind: "cancel" };
}
