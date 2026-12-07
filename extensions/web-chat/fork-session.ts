import type { SessionEntry } from "@earendil-works/pi-coding-agent";

export type ForkResult = { kind: "forked"; id: string; draft: string } | { kind: "conflict" | "failed"; message: string };

export const forkConflict = { kind: "conflict", message: "会话正在工作或分支已变化，请重新打开 /fork。" } as const;

export function forkQuestion(entry: SessionEntry | undefined) {
	if (entry?.type !== "message" || entry.message.role !== "user") return;
	const content = entry.message.content;
	const text = typeof content === "string" ? content : content.filter((block) => block.type === "text").map(({ text }) => text).join("\n");
	return { parent: entry.parentId, draft: text.trimStart().startsWith("/") ? `/${text.trimStart()}` : text };
}
