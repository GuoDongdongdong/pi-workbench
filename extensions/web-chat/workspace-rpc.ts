import { spawn } from "node:child_process";
import type { JsonAgentSessionEvent, RpcCommand, RpcExtensionUIRequest, RpcExtensionUIResponse, RpcResponse } from "@earendil-works/pi-coding-agent";

import { workspaceQuestionEnv } from "./questions.ts";

type RpcRecord = RpcResponse | JsonAgentSessionEvent | RpcExtensionUIRequest;
type Reply<T extends RpcCommand["type"]> = Extract<RpcResponse, { command: T; success: true }>;

export function startRpcWorker(command: string, cwd: string, args: string[], onEvent: (event: Exclude<RpcRecord, RpcResponse>) => void, onClose: () => void) {
	const child = spawn(process.execPath, [command, "--mode", "rpc", ...args], {
		cwd, stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, [workspaceQuestionEnv]: "1" },
	});
	const pending = new Map<string, (result?: RpcResponse) => void>();
	let nextId = 0;
	let buffer = "";
	let closed = false;
	const stopped = Promise.withResolvers<void>();
	child.stdout.setEncoding("utf8");
	child.stdout.on("data", (chunk: string) => {
		buffer += chunk;
		let newline = buffer.indexOf("\n");
		while (newline !== -1) {
			const line = buffer.slice(0, newline);
			buffer = buffer.slice(newline + 1);
			let record: RpcRecord;
			try {
				// Trusted child running the installed Pi version. Stdout is framed as RPC JSONL.
				record = JSON.parse(line) as RpcRecord;
			} catch {
				newline = buffer.indexOf("\n");
				continue;
			}
			if (record.type === "response") {
				if (record.id) pending.get(record.id)?.(record);
			} else {
				onEvent(record);
			}
			newline = buffer.indexOf("\n");
		}
	});
	child.stdin.on("error", finish);
	child.once("error", finish);
	child.once("close", () => {
		finish();
		stopped.resolve();
	});

	function finish() {
		if (closed) return;
		closed = true;
		for (const complete of pending.values()) complete();
		onClose();
	}

	return {
		request<T extends RpcCommand>(command: T, { timeout = 30_000 }: { timeout?: number | null } = {}): Promise<Reply<T["type"]>> {
			if (closed) return Promise.reject(new Error("Pi 会话进程已退出。"));
			const id = String(++nextId);
			return new Promise((resolve, reject) => {
				const timer = timeout === null ? undefined : setTimeout(() => {
					pending.delete(id);
					reject(new Error("Pi 未在时限内响应。"));
				}, timeout);
				pending.set(id, (response) => {
					pending.delete(id);
					clearTimeout(timer);
					if (!response?.success) reject(new Error(response?.error || "Pi 会话进程已退出。"));
					// Request ids correlate this response to the command's tagged result.
					else resolve(response as Reply<T["type"]>);
				});
				child.stdin.write(`${JSON.stringify({ ...command, id })}\n`);
			});
		},
		respond(response: RpcExtensionUIResponse) {
			if (!closed) child.stdin.write(`${JSON.stringify(response)}\n`);
		},
		async stop() {
			child.stdin.end();
			const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
			try {
				await stopped.promise;
			} finally {
				clearTimeout(timer);
			}
		},
	};
}
