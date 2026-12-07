import type { ImageContent } from "@earendil-works/pi-ai";
import { randomUUID } from "node:crypto";
import { relative } from "node:path";
import type { JsonAgentSessionEvent, RpcExtensionUIRequest, SessionEntry, SessionStats } from "@earendil-works/pi-coding-agent";
import { forkConflict, forkQuestion } from "./fork-session.ts";
import { createCompactionTask } from "./compaction.ts";
import { parseQuestionBatchResponse, parseQuestionResponse, type QuestionBatch, readWorkspaceQuestion, type WebQuestion } from "./questions.ts";
import type { ChatRoutes } from "./server.ts";
import { indexPromptVersions, type PromptEdit, type PromptVersions } from "./edit-prompt.ts";
import { describeTree, treeRpcCommand, treeRpcNotice, type TreeNavigation, type TreeResult } from "./session-tree.ts";
import { isHttpsUrl, readShareRecord } from "./share-record.ts";
import { type ShareMode, type ShareResult, shareRpcCommand, shareRpcNotice } from "./share.ts";
import { type CommandResult, modelChoices, stepThinkingLevel, webCommands } from "./slash-commands.ts";
import { displayBranch, type DisplayMessage } from "./transcript.ts";
import { createUpdates } from "./updates.ts";
import { matchMessage, type MessageMatch } from "./session-search.ts";
import { startRpcWorker } from "./workspace-rpc.ts";

type Dialog = Extract<RpcExtensionUIRequest, { method: "select" | "input" | "confirm" | "editor" }>;

