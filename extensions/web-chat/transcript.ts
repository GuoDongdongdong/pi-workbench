import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { questionTranscriptEntryType } from "./questions.ts";

export type DisplayBlock = { type: "text"; text: string } | { type: "image"; src: string };
export type DisplayMessage = { id: string; label: string; blocks: DisplayBlock[]; replyMetrics?: string } & (
	| { role: "user" | "assistant" | "tool" | "note" }
	| { role: "exchange"; questions: string[]; answers: string[] }
);

export const replyMetricsEntryType = "web-chat:reply-metrics";

export function displayBranch(branch: readonly SessionEntry[]): DisplayMessage[] {
	const rows: DisplayMessage[] = [];
	const replies = new Map<string, DisplayMessage>();
	let prompt: DisplayMessage | undefined;
	let exchange: Extract<DisplayMessage, { role: "exchange" }> | undefined;
	for (const entry of branch) {
		const item = questionNote(entry);
		if (item?.kind === "question") {
			if (!exchange || exchange.answers.length) {
				exchange = { id: entry.id, role: "exchange", label: "Pi 提问", blocks: [], questions: [], answers: [] };
				rows.push(exchange);
			}
			exchange.questions.push(item.text);
			continue;
		}
		if (item?.kind === "answer" && exchange && exchange.answers.length < exchange.questions.length) {
			exchange.answers.push(item.text);
			continue;
		}
		// A tool result or another entry ends the batch; a later answer must not fill an older card.
		exchange = undefined;
		if (item?.kind === "answer") {
			rows.push({ id: entry.id, role: "note", label: "你的回复", blocks: displayBlocks(item.text) });
			continue;
		}
		if (entry.type === "custom" && entry.customType === replyMetricsEntryType) {
			// Session files can contain custom entries from any extension.
			const { data } = entry;
			if (data && typeof data === "object" && "replyId" in data && typeof data.replyId === "string"
				&& "text" in data && typeof data.text === "string") {
				const reply = replies.get(data.replyId);
				if (reply) reply.replyMetrics = data.text;
			}
			continue;
		}
		if (prompt && entry.type === "message" && entry.message.role === "assistant" && entry.message.stopReason === "aborted") {
			prompt.label = "你（主动终止）";
		}
		for (const row of displayEntry(entry)) {
			if (row.role === "user") prompt = row;
			rows.push(row);
			if (row.role === "assistant") replies.set(row.id, row);
		}
	}
	return rows;
}

function questionNote(entry: SessionEntry): { kind: "question" | "answer"; text: string } | undefined {
	if (entry.type !== "custom" || entry.customType !== questionTranscriptEntryType) return;
	// The stored format records consecutive question notes followed by consecutive answer notes.
	const { data } = entry;
	if (data && typeof data === "object" && "text" in data && typeof data.text === "string"
		&& "kind" in data && (data.kind === "question" || data.kind === "answer")) {
		return { kind: data.kind, text: data.text };
	}
}

function displayEntry(entry: SessionEntry): DisplayMessage[] {
	if (entry.type === "compaction") {
		return [{ id: entry.id, role: "note", label: "上下文压缩", blocks: displayBlocks("上下文压缩完成。") }];
	}
	if (entry.type === "branch_summary") {
		return [{ id: entry.id, role: "note", label: "分支总结", blocks: displayBlocks(entry.summary) }];
	}
	if (entry.type === "custom_message" && entry.display) {
		return [{ id: entry.id, role: "note", label: entry.customType, blocks: displayBlocks(entry.content) }];
	}
	if (entry.type !== "message") return [];
	const { id, message } = entry;
	switch (message.role) {
		case "user":
			return [{ id, role: "user", label: "你", blocks: displayBlocks(message.content) }];
		case "assistant": {
			const rows: DisplayMessage[] = [];
			const reply = displayReply(message, id);
			if (reply) rows.push(reply);
			for (const [index, block] of message.content.entries()) {
				if (block.type !== "toolCall") continue;
				rows.push({
					id: `${id}-call-${index}`,
					role: "tool",
					label: `调用 ${block.name}`,
					blocks: displayBlocks(JSON.stringify(block.arguments, null, 2)),
				});
			}
			return rows;
		}
		case "toolResult":
			return [{
				id,
				role: "tool",
				label: `${message.toolName} · ${message.isError ? "失败" : "结果"}`,
				blocks: displayBlocks(message.content),
			}];
		case "bashExecution":
			return [{ id, role: "tool", label: "终端命令", blocks: displayBlocks(`$ ${message.command}\n${message.output}`) }];
		default:
			return [];
	}
}

export function displayReply(message: Extract<AgentMessage, { role: "assistant" }>, id: string): DisplayMessage | undefined {
	const blocks = displayBlocks(message.content.filter((block) => block.type === "text"));
	if (message.stopReason === "aborted") {
		if (!blocks.some((block) => block.type === "text" && block.text.trim())) return;
	} else if (message.errorMessage) blocks.push({ type: "text", text: message.errorMessage });
	return blocks.length ? { id, role: "assistant", label: "Pi", blocks } : undefined;
}

function displayBlocks(
	content: string | readonly ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[],
): DisplayBlock[] {
	if (typeof content === "string") return [{ type: "text", text: content }];
	return content.map((block) => {
		if (block.type === "text") return { type: "text", text: block.text };
		if (!/^image\/(png|jpeg|gif|webp)$/.test(block.mimeType)) return { type: "text", text: "[图片格式不支持预览]" };
		return { type: "image", src: `data:${block.mimeType};base64,${block.data}` };
	});
}
