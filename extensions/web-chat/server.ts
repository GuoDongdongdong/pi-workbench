import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { ImageContent } from "@earendil-works/pi-ai";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { agentsFile, agentsLimit } from "./agents-file.ts";
import { projectHeader } from "./project-directory.mjs";
import { parseSessionRef, sessionRef } from "./session-ref.js";
import type { SearchResults } from "./session-search.ts";
import { parseImagePrompt } from "./prompt-images.ts";
import { chooseProjectFolder } from "./folder-picker.ts";
import type { CodexQuota } from "./codex-quota.ts";
import type { DeletePreview, DeleteResult } from "./delete-session.ts";
import type { ConfirmedPromptEdit, PromptEditResult, PromptVersionResult, PromptVersionSelection } from "./edit-prompt.ts";
import type { createFileMentionSearch } from "./file-mentions.ts";
import type { ForkResult } from "./fork-session.ts";
import { serveObservability } from "./observability.ts";
import { type describeTree, parseTreeNavigation, type TreeNavigation, type TreeResult } from "./session-tree.ts";
import type { ShareRecord } from "./share-record.ts";
import type { ShareMode, ShareResult } from "./share.ts";
import type { CommandResult, WebCommand } from "./slash-commands.ts";

const defaultPort = 3142;
const maxTextBytes = 64 * 1024;

export type ChatRoutes = {
	sessionId: string;
	snapshot: (knownLeaf: string | null) => object | Promise<object>;
	subscribe: (listener: () => void) => () => void;
	answerQuestion: (body: string) => 204 | 400 | 409;
	abort: () => Promise<boolean>;
	steer: (prompt: string, images?: ImageContent[]) => Promise<"queued" | "handled" | "busy">;
	codexQuota: () => Promise<CodexQuota>;
	fork: (leaf: string, target: string) => Promise<ForkResult>;
	tree: () => ReturnType<typeof describeTree> | Promise<ReturnType<typeof describeTree>>;
	switchTree: (navigation: TreeNavigation) => Promise<TreeResult>;
	share: (leaf: string, mode: ShareMode) => Promise<ShareResult>;
	shareRecord: () => Promise<ShareRecord | undefined>;
	listExtensions: () => Promise<{ paths: string[]; complete: boolean }>;
	listCommands: () => WebCommand[] | Promise<WebCommand[]>;
	command: (input: string) => Promise<CommandResult>;
	submit: (prompt: string, images?: ImageContent[]) => boolean | Promise<boolean>;
};

export type WorkspaceRoutes = {
	cwd: string;
	get: (id: string) => ChatRoutes | undefined;
	list: () => Promise<object[]>;
	searchMessages: (query: string, signal: AbortSignal) => Promise<SearchResults>;
	editPrompt: (id: string, edit: ConfirmedPromptEdit) => Promise<PromptEditResult>;
	selectPromptVersion: (id: string, selection: PromptVersionSelection) => Promise<PromptVersionResult>;
	isRewriting: (id: string) => boolean;
	fileMentions: ReturnType<typeof createFileMentionSearch>;
	open: (id?: string) => Promise<{ id: string } | undefined>;
	stop: (id: string) => Promise<204 | 404 | 409>;
	renameSession: (id: string, name: string) => Promise<CommandResult>;
	previewDelete: (id: string) => Promise<DeletePreview>;
	deleteSession: (id: string, leaf: string) => Promise<DeleteResult>;
};

export type WorkspaceHostRoutes = {
	defaultDirectory: string;
	project: (directory?: string) => Promise<WorkspaceRoutes>;
	busy: () => boolean;
	restart: () => (() => void) | undefined;
	browserPresence?: (open: boolean) => void;
};

