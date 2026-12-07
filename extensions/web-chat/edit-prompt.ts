// Links alternate prompts in an append-only session and resolves their reply branches.
import type { ImageContent } from "@earendil-works/pi-ai";
import { type ExtensionCommandContext, SessionManager, type SessionEntry } from "@earendil-works/pi-coding-agent";
import { savedSessionVersion } from "./delete-session.ts";

const editMarker = "web-chat:prompt-version";
export const promptVersionSelectionMarker = "web-chat:prompt-version-selection";

export type PromptEdit = { leaf: string; target: string; text: string };
export type ConfirmedPromptEdit = PromptEdit & { allowAbort: boolean };
export type PromptVersionSelection = { leaf: string; source: string; target: string };
export type PromptEditFailure = { kind: "conflict" | "failed"; message: string };
export type PromptEditResult = { kind: "sent" } | PromptEditFailure;
export type PromptVersionResult = { kind: "switched" } | PromptEditFailure;
export type PromptVersions = { ids: string[]; index: number };

export const editPromptConflict: PromptEditFailure = { kind: "conflict", message: "会话内容已变化或有其他操作正在进行，请重试。" };

export function indexPromptVersions(entries: Iterable<SessionEntry>) {
	const pending = new Map<string, string>();
	const prompts = new Set<string>();
	const ordered = Array.from(entries);
	const tips = new Map<string, string>();
	const selections = new Map<string, string>();
	const originals = new Map<string, string>();
	const groups = new Map<string, string[]>();
	for (const entry of ordered) {
		const parent = entry.parentId ?? "";
		if (entry.type === "custom" && entry.customType === promptVersionSelectionMarker) selections.set(parent, entry.id);
		if (entry.type === "custom" && entry.customType === editMarker && typeof entry.data === "string" && prompts.has(entry.data)) {
			pending.set(entry.id, entry.data);
			continue;
		}
		if (entry.type === "message" && entry.message.role === "user") {
			prompts.add(entry.id);
			const original = pending.get(parent);
			if (original) {
				originals.set(entry.id, original);
				const group = groups.get(original) ?? [original];
				group.push(entry.id);
				groups.set(original, group);
			}
			continue;
		}
		const original = pending.get(parent);
		if (original) pending.set(entry.id, original);
	}
	// Walk back from the newest real entries so switching back also restores later turns on that version.
	for (let i = ordered.length - 1; i >= 0; i--) {
		const entry = ordered[i];
		const synthetic = entry.type === "custom" && (entry.customType === editMarker || entry.customType === promptVersionSelectionMarker);
		const tip = tips.get(entry.id) ?? (synthetic ? undefined : entry.id);
		if (!tip) continue;
		if (!tips.has(entry.id)) tips.set(entry.id, tip);
		if (entry.parentId && !tips.has(entry.parentId)) tips.set(entry.parentId, tip);
	}
	return {
		original: (id: string) => originals.get(id) ?? id,
		versions(id: string): PromptVersions | undefined {
			const ids = groups.get(originals.get(id) ?? id);
			return ids && { ids, index: ids.indexOf(id) };
		},
		tip(id: string) {
			const tip = tips.get(id);
			return tip && (selections.get(tip) ?? tip);
		},
	};
}

export async function appendPromptVersion(
	path: string, dir: string, id: string, cursor: string | undefined, version: string, edit: PromptEdit,
): Promise<{ kind: "ready"; images: ImageContent[] } | PromptEditFailure> {
	const manager = await openCheckedSession(path, dir, id, cursor, version);
	if (!manager) return editPromptConflict;
	let target = manager.getEntry(edit.leaf);
	while (target && (target.type !== "message" || target.message.role !== "user")) {
		target = target.parentId ? manager.getEntry(target.parentId) : undefined;
	}
	if (target?.id !== edit.target || target.type !== "message" || target.message.role !== "user") return editPromptConflict;
	const content = target.message.content;
	const images = typeof content === "string" ? [] : content.filter((part) => part.type === "image");
	if (!edit.text && !images.length) return { kind: "failed", message: "请输入要重发的内容。" };
	const original = indexPromptVersions(manager.getEntries()).original(target.id);
	if (target.parentId) manager.branch(target.parentId);
	else manager.resetLeaf();
	manager.appendCustomEntry(editMarker, original);
	return { kind: "ready", images };
}

export async function selectPromptVersion(
	path: string, dir: string, id: string, cursor: string | undefined, version: string, selection: PromptVersionSelection,
): Promise<PromptVersionResult> {
	const manager = await openCheckedSession(path, dir, id, cursor, version);
	const tip = manager && resolvePromptVersion(manager, selection);
	if (!tip) return editPromptConflict;
	manager.branch(tip.id);
	manager.appendCustomEntry(promptVersionSelectionMarker);
	return { kind: "switched" };
}

export function resolvePromptVersion(manager: ExtensionCommandContext["sessionManager"], { leaf, source, target }: PromptVersionSelection) {
	if (!manager.getBranch(leaf).some(({ id }) => id === source)) return;
	const versions = indexPromptVersions(manager.getEntries());
	const tip = versions.tip(target);
	if (tip && versions.versions(source)?.ids.includes(target)) return manager.getEntry(tip);
}

async function openCheckedSession(path: string, dir: string, id: string, cursor: string | undefined, version: string) {
	if (await savedSessionVersion(path) !== version) return;
	const manager = SessionManager.open(path, dir);
	if (manager.getSessionId() === id && manager.getEntries().at(-1)?.id === cursor) return manager;
}
