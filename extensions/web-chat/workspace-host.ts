import { randomUUID } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type ExtensionAPI, type ExtensionContext, SessionManager, type SessionInfo } from "@earendil-works/pi-coding-agent";
import { createCodexQuotaReader } from "./codex-quota.ts";
import { deleteConflict, savedSessionVersion, unlinkSessionFile } from "./delete-session.ts";
import { appendPromptVersion, editPromptConflict, selectPromptVersion } from "./edit-prompt.ts";
import { createFileMentionSearch } from "./file-mentions.ts";
import { pairBrowser } from "./pairing.ts";
import { directoryKey, validateDirectory } from "./project-directory.mjs";
import { startServer, type WorkspaceHostRoutes, type WorkspaceRoutes } from "./server.ts";
import { searchLimit, searchSavedSession, searchTerm, type SearchResults } from "./session-search.ts";
import { createWorkspaceWorker } from "./workspace-worker.ts";

export default function workspaceExtension(pi: ExtensionAPI) {
	let stop: (() => Promise<void>) | undefined;
	pi.on("session_start", async (_event, ctx) => {
		try {
			const workbench = createWorkspace(ctx, () => ctx.ui.notify("PI_WORKSPACE_RESTART", "info"));
			const routes: WorkspaceHostRoutes = process.env.PI_WORKSPACE_EXIT_WITH_BROWSER === "1"
				? { ...workbench.routes, browserPresence: (open) => ctx.ui.notify(open ? "PI_WORKSPACE_BROWSER_OPEN" : "PI_WORKSPACE_BROWSER_CLOSED", "info") }
				: workbench.routes;
			const server = await startServer(await pairBrowser(), routes);
			stop = async () => { server.close(); await workbench.stop(); };
			ctx.ui.notify(`PI_WORKSPACE_URL:${server.url}`, "info");
		} catch (error) {
			ctx.ui.notify(`PI_WORKSPACE_ERROR:${error instanceof Error ? error.message : String(error)}`, "error");
			ctx.shutdown();
		}
	});
	pi.on("session_shutdown", async () => { await stop?.(); });
}

export function createWorkspace(ctx: Pick<ExtensionContext, "cwd" | "sessionManager" | "modelRegistry">, notifyRestart: () => void) {
	// Workers must use the same Pi installation as the host, including its model registry implementation.
	const cli = process.argv[1];
	if (!cli) throw new Error("找不到 Pi CLI。请用 Node 版 Pi 启动工作台。");
	const codexQuota = createCodexQuotaReader(ctx.modelRegistry);
	const newSessionModelArgs = () => {
		const models = ctx.modelRegistry.getAvailable().filter(({ id }) => id === "gpt-6.3-astra");
		const model = models.find(({ provider }) => provider === "openai-codex") ?? models.find(({ provider }) => provider === "openai");
		return model ? ["--model", `${model.provider}/${model.id}`] : [];
	};
	const defaultProject = createProject(ctx.cwd, cli, codexQuota, newSessionModelArgs, ctx.sessionManager.getSessionDir());
	const projects = new Map([[directoryKey(ctx.cwd), defaultProject]]);
	const busy = () => [...projects.values()].some((project) => project.busy());
	const routes: WorkspaceHostRoutes = {
		defaultDirectory: ctx.cwd,
		busy,
		restart: () => busy() ? undefined : notifyRestart,
		async project(directory) {
			if (directory === undefined) return defaultProject.routes;
			const cwd = await validateDirectory(directory);
			const key = directoryKey(cwd);
			let project = projects.get(key);
			if (!project) {
				project = createProject(cwd, cli, codexQuota, newSessionModelArgs);
				projects.set(key, project);
			}
			return project.routes;
		},
	};
	return { routes, async stop() { await Promise.allSettled([...projects.values()].map((project) => project.stop())); } };
}