export async function startServer(token: string, host: WorkspaceHostRoutes, port = defaultPort, pickFolder = chooseProjectFolder) {
	let address = `localhost:${port}`;
	let origin = `http://${address}`;
	const assets = new Map(
		await Promise.all(
			[
				["/", "view.html", "text/html"],
				["/view.js", "view.js", "text/javascript"],
				["/attachments-view.js", "attachments-view.js", "text/javascript"],
				["/pi-workbench.svg", "pi-workbench.svg", "image/svg+xml"],
				["/browser-presence.js", "browser-presence.js", "text/javascript"],
				["/local-access.js", "local-access.js", "text/javascript"],
				["/observability", "observability.html", "text/html"],
				["/observability.css", "observability.css", "text/css"],
				["/observability-view.js", "observability-view.js", "text/javascript"],
				["/observability-session.js", "observability-session.js", "text/javascript"],
				["/observability-ui.js", "observability-ui.js", "text/javascript"],
				["/extensions-view.js", "extensions-view.js", "text/javascript"],
				["/live-updates.js", "live-updates.js", "text/javascript"],
				["/markdown-view.js", "markdown-view.js", "text/javascript"],
				["/marked.mjs", "vendor/marked.mjs", "text/javascript"],
				["/command-menu.js", "command-menu.js", "text/javascript"],
				["/file-menu.js", "file-menu.js", "text/javascript"],
				["/completion-sound.js", "completion-sound.js", "text/javascript"],
				["/model-picker.js", "model-picker.js", "text/javascript"],
				["/prompt-history.js", "prompt-history.js", "text/javascript"],
				["/quota-view.js", "quota-view.js", "text/javascript"],
				["/question-view.js", "question-view.js", "text/javascript"],
				["/workspace-view.js", "workspace-view.js", "text/javascript"],
				["/agents-view.js", "agents-view.js", "text/javascript"],
				["/project-view.js", "project-view.js", "text/javascript"],
				["/session-search-view.js", "session-search-view.js", "text/javascript"],
				["/session-ref.js", "session-ref.js", "text/javascript"],
				["/restart-view.js", "restart-view.js", "text/javascript"],
				["/share-view.js", "share-view.js", "text/javascript"],
				["/delete-view.js", "delete-view.js", "text/javascript"],
				["/edit-prompt-view.js", "edit-prompt-view.js", "text/javascript"],
				["/rename-view.js", "rename-view.js", "text/javascript"],
				["/tree-view.js", "tree-view.js", "text/javascript"],
				["/fork-view.js", "fork-view.js", "text/javascript"],
				["/view.css", "view.css", "text/css"],
			].map(async ([path, file, type]) => [path, { body: await readFile(new URL(file, import.meta.url)), type }] as const),
		),
	);
	const instance = randomUUID();
	let pendingWrites = 0;
	const sessionWrites = new Map<string, number>();
	let browserPages = 0;
	let restarting = false;
	let pickingFolder = false;
	const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, (req, res) => {
		res.setHeader("Cache-Control", "no-store");
		res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
		res.setHeader("Referrer-Policy", "no-referrer");
		res.setHeader("X-Content-Type-Options", "nosniff");
		res.setHeader(
			"Content-Security-Policy",
			`default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data: ${origin}/pi-workbench.svg; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
		);
		void route(req, res).catch(() => res.writeHead(500).end());
	});
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(port, "127.0.0.1", () => {
			const bound = server.address();
			if (port === 0 && bound && typeof bound === "object") {
				address = `localhost:${bound.port}`;
				origin = `http://${address}`;
			}
			server.off("error", reject);
			resolve();
		});
	});
	return {
		url: `${origin}/#${token}`,
		close() {
			server.close();
			server.closeAllConnections();
		},
	};

	async function route(req: IncomingMessage, res: ServerResponse) {
		// The actual Host and a secret header protect private routes. The fragment is never sent as part of a URL request.
		if (req.headers.host !== address || !req.url?.startsWith("/")) return res.writeHead(403).end();
		const url = new URL(`${origin}${req.url}`);
		const asset = assets.get(url.pathname);
		if (req.method === "GET" && asset) {
			return res.writeHead(200, { "Content-Type": `${asset.type}; charset=utf-8` }).end(asset.body);
		}
		if (url.pathname === "/local-access") {
			// Only a request from the workbench page can bootstrap browser access. No CORS or preflight is allowed.
			if (req.method !== "POST" || req.headers.origin !== origin || req.headers["x-pi-web-chat"] !== "bootstrap") {
				return res.writeHead(403).end();
			}
			return json(res, { token });
		}
		if (req.headers.authorization !== `Bearer ${token}`) return res.writeHead(403).end();
		if (url.pathname === "/pick-project-folder") {
			if (req.method !== "POST") return res.writeHead(405, { Allow: "POST" }).end();
			if (req.headers.origin !== origin) return res.writeHead(403).end();
			if (restarting || pickingFolder) return json(res, { error: "暂时无法打开选择窗口，请关闭已打开的窗口或稍后重试。" }, 409);
			pickingFolder = true;
			const controller = new AbortController();
			const abort = () => controller.abort();
			res.once("close", abort);
			try {
				const cwd = await pickFolder(controller.signal);
				if (!controller.signal.aborted) return cwd ? json(res, { cwd }) : res.writeHead(204).end();
			} catch {
				if (!controller.signal.aborted) return json(res, { error: "无法使用系统文件夹选择窗口，请手动输入项目路径。" }, 503);
			} finally {
				pickingFolder = false;
				res.off("close", abort);
			}
			return;
		}
		if (req.method === "GET" && url.pathname === "/browser-presence") {
			const notify = host.browserPresence;
			if (!notify) return res.writeHead(204).end();
			res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
			res.write(": open\n\n");
			if (++browserPages === 1) notify(true);
			const heartbeat = setInterval(() => {
				if (res.writableLength === 0) res.write(": keepalive\n\n");
			}, 15_000);
			res.once("close", () => {
				clearInterval(heartbeat);
				if (--browserPages === 0) notify(false);
			});
			return;
		}
		if (url.pathname.startsWith("/api/observability/")) {
			return req.method === "GET" ? serveObservability(url, res) : res.writeHead(405).end();
		}
		if (req.method === "GET" && url.pathname === "/workspace-busy") {
			return json(res, { busy: restarting || pendingWrites > 0 || host.busy() });
		}
		if (req.method === "POST" && url.pathname === "/restart") {
			if (req.headers.origin !== origin) return res.writeHead(403).end();
			const restart = !restarting && pendingWrites === 0 ? host.restart() : undefined;
			if (!restart) return json(res, { error: "还有会话在工作或等待回答，请等全部空闲后再重启。" }, 409);
			restarting = true;
			// Let the browser receive the old instance ID before the host closes its sockets.
			res.once("close", restart);
			return json(res, { instance }, 202);
		}
		if (restarting && req.method === "GET" && url.pathname === "/state" && url.searchParams.has("session")) {
			return res.writeHead(503).end();
		}
		const write = req.method === "POST" || req.method === "DELETE";
		if (write && req.headers.origin !== origin) return res.writeHead(403).end();
		const clientId = url.searchParams.get("session");
		const ref = parseSessionRef(clientId);
		if (clientId?.startsWith("@") && !ref) return res.writeHead(400).end();
		const id = ref?.id ?? clientId;
		let workspace: WorkspaceRoutes;
		try {
			const directory = req.headers[projectHeader];
			if (Array.isArray(directory) || (ref && directory !== undefined)) return res.writeHead(400).end();
			workspace = await host.project(ref?.cwd ?? (directory === undefined ? undefined : decodeURIComponent(directory)));
		} catch (error) {
			return json(res, { error: error instanceof URIError ? "项目路径格式无效。" : error instanceof Error ? error.message : "无法读取项目路径。" }, 422);
		}
		const clientSessionId = (raw: string) => ref ? sessionRef(ref.cwd, raw) : raw;
		if (!write) return sessionRoute(req, res, url, workspace, id, clientSessionId);
		if (restarting) return res.writeHead(409).end();
		const writeKey = id ? JSON.stringify([workspace.cwd, id]) : undefined;
		const writes = writeKey ? sessionWrites.get(writeKey) ?? 0 : 0;
		if (id && (workspace.isRewriting(id) || ((url.pathname === "/edit-prompt" || url.pathname === "/prompt-version") && writes))) return res.writeHead(409).end();
		if (writeKey) sessionWrites.set(writeKey, writes + 1);
		pendingWrites++;
		try {
			await sessionRoute(req, res, url, workspace, id, clientSessionId, writeKey);
		} finally {
			pendingWrites--;
			if (writeKey) {
				const remaining = (sessionWrites.get(writeKey) ?? 1) - 1;
				if (remaining) sessionWrites.set(writeKey, remaining);
				else sessionWrites.delete(writeKey);
			}
		}
	}

	async function sessionRoute(req: IncomingMessage, res: ServerResponse, url: URL, workspace: WorkspaceRoutes, id: string | null, clientSessionId: (raw: string) => string, writeKey?: string) {
		if (url.pathname === "/agents-file") {
			const scope = url.searchParams.get("scope");
			if (id !== null || (scope !== "global" && scope !== "project") || (scope === "project" && !req.headers[projectHeader])) return res.writeHead(400).end();
			if (req.method !== "GET" && req.method !== "POST") return res.writeHead(405).end();
			let edit;
			if (req.method === "POST") {
				const version = req.headers["x-pi-version"];
				if (typeof version !== "string") return res.writeHead(400).end();
				const chunks: Buffer[] = [];
				let size = 0;
				for await (const chunk of req) {
					size += chunk.length;
					if (size > agentsLimit) return json(res, { error: "文件不能超过 1 MiB。" }, 413);
					chunks.push(chunk);
				}
				edit = { version, text: Buffer.concat(chunks).toString("utf8") };
			}
			try {
				const result = agentsFile(scope === "global" ? getAgentDir() : workspace.cwd, edit);
				return json(res, result, "error" in result ? 409 : 200);
			} catch {
				return json(res, { error: "无法读写 AGENTS.md，请检查权限和 UTF-8 编码。" }, 422);
			}
		}
		if (url.pathname === "/workspace") {
			if (req.method === "GET") return json(res, { sessions: await workspace.list() });
			if (req.method !== "POST" && req.method !== "DELETE") return res.writeHead(403).end();
			if (req.method === "DELETE") return res.writeHead(id ? await workspace.stop(id) : 400).end();
			try {
				const opened = await workspace.open(id ?? undefined);
				return opened ? json(res, { id: clientSessionId(opened.id) }) : json(res, { error: "当前项目没有这个历史会话。" }, 404);
			} catch (error) {
				return json(res, { error: error instanceof Error ? error.message : "无法打开会话。" }, 422);
			}
		}
		if (req.method === "GET" && url.pathname === "/search-messages") {
			const query = url.searchParams.get("q")?.trim();
			if (id !== null || !query || query.length > 120) return json(res, { error: "请输入 1 到 120 个字符的关键词。" }, 400);
			const abort = new AbortController();
			res.once("close", () => abort.abort());
			const result = await workspace.searchMessages(query, AbortSignal.any([abort.signal, AbortSignal.timeout(12_000)]));
			if (abort.signal.aborted) return;
			return json(res, { ...result, matches: result.matches.map((hit) => ({ ...hit, sessionId: sessionRef(workspace.cwd, hit.sessionId) })) });
		}
		if (req.method === "POST" && url.pathname === "/session") {
			if (!id) return res.writeHead(400).end();
			const length = req.headers["content-length"];
			if (!length || !/^\d+$/.test(length)) return res.writeHead(411).end();
			if (Number(length) > maxTextBytes) return res.writeHead(413, { Connection: "close" }).end();
			req.setEncoding("utf8");
			let body = "";
			for await (const chunk of req) body += chunk;
			const name = body.replace(/[\r\n]+/g, " ").trim();
			if (!name) return json(res, { message: "请输入会话标题。" }, 400);
			const { status, message } = await workspace.renameSession(id, name);
			return json(res, { message }, status);
		}
		if (req.method === "GET" && url.pathname === "/session") {
			if (!id) return res.writeHead(400).end();
			const result = await workspace.previewDelete(id);
			return result.status === 200 ? json(res, { name: result.name, leaf: result.leaf }) : json(res, { error: result.error }, result.status);
		}
		if (req.method === "DELETE" && url.pathname === "/session") {
			const leaf = url.searchParams.get("leaf");
			if (!id || leaf === null) return res.writeHead(400).end();
			const result = await workspace.deleteSession(id, leaf);
			return result.status === 204 ? res.writeHead(204).end() : json(res, { error: result.error }, result.status);
		}
		if (req.method === "GET" && url.pathname === "/state" && id === null) return json(res, { workspace: true, instance, cwd: workspace.cwd, defaultDirectory: host.defaultDirectory });
		if (id && workspace.isRewriting(id)) return res.writeHead(503).end();
		const current = id ? workspace.get(id) : undefined;
		if (!current) return res.writeHead(404).end();
		const isCurrent = () => workspace.get(current.sessionId) === current;
		if (req.method === "GET") {
			if (url.pathname === "/events") {
				res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
				const update = () => {
					if (!isCurrent()) return res.end();
					// Updates are only wakeups: the next snapshot always contains the latest text.
					if (res.writableLength === 0) res.write("data: update\n\n");
				};
				const unsubscribe = current.subscribe(update);
				const heartbeat = setInterval(update, 15_000);
				res.once("close", () => { clearInterval(heartbeat); unsubscribe(); });
				update();
				return;
			}
			if (url.pathname === "/state") {
				const state = await current.snapshot(url.searchParams.get("leaf"));
				return isCurrent() ? json(res, { ...state, sessionId: clientSessionId(current.sessionId) }) : res.writeHead(409).end();
			}
			if (url.pathname === "/codex-quota") {
				const quota = await current.codexQuota();
				return isCurrent() ? json(res, quota) : res.writeHead(409).end();
			}
			if (url.pathname === "/extensions") {
				const result = await current.listExtensions();
				return isCurrent() ? json(res, result) : res.writeHead(409).end();
			}
			if (url.pathname === "/share") {
				const record = await current.shareRecord();
				return isCurrent() ? json(res, { record }) : res.writeHead(409).end();
			}
			if (url.pathname === "/tree") {
				const result = await current.tree();
				return isCurrent() ? json(res, result) : res.writeHead(409).end();
			}
			if (url.pathname === "/file-mentions") {
				const abort = new AbortController();
				res.once("close", () => abort.abort());
				const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(3000)]);
				const result = await workspace.fileMentions(url.searchParams.get("prefix") ?? "", signal);
				if (abort.signal.aborted) return;
				return isCurrent() ? json(res, result) : res.writeHead(409).end();
			}
			if (url.pathname === "/commands") {
				return json(res, await current.listCommands());
			}
			return res.writeHead(404).end();
		}
		if (req.method !== "POST" || !["/prompt", "/steer", "/command", "/answer-question", "/abort", "/share", "/tree", "/fork", "/edit-prompt", "/prompt-version"].includes(url.pathname)) {
			return res.writeHead(405).end();
		}
		if (url.pathname === "/abort") {
			return res.writeHead(await current.abort() ? 204 : 409).end();
		}
		const imagePrompt = (url.pathname === "/prompt" || url.pathname === "/steer")
			&& req.headers["content-type"]?.split(";", 1)[0] === "application/json";
		const length = req.headers["content-length"];
		if (!length || !/^\d+$/.test(length)) return res.writeHead(411).end();
		// Pi applies the selected model's limits to images, not the HTTP text limit.
		if (!imagePrompt && Number(length) > maxTextBytes) return res.writeHead(413, { Connection: "close" }).end();
		req.setEncoding("utf8");
		let body = "";
		for await (const chunk of req) body += chunk;
		body = body.trim();
		if (!body && url.pathname !== "/edit-prompt") return res.writeHead(400).end();
		// An in-flight request for the outgoing session cannot operate on the replacement session.
		if (!isCurrent()) return res.writeHead(409).end();
		if (url.pathname === "/answer-question") return res.writeHead(current.answerQuestion(body)).end();
		if (url.pathname === "/prompt-version") {
			const leaf = url.searchParams.get("leaf");
			const source = url.searchParams.get("source");
			const entryId = /^[a-zA-Z0-9_-]{1,128}$/;
			if (!leaf || !source || !entryId.test(leaf) || !entryId.test(source) || !entryId.test(body)) return res.writeHead(400).end();
			if (!writeKey || sessionWrites.get(writeKey) !== 1) return res.writeHead(409).end();
			const result = await workspace.selectPromptVersion(current.sessionId, { leaf, source, target: body });
			return json(res, result, result.kind === "switched" ? 200 : result.kind === "conflict" ? 409 : 422);
		}
		if (url.pathname === "/edit-prompt") {
			const leaf = url.searchParams.get("leaf");
			const target = url.searchParams.get("target");
			const entryId = /^[a-zA-Z0-9_-]{1,128}$/;
			if (!leaf || !target || !entryId.test(leaf) || !entryId.test(target)) return res.writeHead(400).end();
			if (!writeKey || sessionWrites.get(writeKey) !== 1) return res.writeHead(409).end();
			const allowAbort = url.searchParams.get("abort") === "1";
			const result = await workspace.editPrompt(current.sessionId, { leaf, target, text: body, allowAbort });
			return json(res, result, result.kind === "sent" ? 202 : result.kind === "conflict" ? 409 : 422);
		}
		if (url.pathname === "/fork") {
			const leaf = url.searchParams.get("leaf");
			if (leaf === null || !/^[a-zA-Z0-9_-]{1,128}$/.test(leaf) || !/^[a-zA-Z0-9_-]{1,128}$/.test(body)) return res.writeHead(400).end();
			const result = await current.fork(leaf, body);
			return result.kind === "forked" ? json(res, { ...result, id: clientSessionId(result.id) }) : json(res, result, result.kind === "conflict" ? 409 : 422);
		}
		if (url.pathname === "/tree") {
			const navigation = parseTreeNavigation(body);
			if (!navigation || navigation.choice.kind === "prompt-version") return json(res, { message: "分支或总结选项无效。" }, 400);
			const result = await current.switchTree(navigation);
			return json(res, result, result.kind === "switched" ? 200 : result.kind === "conflict" ? 409 : 422);
		}
		if (url.pathname === "/share") {
			const mode = url.searchParams.get("mode") ?? "reuse";
			if (mode !== "reuse" && mode !== "regenerate") return res.writeHead(400).end();
			const result = await current.share(body, mode);
			return json(res, result, result.kind === "shared" ? 200 : result.kind === "conflict" ? 409 : 422);
		}
		if (url.pathname === "/command") {
			// These commands are handled in the browser, not dispatched as Pi commands.
			if (/^\/(?:quit|share|delete|hotkeys|tree|fork)(?:\s|$)/.test(body)) return json(res, { message: "请在输入框直接运行此网页命令。" }, 400);
			const { status, ...result } = await current.command(body);
			return json(res, result, status);
		}
		const prompt = imagePrompt ? parseImagePrompt(body) : { text: body, images: undefined };
		if (!prompt) return json(res, { error: "图片格式或数据无效，草稿已保留。" }, 422);
		if (Buffer.byteLength(prompt.text) > maxTextBytes) return res.writeHead(413).end();
		const text = prompt.text.trim();
		try {
			if (url.pathname === "/steer") {
				const disposition = await current.steer(text, prompt.images);
				if (disposition === "busy") return res.writeHead(409).end();
				return json(res, { disposition }, 202);
			}
			return res.writeHead(await current.submit(text, prompt.images) ? 202 : 409).end();
		} catch (error) {
			return json(res, { error: error instanceof Error ? error.message : "未能发送。" }, 422);
		}
	}
}

function json(res: ServerResponse, body: object, status = 200) {
	return res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" }).end(JSON.stringify(body));
}
