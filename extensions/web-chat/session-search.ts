import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { directoryKey } from "./project-directory.mjs";

export const searchLimit = 50;
export type MessageMatch = { messageId: string; role: "user" | "assistant"; before: string; match: string; after: string };
export type SessionMatch = MessageMatch & { sessionId: string; name: string; modified?: string };
export type SearchResults = { matches: SessionMatch[]; truncated: boolean; incomplete: boolean };

export function searchTerm(query: string) {
	return new RegExp(query.replace(/\s+/g, " ").replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
}

export function matchMessage(messageId: string, role: MessageMatch["role"], text: string, term: RegExp): MessageMatch | undefined {
	const normalized = text.replace(/\s+/g, " ").trim();
	const found = term.exec(normalized);
	if (!found) return;
	const start = Math.max(0, found.index - 50);
	const endOfMatch = found.index + found[0].length;
	const end = Math.min(normalized.length, endOfMatch + 85);
	return {
		messageId, role,
		before: (start ? "…" : "") + normalized.slice(start, found.index),
		match: found[0],
		after: normalized.slice(endOfMatch, end) + (end < normalized.length ? "…" : ""),
	};
}

// Read saved sessions without spawning workers or opening the files for writing.
// Keep only links and matching snippets in memory, not attachments or entire transcripts.
export async function searchSavedSession(path: string, id: string, cwd: string, term: RegExp, limit: number, signal: AbortSignal) {
	const stream = createReadStream(path, { encoding: "utf8" });
	const lines = createInterface({ input: stream, crlfDelay: Infinity });
	const cancel = () => { lines.close(); stream.destroy(); };
	const nodes = new Map<string, { parent: string | null; hit?: MessageMatch }>();
	let header = false;
	let leaf: string | null = null;
	signal.addEventListener("abort", cancel, { once: true });
	try {
		signal.throwIfAborted();
		for await (const line of lines) {
			signal.throwIfAborted();
			let entry;
			try { entry = JSON.parse(line); } catch { continue; }
			if (!header) {
				if (entry?.type !== "session" || entry.id !== id || typeof entry.cwd !== "string" || directoryKey(entry.cwd) !== directoryKey(cwd)) return [];
				header = true;
				continue;
			}
			if (typeof entry?.id !== "string" || (entry.parentId !== null && typeof entry.parentId !== "string")) continue;
			let hit;
			const message = entry.type === "message" ? entry.message : undefined;
			if (message?.role === "user" || message?.role === "assistant") {
				const parts: string[] = typeof message.content === "string" ? [message.content] : Array.isArray(message.content)
					? message.content.flatMap((block: { type?: string; text?: string } | null) => block?.type === "text" && typeof block.text === "string" ? [block.text] : []) : [];
				if (message.role === "assistant" && message.stopReason !== "aborted" && typeof message.errorMessage === "string") parts.push(message.errorMessage);
				hit = matchMessage(entry.id, message.role, parts.join(" "), term);
			}
			nodes.set(entry.id, { parent: entry.parentId, hit });
			leaf = entry.id;
		}
		signal.throwIfAborted();
		const hits: MessageMatch[] = [];
		while (leaf && hits.length < limit) {
			const node = nodes.get(leaf);
			if (!node) break;
			nodes.delete(leaf); // Malformed logs may contain a cycle.
			if (node.hit) hits.push(node.hit);
			leaf = node.parent;
		}
		return hits;
	} finally {
		signal.removeEventListener("abort", cancel);
		cancel();
	}
}