export function createWorkspaceWorker(id: string, cli: string, cwd: string, args: string[], onClose: () => void, codexQuota: ChatRoutes["codexQuota"], forkSession: (file: string, parent: string | null) => Promise<string>) {
	let running = false;
	let completionId: string | undefined;
	let completedAt: number | undefined;
	let lastMessageAt = 0;
	let activitySince: number | undefined;
	let turn = 0;
	let phase = "等待 Pi 输出";
	let submitting = 0;
	let sharing: { id: string; resolve: (result: ShareResult) => void } | undefined;
	let treeSwitch: { prefix: string; resolve: (result: TreeResult) => void } | undefined;
	let compacting = false;
	let stopping = false;
	let steering: ReturnType<typeof sendSteering> | undefined;
	let dialog: Dialog | undefined;
	let dialogTimer: ReturnType<typeof setTimeout> | undefined;
	let question: WebQuestion | QuestionBatch | undefined;
	let name: string | undefined;
	let firstPrompt: string | undefined;
	let notice: string | undefined;
	let version = 0;
	let loadedVersion = -1;
	let cursor: string | undefined;
	let leaf = "";
	let sessionFile: string | undefined;
	const entries = new Map<string, SessionEntry>();
	const live: string[] = [];
	const activeTools = new Map<string, string>();
	const updates = createUpdates();
	const compaction = createCompactionTask(() => { version++; updates.notify(); }, () => recordCompletion(Date.now()));
	let history: DisplayMessage[] = [];
	let promptVersions: Record<string, PromptVersions> = {};
	let usage = { model: undefined as string | undefined, thinking: "", context: undefined as SessionStats["contextUsage"], totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 } };
	let refreshing: Promise<void> | undefined;
	const client = startRpcWorker(cli, cwd, args, onEvent, () => {
		sharing?.resolve({ kind: "failed", message: "Pi 已退出，无法确认分享是否成功。" });
		treeSwitch?.resolve({ kind: "failed", message: "Pi 会话进程已退出。" });
		clearDialog();
		onClose();
	});
	const canAbort = () => running || submitting > 0 || compacting || !!dialog;
	const busy = () => canAbort() || compaction.running || stopping || !!steering || !!sharing || !!treeSwitch;
	const canSteer = () => running && !compacting && !dialog && !stopping && !steering;
	const displayName = () => name || firstPrompt || "新会话";

	const routes: ChatRoutes = {
		codexQuota,
		sessionId: id,
		subscribe: updates.subscribe,
		async snapshot(knownLeaf) {
			await refresh();
			const tool = [...activeTools.values()].at(-1);
			return {
				sessionId: id, name: displayName(), leaf, busy: busy(), question, usage, notice, completionId, completedAt,
				activitySince: busy() ? activitySince : undefined,
				compaction: compaction.status,
				activity: sharing ? "正在分享会话" : compacting || compaction.running ? "正在压缩上下文" : tool ? `正在运行工具：${tool}`
					: running ? `${turn ? `第 ${turn} 步 · ` : ""}${phase}` : submitting ? "正在提交消息" : undefined,
				canAbort: canAbort(), canSteer: canSteer(), stopping,
				live: live.some(Boolean) ? { id: "live", role: "assistant", label: "Pi", blocks: [{ type: "text", text: live.join("\n") }] } : undefined,
				history: knownLeaf === leaf ? undefined : history,
				promptVersions: knownLeaf === leaf ? undefined : promptVersions,
			};
		},
		listCommands: async () => webCommands((await client.request({ type: "get_commands" })).data.commands.filter(({ name }) => name !== shareRpcCommand && name !== treeRpcCommand))
			.map((item) => item.name === "reload" ? { name: "reload", description: "确认后重启独立工作台" } : item),
		async listExtensions() {
			try {
				const { data } = await client.request({ type: "get_extensions" });
				return { paths: data.paths.map(displayExtensionPath), complete: true };
			} catch (error) {
				if (!(error instanceof Error) || !error.message.startsWith("Unknown command:")) throw error;
				const { data } = await client.request({ type: "get_commands" });
				const paths = new Set(data.commands.filter(({ source }) => source === "extension").map(({ sourceInfo }) => displayExtensionPath(sourceInfo.path)));
				return { paths: [...paths], complete: false };
			}
		},
		command,
		share: shareBranch,
		async shareRecord() {
			await refresh();
			return readShareRecord(sessionFile);
		},
		async tree() {
			await refresh();
			return describeTree(entries.values(), leaf);
		},
		switchTree: navigateBranch,
		async fork(expectedLeaf, target) {
			if (busy()) return forkConflict;
			await refreshing;
			await refresh();
			if (busy() || leaf !== expectedLeaf) return forkConflict;
			const question = forkQuestion(entries.get(target));
			if (!sessionFile || !question) return { kind: "failed", message: "找不到这条提问。" };
			try {
				const id = await forkSession(sessionFile, question.parent);
				return { kind: "forked", id, draft: question.draft };
			} catch {
				return { kind: "failed", message: "无法创建分叉会话，原会话未更改。" };
			}
		},
		submit: async (prompt, images) => {
			if (busy()) return false;
			await sendPrompt(prompt.startsWith("/") ? `/${prompt}` : prompt, { images });
			return true;
		},
		answerQuestion: answer,
		async steer(prompt, images) {
			if (!canSteer()) return "busy";
			steering = sendSteering(prompt, images);
			try {
				return await steering;
			} finally {
				steering = undefined;
			}
		},
		async abort() {
			if (!canAbort() || stopping) return false;
			stopping = true;
			try {
				await steering?.catch(() => {});
				// RPC abort alone can start queued messages in a new run.
				await client.request({ type: "clear_queue" });
				const aborted = client.request({ type: "abort" });
				if (dialog) {
					client.respond({ type: "extension_ui_response", id: dialog.id, cancelled: true });
					clearDialog();
				}
				await aborted;
				return true;
			} finally {
				stopping = false;
			}
		},
	};

	return {
		routes,
		ready: refresh,
		async searchMessages(term: RegExp, limit: number, signal: AbortSignal) {
			await refresh();
			signal.throwIfAborted();
			const matches: MessageMatch[] = [];
			for (let i = history.length - 1; i >= 0 && matches.length < limit; i--) {
				const { id, role, blocks } = history[i];
				if (role !== "user" && role !== "assistant") continue;
				const hit = matchMessage(id, role, blocks.flatMap((block) => block.type === "text" ? [block.text] : []).join(" "), term);
				if (hit) matches.push(hit);
			}
			return matches;
		},
		async deletionTarget() {
			// A snapshot started before the last turn settled may still be loading.
			await refreshing;
			await refresh();
			return { leaf, path: sessionFile, cursor };
		},
		async promptEditTarget(edit: PromptEdit) {
			await refreshing;
			await refresh();
			if (!sessionFile || stopping || sharing || treeSwitch || compaction.running || submitting) return;
			if (history.findLast(({ role }) => role === "user")?.id !== edit.target) return;
			let confirmedBranch = false;
			for (let node = entries.get(leaf); node; node = node.parentId ? entries.get(node.parentId) : undefined) {
				// Replies can advance the leaf while editing, but an unrelated branch cannot replace it.
				if (node.id === edit.leaf) confirmedBranch = true;
				if (node.type !== "message" || node.message.role !== "user") continue;
				if (!confirmedBranch || node.id !== edit.target) return;
				const content = node.message.content;
				const hasImages = typeof content !== "string" && content.some(({ type }) => type === "image");
				return { leaf, path: sessionFile, cursor, hasImages, needsAbort: canAbort() };
			}
		},
		stop: client.stop,
		busy,
		info: () => ({ id, name: displayName(), modified: lastMessageAt ? new Date(lastMessageAt).toISOString() : undefined, completionId, completedAt, state: question ? "waiting" : busy() ? "running" : "idle" }),
	};

	function displayExtensionPath(path: string) {
		if (!path.startsWith("/")) return path;
		const local = relative(cwd, path);
		return local.startsWith("../") ? path : local;
	}

	function recordCompletion(time: number | undefined) {
		completionId = randomUUID();
		completedAt = time;
	}

	function onEvent(event: JsonAgentSessionEvent | RpcExtensionUIRequest) {
		switch (event.type) {
			case "agent_start": compaction.clearResult(); running = true; activitySince ??= Date.now(); break;
			case "turn_start": turn++; phase = "等待模型响应"; break;
			case "auto_retry_start": phase = `等待重试（${event.attempt}/${event.maxAttempts}）`; break;
			case "auto_retry_end": phase = "等待模型响应"; break;
			case "agent_settled":
				// Record the end on the worker so polling cannot miss a short run in another tab.
				if (running) recordCompletion(event.aborted ? undefined : Date.now());
				running = false; activitySince = undefined; turn = 0; phase = "等待 Pi 输出";
				live.length = 0; activeTools.clear(); clearDialog(); version++;
				break;
			case "tool_execution_start": activeTools.set(event.toolCallId, event.toolName); break;
			case "tool_execution_end": activeTools.delete(event.toolCallId); break;
			case "compaction_start": compacting = true; break;
			case "compaction_end": compacting = false; version++; break;
			case "message_start": if (event.message.role === "assistant") live.length = 0; break;
			case "message_end":
				if (event.message.role === "assistant") live.length = 0;
				if (event.message.role === "user" || event.message.role === "assistant") {
					lastMessageAt = Math.max(lastMessageAt, event.message.timestamp);
				}
				version++;
				break;
			case "entry_appended": case "session_info_changed": case "thinking_level_changed": version++; break;
			case "message_update": {
				const delta = event.assistantMessageEvent;
				if (delta.type === "text_delta") {
					live[delta.contentIndex] = (live[delta.contentIndex] ?? "") + delta.delta;
					phase = "正在生成回复";
				} else if (delta.type === "text_end") live[delta.contentIndex] = delta.content;
				else if (delta.type === "thinking_start") phase = "等待模型响应";
				else if (delta.type === "toolcall_start") phase = `正在准备工具：${delta.toolName}`;
				else return;
				break;
			}
			case "extension_ui_request": {
				if (event.method === "notify") {
					if (event.message.startsWith(treeRpcNotice)) {
						if (treeSwitch && event.message.startsWith(treeSwitch.prefix)) {
							// The correlated notice comes from workspace-input in the trusted RPC child.
							try { treeSwitch.resolve(JSON.parse(event.message.slice(treeSwitch.prefix.length)) as TreeResult); } catch { /* Ignore malformed notices. */ }
						}
						return;
					}
					if (event.message.startsWith(shareRpcNotice)) {
						acceptShareNotice(event.message.slice(shareRpcNotice.length));
						return;
					}
					if (event.message === "Extension loaded!" && event.notifyType !== "warning" && event.notifyType !== "error") return;
					notice = event.message;
				}
				else if (event.method === "select" || event.method === "confirm" || event.method === "input" || event.method === "editor") {
					// Pi's RPC UI can issue overlapping dialogs. Don't leave an invisible prompt blocking this session.
					if (dialog || stopping) {
						client.respond({ type: "extension_ui_response", id: event.id, cancelled: true });
						break;
					}
					dialog = event;
					const toolQuestion = event.method === "input" ? readWorkspaceQuestion(event.title) : undefined;
					question = toolQuestion ?? {
						id: event.id, question: event.method === "confirm" ? `${event.title}\n${event.message}` : event.title,
						position: 1, total: 1,
						options: event.method === "select" ? event.options : event.method === "confirm" ? ["确认", "拒绝"] : undefined,
						allowText: event.method === "input" || event.method === "editor",
						prefill: event.method === "editor" ? event.prefill : undefined,
					};
					if (event.method !== "editor" && event.timeout !== undefined) dialogTimer = setTimeout(clearDialog, event.timeout);
				}
				break;
			}
			default: return;
		}
		updates.notify();
	}

	function clearDialog() {
		clearTimeout(dialogTimer);
		dialogTimer = undefined;
		question = undefined;
		dialog = undefined;
	}

	function answer(body: string): 204 | 400 | 409 {
		if (!question || !dialog) return 409;
		if (question.kind === "batch") {
			const reply = parseQuestionBatchResponse(body, question);
			if (typeof reply === "number") return reply;
			const { id } = dialog;
			const value = JSON.stringify({ id: question.id, ...reply });
			clearDialog();
			client.respond(reply.kind === "cancel" ? { type: "extension_ui_response", id, cancelled: true } : { type: "extension_ui_response", id, value });
			return 204;
		}
		const answer = parseQuestionResponse(body, question);
		if (typeof answer === "number") return answer;
		const { id, method } = dialog;
		const choice = answer.kind === "option" ? question.options?.[answer.index] : undefined;
		clearDialog();
		const type = "extension_ui_response";
		if (answer.kind === "cancel") client.respond({ type, id, cancelled: true });
		else if (method === "confirm" && answer.kind === "option") client.respond({ type, id, confirmed: answer.index === 0 });
		else if (answer.kind === "text") client.respond({ type, id, value: answer.text });
		else if (choice !== undefined) client.respond({ type, id, value: choice });
		return 204;
	}

	async function navigateBranch(navigation: TreeNavigation): Promise<TreeResult> {
		if (busy()) return { kind: "conflict", message: "请等当前会话空闲后再切换分支。" };
		const id = randomUUID();
		const { promise, resolve } = Promise.withResolvers<TreeResult>();
		treeSwitch = { prefix: `${treeRpcNotice}${id}:`, resolve };
		updates.notify();
		const failed: TreeResult = { kind: "failed", message: "Pi 未能切换分支，请重新打开 /tree。" };
		try {
			const { data: { commands } } = await client.request({ type: "get_commands" });
			// Do not send internal commands as prompts if the worker failed to load its bridge.
			if (!commands.some(({ name, source }) => name === treeRpcCommand && source === "extension")) return failed;
			const payload = Buffer.from(JSON.stringify(navigation)).toString("base64url");
			await client.request({ type: "prompt", message: `/${treeRpcCommand} ${id} ${payload}` }, { timeout: null });
			return await promise;
		} catch {
			return failed;
		} finally {
			treeSwitch = undefined;
			version++;
			updates.notify();
		}
	}

	async function shareBranch(expectedLeaf: string, mode: ShareMode): Promise<ShareResult> {
		if (busy()) return { kind: "conflict", message: "请等当前会话空闲后再分享。" };
		const id = randomUUID();
		const { promise, resolve } = Promise.withResolvers<ShareResult>();
		sharing = { id, resolve };
		updates.notify();
		const timer = setTimeout(() => resolve({ kind: "failed", message: "未及时收到分享结果，请先检查分享服务。" }), 80_000);
		try {
			const { data: { commands } } = await client.request({ type: "get_commands" });
			// Without the bridge, RPC would interpret the command as a user prompt.
			if (!commands.some(({ name, source }) => name === shareRpcCommand && source === "extension")) {
				return { kind: "failed", message: "当前 Pi 没有加载网页分享扩展，请重新打开会话。" };
			}
			await client.request({ type: "prompt", message: `/${shareRpcCommand} ${id} ${mode} ${Buffer.from(expectedLeaf).toString("base64url")}` }, { timeout: 80_000 });
			return await promise;
		} catch {
			return { kind: "failed", message: "Pi 未能处理分享请求。" };
		} finally {
			clearTimeout(timer);
			sharing = undefined;
			updates.notify();
		}
	}

	function acceptShareNotice(text: string) {
		if (!sharing) return;
		try {
			const event: unknown = JSON.parse(text);
			if (!event || typeof event !== "object" || !("id" in event) || event.id !== sharing.id || !("result" in event)) return;
			const { result } = event;
			if (!result || typeof result !== "object" || !("kind" in result)) return;
			if (result.kind === "shared" && "url" in result && typeof result.url === "string" && isHttpsUrl(result.url)) {
				const gistUrl = "gistUrl" in result && typeof result.gistUrl === "string" && isHttpsUrl(result.gistUrl) ? result.gistUrl : undefined;
				sharing.resolve({ kind: "shared", url: result.url, gistUrl });
			} else if ((result.kind === "failed" || result.kind === "conflict") && "message" in result && typeof result.message === "string") {
				sharing.resolve({ kind: result.kind, message: result.message });
			}
		} catch { /* Ignore unrelated or malformed RPC notifications. */ }
	}

	async function sendSteering(prompt: string, images?: ImageContent[]) {
		const message = prompt.startsWith("/") ? `/${prompt}` : prompt;
		return (await client.request({ type: "steer", message, images })).data.disposition;
	}

	async function sendPrompt(message: string, options?: { streamingBehavior?: "steer"; images?: ImageContent[] }) {
		submitting++;
		notice = undefined;
		updates.notify();
		try {
			const { data } = await client.request({ type: "prompt", message, ...options });
			if (data.disposition === "queued") notice = "已加入引导队列，Pi 会在当前步骤结束后读取。";
		} finally {
			submitting--;
			version++;
			updates.notify();
		}
	}

	async function command(input: string): Promise<CommandResult> {
		const match = /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(input);
		if (!match) return { status: 400, message: "请输入命令名称。" };
		const [, key, args = ""] = match;
		if (key === shareRpcCommand || key === treeRpcCommand) return { status: 404, message: "未找到此命令。" };
		if (key === "resume") return { status: 200, action: "sessions" };
		if (key === "session") return { status: 200, action: "usage" };
		if (stopping || sharing || treeSwitch || dialog) return { status: 409, message: "请等当前操作结束后再运行此命令。" };
		try {
			switch (key) {
				case "name":
					if (args) {
						await client.request({ type: "set_session_name", name: args });
						name = args;
						updates.notify();
					}
					return { status: 200, message: `会话名称：${displayName()}` };
				case "model": {
					if (!args) {
						const [{ data: { models } }, { data: { model } }] = await Promise.all([
							client.request({ type: "get_available_models" }), client.request({ type: "get_state" }),
						]);
						return modelChoices(models, model ? `${model.provider}/${model.id}` : undefined);
					}
					const split = args.indexOf("/");
					if (split <= 0) return { status: 400, message: "用法：/model <provider/model>" };
					await client.request({ type: "set_model", provider: args.slice(0, split), modelId: args.slice(split + 1) });
					return { status: 200, message: `模型已切换到 ${args}` };
				}
				case "thinking":
					if (args === "prev" || args === "next") {
						const [{ data: state }, { data: { levels } }] = await Promise.all([
							client.request({ type: "get_state" }), client.request({ type: "get_available_thinking_levels" }),
						]);
						if (stopping || sharing || dialog) return { status: 409, message: "请等当前操作结束后再调整思考等级。" };
						const level = state.model?.reasoning ? stepThinkingLevel(levels, state.thinkingLevel, args) : undefined;
						if (level !== undefined) await client.request({ type: "set_thinking_level", level });
						return { status: 200 };
					}
					if (!args) return { status: 200, message: `思考级别：${usage.thinking || "off"}` };
					if (args !== "off" && args !== "minimal" && args !== "low" && args !== "medium" && args !== "high" && args !== "xhigh" && args !== "max") {
						return { status: 400, message: "思考级别无效。" };
					}
					await client.request({ type: "set_thinking_level", level: args });
					return { status: 200, message: "思考级别已更新。" };
				case "compact":
					if (submitting || steering || compacting || compaction.running) return { status: 409, message: "请等当前提交或压缩结束后再重试。" };
					// Unlike short RPC queries, this command waits for a model-generated summary.
					return compaction.start(() => client.request({ type: "compact", customInstructions: args || undefined }, { timeout: null }));
			}
			const { commands } = (await client.request({ type: "get_commands" })).data;
			const item = webCommands(commands).find(({ name }) => name === key);
			if (item?.terminal) return { status: 400, message: `/${key} 不适用于独立工作台。` };
			const registered = commands.find(({ name }) => name === key);
			if (!registered) return { status: 404, message: `未找到命令 /${key}。` };
			// Extension commands dispatch before Pi checks streaming/compaction; skills and templates need the prompt path.
			if (stopping || sharing || dialog || (registered.source !== "extension" && (compacting || compaction.running))) {
				return { status: 409, message: "请等当前操作结束后再运行此命令。" };
			}
			// Release the HTTP request before an extension can block on a browser dialog.
			void sendPrompt(input, { streamingBehavior: "steer" }).catch((error: unknown) => { notice = error instanceof Error ? error.message : "未能执行命令。"; });
			return { status: 202 };
		} catch (error) {
			return { status: 422, message: error instanceof Error ? error.message : "未能执行命令。" };
		} finally {
			version++;
		}
	}

	function refresh() {
		if (version === loadedVersion) return Promise.resolve();
		refreshing ??= refreshFromPi().finally(() => { refreshing = undefined; });
		return refreshing;
	}


	async function refreshFromPi() {
		const revision = version;
		const [{ data: state }, { data: snapshot }, { data: stats }] = await Promise.all([
			client.request({ type: "get_state" }), client.request({ type: "get_entries", since: cursor }), client.request({ type: "get_session_stats" }),
		]);
		if (state.sessionId !== id) throw new Error("Pi 返回了不同的会话 ID。");
		for (const entry of snapshot.entries) {
			entries.set(entry.id, entry);
			if (entry.type !== "message" || (entry.message.role !== "user" && entry.message.role !== "assistant")) continue;
			const timestamp = entry.message.timestamp ?? Date.parse(entry.timestamp);
			if (Number.isFinite(timestamp)) lastMessageAt = Math.max(lastMessageAt, timestamp);
		}
		cursor = snapshot.entries.at(-1)?.id ?? cursor;
		name = state.sessionName;
		sessionFile = state.sessionFile;
		const nextLeaf = snapshot.leafId ?? "";
		if (leaf !== nextLeaf) {
			const branch: SessionEntry[] = [];
			for (let node = entries.get(nextLeaf); node; node = node.parentId ? entries.get(node.parentId) : undefined) branch.push(node);
			history = displayBranch(branch.reverse());
			const versions = indexPromptVersions(entries.values());
			promptVersions = {};
			for (const row of history) {
				const group = row.role === "user" ? versions.versions(row.id) : undefined;
				if (group) promptVersions[row.id] = group;
			}
			const first = history.find((row) => row.role === "user")?.blocks.find((block) => block.type === "text");
			firstPrompt = first?.text.replace(/\s+/g, " ").trim().slice(0, 120);
			leaf = nextLeaf;
		}
		usage = {
			model: state.model ? `${state.model.provider}/${state.model.id}` : undefined,
			thinking: state.thinkingLevel,
			context: stats.contextUsage,
			totals: { ...stats.tokens, cost: stats.cost },
		};
		loadedVersion = revision;
	}
}