function createProject(cwd: string, cli: string, codexQuota: ReturnType<typeof createCodexQuotaReader>, newSessionModelArgs: () => string[], configuredDir?: string) {
	let storage = configuredDir || undefined;
	const sessionDir = () => storage ??= SessionManager.create(cwd).getSessionDir();
	const keyForCwd = directoryKey(cwd);
	const discover = async () => (await SessionManager.list(cwd, sessionDir(), undefined, AbortSignal.timeout(5000)))
		// Different paths can map to the same Pi storage directory because separators become hyphens.
		.filter((session) => session.cwd && directoryKey(session.cwd) === keyForCwd);
	const findSaved = async (id: string) => (await discover()).find((session) => session.id === id)?.path;
	const active = new Map<string, ReturnType<typeof createWorkspaceWorker>>();
	const opening = new Map<string, Promise<{ id: string } | undefined>>();
	const stopping = new Set<string>();
	const rewriting = new Set<string>();
	let closing = false;
	let cached: SessionInfo[] = [];
	let expires = 0;
	let discovering: Promise<void> | undefined;

	const savedName = ({ name, firstMessage }: SessionInfo) => name || firstMessage.replace(/\s+/g, " ").trim().slice(0, 120) || "未命名会话";

	async function list() {
		if (expires <= Date.now()) {
			discovering ??= discover().then((sessions) => {
				cached = sessions;
				expires = Date.now() + 4000;
			}).finally(() => { discovering = undefined; });
			await discovering;
		}
		const savedDates = new Map(cached.map(({ id, modified }) => [id, modified.toISOString()]));
		return [
			...Array.from(active.values(), (worker) => {
				const info = worker.info();
				return { ...info, modified: info.modified ?? savedDates.get(info.id) };
			}),
			...cached.filter(({ id }) => !active.has(id)).map((session) => ({
				id: session.id, name: savedName(session),
				messageCount: session.messageCount, modified: session.modified.toISOString(), state: "history",
			})),
		].sort((a, b) => (b.modified ?? "").localeCompare(a.modified ?? "") || a.id.localeCompare(b.id));
	}

	const routes: WorkspaceRoutes = {
		cwd,
		get: (id) => stopping.has(id) ? undefined : active.get(id)?.routes,
		list,
		async searchMessages(query, signal) {
			const term = searchTerm(query);
			const result: SearchResults = { matches: [], truncated: false, incomplete: false };
			const sessions = await list();
			const saved = new Map(cached.map((session) => [session.id, session.path]));
			for (const { id, name, modified } of sessions) {
				if (signal.aborted) { result.incomplete = true; break; }
				const worker = active.get(id);
				const path = saved.get(id);
				const limit = searchLimit + 1 - result.matches.length;
				try {
					const hits = worker ? await worker.searchMessages(term, limit, signal)
						: path ? await searchSavedSession(path, id, cwd, term, limit, signal) : [];
					result.matches.push(...hits.map((hit) => ({ ...hit, sessionId: id, name, modified })));
				} catch { result.incomplete = true; }
				if (result.matches.length > searchLimit) {
					result.truncated = true;
					result.matches.length = searchLimit;
					break;
				}
			}
			return result;
		},
		fileMentions: createFileMentionSearch(cwd),
		open(id) {
			if (closing) return Promise.reject(new Error("工作台正在关闭。"));
			const key = id ?? randomUUID();
			const pending = opening.get(key);
			if (pending) return pending;
			if (stopping.has(key)) return Promise.reject(new Error("这场会话正在关闭，请稍后再试。"));
			if (active.has(key)) return Promise.resolve({ id: key });
			const ready = (async () => {
				const file = id ? await findSaved(id) : undefined;
				if (id && !file) return;
				if (closing) throw new Error("工作台正在关闭。");
				await startWorker(key, file);
				return { id: key };
			})().finally(() => opening.delete(key));
			opening.set(key, ready);
			return ready;
		},
		isRewriting: (id) => rewriting.has(id),
		async editPrompt(id, edit) {
			const worker = active.get(id);
			if (!worker || closing || stopping.has(id) || opening.has(id)) return editPromptConflict;
			stopping.add(id);
			rewriting.add(id);
			let versionStarted = false;
			try {
				let target = await worker.promptEditTarget(edit);
				if (!target || active.get(id) !== worker) return editPromptConflict;
				if (!edit.text && !target.hasImages) return { kind: "failed", message: "请输入要重发的内容。" };
				if (target.needsAbort) {
					if (!edit.allowAbort) return { kind: "failed", message: "Pi 已开始工作，请确认是否终止并重发。" };
					try {
						// The abort RPC waits for the run to settle; do not stop the process or rewrite on timeout.
						if (!await worker.routes.abort()) return editPromptConflict;
					} catch {
						return { kind: "failed", message: "无法确认任务已终止。旧版本已保留，请等任务停稳后重试。" };
					}
					target = await worker.promptEditTarget(edit);
				}
				if (!target || active.get(id) !== worker || worker.busy()) return editPromptConflict;
				const { leaf, path, cursor } = target;
				const version = await savedSessionVersion(path);
				if (!version || active.get(id) !== worker || worker.busy()) return editPromptConflict;
				await worker.stop();
				const replacement = await appendPromptVersion(path, sessionDir(), id, cursor, version, { ...edit, leaf });
				if (replacement.kind !== "ready") return replacement;
				versionStarted = true;
				const next = await startWorker(id, path);
				if (!await next.routes.submit(edit.text, replacement.images)) throw new Error("Pi 暂不能接收消息。");
				return { kind: "sent" };
			} catch {
				return versionStarted
					? { kind: "failed", message: "旧版本已保留，但无法确认新提问是否发出。请先查看正文再决定是否重发。" }
					: { kind: "failed", message: "未能新建提问版本，原历史未删除。" };
			} finally {
				expires = 0;
				rewriting.delete(id);
				stopping.delete(id);
			}
		},
		async selectPromptVersion(id, selection) {
			const worker = active.get(id);
			if (!worker || closing || stopping.has(id) || opening.has(id) || worker.busy()) return editPromptConflict;
			stopping.add(id);
			rewriting.add(id);
			try {
				const result = await worker.routes.switchTree({ leaf: selection.leaf, target: selection.target, choice: { kind: "prompt-version", source: selection.source } });
				if (result.kind !== "reopen") return result;
				const { leaf, path, cursor } = await worker.deletionTarget();
				if (!path || selection.leaf !== leaf || active.get(id) !== worker || worker.busy()) return editPromptConflict;
				const version = await savedSessionVersion(path);
				if (!version || active.get(id) !== worker || worker.busy()) return editPromptConflict;
				await worker.stop();
				const selected = await selectPromptVersion(path, sessionDir(), id, cursor, version, selection);
				await startWorker(id, path);
				return selected;
			} catch {
				return { kind: "failed", message: "无法切换提问版本，请重试。" };
			} finally {
				expires = 0;
				rewriting.delete(id);
				stopping.delete(id);
			}
		},
		async renameSession(id, name) {
			// Finish any outstanding list read before invalidating its cache.
			await discovering?.catch(() => {});
			if (closing || stopping.has(id) || opening.has(id)) return { status: 409, message: "会话正在打开或关闭，请稍后重试。" };
			const worker = active.get(id);
			if (worker) return worker.routes.command(`/name ${name}`);
			const path = await findSaved(id);
			if (closing || stopping.has(id) || opening.has(id) || active.has(id)) return { status: 409, message: "会话状态已变化，请稍后重试。" };
			if (!path) return { status: 404, message: "会话已不存在。" };
			try {
				// No worker owns this file. Read and append without yielding to a concurrent open.
				SessionManager.open(path, sessionDir()).appendSessionInfo(name);
				expires = 0;
				return { status: 200 };
			} catch {
				return { status: 422, message: "无法保存会话标题，请检查会话文件是否可写。" };
			}
		},
		async previewDelete(id) {
			if (closing || stopping.has(id) || opening.has(id)) return deleteConflict;
			const worker = active.get(id);
			if (worker) {
				if (worker.busy()) return deleteConflict;
				const { leaf } = await worker.deletionTarget();
				if (closing || stopping.has(id) || active.get(id) !== worker || worker.busy()) return deleteConflict;
				return { status: 200, name: worker.info().name, leaf };
			}
			await list();
			const saved = cached.find((session) => session.id === id);
			if (!saved) return { status: 404, error: "会话已不存在。" };
			const leaf = await savedSessionVersion(saved.path);
			if (closing || active.has(id) || opening.has(id) || stopping.has(id)) return deleteConflict;
			if (leaf === undefined) return { status: 404, error: "会话已不存在。" };
			return { status: 200, name: savedName(saved), leaf };
		},
		async deleteSession(id, expectedLeaf) {
			if (closing || stopping.has(id) || opening.has(id)) return deleteConflict;
			const worker = active.get(id);
			if (worker?.busy()) return deleteConflict;
			stopping.add(id);
			try {
				let path: string | undefined;
				if (worker) {
					const target = await worker.deletionTarget();
					if (active.get(id) !== worker || worker.busy() || target.leaf !== expectedLeaf) return deleteConflict;
					await worker.stop();
					path = target.path;
				} else {
					if (!expectedLeaf.startsWith("saved:")) return deleteConflict;
					path = await findSaved(id);
					if (!path) return { status: 404, error: "会话已不存在。" };
					if (await savedSessionVersion(path) !== expectedLeaf) return deleteConflict;
				}
				const result = await unlinkSessionFile(path);
				await discovering?.catch(() => {});
				if (result.status === 204) cached = cached.filter((item) => item.id !== id);
				return result;
			} finally {
				expires = 0;
				stopping.delete(id);
			}
		},
		async stop(id) {
			const worker = active.get(id);
			if (!worker) return 404;
			if (stopping.has(id) || opening.has(id) || worker.busy()) return 409;
			stopping.add(id);
			try {
				await worker.stop();
			} finally {
				stopping.delete(id);
			}
			return 204;
		},
	};
	async function startWorker(key: string, file?: string) {
		if (closing) throw new Error("工作台正在关闭。");
		const worker = createWorkspaceWorker(key, cli, cwd, [
			"--session-dir", sessionDir(), ...(file ? ["--session", file] : ["--session-id", key, ...newSessionModelArgs()]),
			"-e", fileURLToPath(new URL("workspace-input.ts", import.meta.url)),
		], () => {
			if (active.get(key) === worker) active.delete(key);
			expires = 0;
		}, codexQuota, forkSession);
		active.set(key, worker);
		try {
			await worker.ready();
			return worker;
		} catch {
			await worker.stop();
			throw new Error("Pi 无法启动这场会话，请确认该项目已受信任且 Pi 可正常启动。");
		}
	}

	async function forkSession(source: string, parent: string | null) {
		// Use a separate manager so opening the fork never moves the source worker.
		const manager = parent ? SessionManager.open(source, sessionDir()) : SessionManager.create(cwd, sessionDir());
		const file = parent ? manager.createBranchedSession(parent) : manager.newSession({ parentSession: source });
		if (!file) throw new Error("无法创建分叉会话文件。");
		// A fork before the first question has no conversation yet. Save its lineage explicitly.
		if (!existsSync(file)) {
			const entries = [manager.getHeader(), ...manager.getEntries()];
			writeFileSync(file, `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`, { flag: "wx", mode: 0o600 });
		}
		const next = await routes.open(manager.getSessionId());
		if (!next) throw new Error("找不到分叉会话。");
		return next.id;
	}

	return {
		routes,
		busy: () => closing || opening.size > 0 || stopping.size > 0 || [...active.values()].some((worker) => worker.busy()),
		async stop() {
			closing = true;
			await Promise.allSettled([...active.values()].map((worker) => worker.stop()));
		},
	};
}
