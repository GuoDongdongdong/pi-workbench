import type { ExtensionAPI, ExtensionCommandContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import { editPromptConflict, promptVersionSelectionMarker, resolvePromptVersion } from "./edit-prompt.ts";

export const treeRpcCommand = "web-workspace-tree";
export const treeRpcNotice = "PI_WEB_TREE_RESULT:";

export type TreeChoice = { kind: "none" } | { kind: "summary" } | { kind: "custom"; instructions: string }
	| { kind: "prompt-version"; source: string };
export type TreeNavigation = { leaf: string; target: string; choice: TreeChoice };

export function parseTreeNavigation(body: string): TreeNavigation | undefined {
	try {
		const value: unknown = JSON.parse(body);
		if (!value || typeof value !== "object" || !("leaf" in value) || !("target" in value) || !("choice" in value)) return;
		const { leaf, target, choice } = value;
		if (typeof leaf !== "string" || !/^[a-zA-Z0-9_-]{0,128}$/.test(leaf)
			|| typeof target !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(target)) return;
		if (!choice || typeof choice !== "object" || !("kind" in choice)) return;
		if (choice.kind === "none" || choice.kind === "summary") return { leaf, target, choice: { kind: choice.kind } };
		if (choice.kind === "prompt-version" && "source" in choice && typeof choice.source === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(choice.source)) {
			return { leaf, target, choice: { kind: "prompt-version", source: choice.source } };
		}
		if (choice.kind === "custom" && "instructions" in choice && typeof choice.instructions === "string"
			&& choice.instructions.length <= 8000 && choice.instructions.trim()) {
			return { leaf, target, choice: { kind: "custom", instructions: choice.instructions.trim() } };
		}
	} catch { /* Invalid JSON from an HTTP request or RPC command. */ }
}

export type TreeResult = { kind: "switched"; draft?: string } | { kind: "reopen" } | { kind: "conflict" | "failed"; message: string };

export function describeTree(entries: Iterable<SessionEntry>, leaf: string) {
	const visibleParent = new Map<string, string | null>();
	const nodes = [];
	for (const entry of entries) {
		const parent = entry.parentId ? visibleParent.get(entry.parentId) ?? null : null;
		if (!isTurn(entry)) {
			visibleParent.set(entry.id, parent);
			continue;
		}
		visibleParent.set(entry.id, entry.id);
		const text = messageText(entry).replace(/\s+/g, " ").trim().slice(0, 180);
		nodes.push({ id: entry.id, parent, role: entry.message.role, text });
	}
	return { leaf, current: visibleParent.get(leaf) ?? null, nodes };
}

export async function switchTree(pi: ExtensionAPI, ctx: ExtensionCommandContext, { leaf, target, choice }: TreeNavigation): Promise<TreeResult> {
	const manager = ctx.sessionManager;
	if (!ctx.isIdle() || ctx.hasPendingMessages() || (manager.getLeafId() ?? "") !== leaf) {
		return { kind: "conflict", message: "会话正在工作或分支已变化，请重新打开 /tree。" };
	}
	if (choice.kind === "prompt-version") {
		const tip = resolvePromptVersion(manager, { leaf, target, source: choice.source });
		if (!tip) return editPromptConflict;
		// Pi's tree navigation rewinds before user/custom messages to put their text in the editor.
		if (tip.type === "custom_message" || (tip.type === "message" && tip.message.role === "user")) return { kind: "reopen" };
		try {
			const result = await ctx.navigateTree(tip.id);
			if (result.cancelled) return editPromptConflict;
			pi.appendEntry(promptVersionSelectionMarker);
			return { kind: "switched" };
		} catch {
			return { kind: "failed", message: "无法切换提问版本，请重试。" };
		}
	}
	const entry = manager.getEntry(target);
	if (!entry || !isTurn(entry)) return { kind: "failed", message: "找不到这条消息。" };
	if (target === leaf) return { kind: "switched" };
	try {
		const { cancelled } = await ctx.navigateTree(target, {
			summarize: choice.kind !== "none",
			customInstructions: choice.kind === "custom" ? choice.instructions : undefined,
		});
		if (cancelled) return { kind: "conflict", message: "Pi 已取消分支切换。" };
		const draft = entry.message.role === "user" ? messageText(entry) : undefined;
		return { kind: "switched", draft: draft?.trimStart().startsWith("/") ? `/${draft.trimStart()}` : draft };
	} catch (error) {
		return { kind: "failed", message: error instanceof Error ? error.message : "Pi 未能切换分支。" };
	}
}

type MessageEntry = Extract<SessionEntry, { type: "message" }>;
type TurnEntry = MessageEntry & { message: Extract<MessageEntry["message"], { role: "user" | "assistant" }> };

function isTurn(entry: SessionEntry): entry is TurnEntry {
	if (entry.type !== "message") return false;
	const { message } = entry;
	// Tool-only and reasoning-only assistant entries aren't visible replies.
	return message.role === "user" || (message.role === "assistant"
		&& message.content.some((part) => part.type === "text" && part.text.trim()));
}

function messageText({ message }: TurnEntry) {
	return typeof message.content === "string" ? message.content : message.content.filter((part) => part.type === "text").map(({ text }) => text).join("\n");
}
