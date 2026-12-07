import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { CURRENT_SESSION_VERSION, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { gistId, isHttpsUrl, readShareRecord, type ShareRecord, writeShareRecord } from "./share-record.ts";

export type ShareMode = "reuse" | "regenerate";
export type ShareResult = { kind: "shared"; url: string; gistUrl?: string } | { kind: "conflict" | "failed"; message: string };
export const shareRpcCommand = "web-workspace-share";
export const shareRpcNotice = "PI_WEB_SHARE_RESULT:";

const run = promisify(execFile);
const shareViewer = "https://pi.dev/session/#";
const radiusGateway = "https://radius.pi.dev";

export async function shareCurrentBranch(pi: ExtensionAPI, ctx: ExtensionContext, leaf: string, mode: ShareMode): Promise<ShareResult> {
	const manager = ctx.sessionManager;
	if (!ctx.isIdle() || ctx.hasPendingMessages() || manager.getLeafId() !== leaf) {
		return { kind: "conflict", message: "会话正在工作或内容已变化，请重新打开分享确认。" };
	}
	const file = manager.getSessionFile();
	if (!file) return { kind: "conflict", message: "请先保存会话，再生成分享链接。" };
	const branch = manager.getBranch();
	if (!branch.some((entry) => entry.type === "message" && entry.message.role === "user")) {
		return { kind: "conflict", message: "这场会话还没有可分享的提问。" };
	}
	const timestamp = new Date().toISOString();
	const activeTools = new Set(pi.getActiveTools());
	const trailing = {
		type: "custom", customType: "pi.share", id: randomUUID().slice(0, 8), parentId: leaf, timestamp,
		data: {
			systemPrompt: ctx.getSystemPrompt(),
			tools: pi.getAllTools().filter(({ name }) => activeTools.has(name)).map(({ name, description, parameters }) => ({ name, description, parameters })),
		},
	};
	// Capture the confirmed branch before awaiting auth or external tools; later messages must not be uploaded.
	const header = { type: "session", version: CURRENT_SESSION_VERSION, id: manager.getSessionId(), timestamp, cwd: manager.getCwd() };
	const snapshot = [header, ...branch.map((entry, index) => ({ ...entry, parentId: branch[index - 1]?.id ?? null }))]
		.map((entry) => JSON.stringify(entry)).join("\n");
	const signal = AbortSignal.timeout(75_000);
	try {
		const previous = await readShareRecord(file);
		if (mode === "regenerate" && !previous) return { kind: "conflict", message: "找不到原分享链接，请重新打开分享弹窗。" };
		if (mode === "reuse" && previous?.leaf === leaf) {
			return { kind: "shared", url: previous.url, gistUrl: previous.destination === "gist" ? previous.gistUrl : undefined };
		}
		if (mode === "reuse" && previous?.destination === "radius") {
			return { kind: "conflict", message: "现有 Radius 链接是旧快照，不能原址更新。" };
		}
		// Regeneration creates a new snapshot at the same destination, without revoking the old link.
		const destination = previous?.destination ?? pi.getSettings().sessionShareDestination ?? "auto";
		const result = destination === "gist"
			? await shareToGist(`${snapshot}\n`, ctx.cwd, signal, mode === "reuse" && previous?.destination === "gist" ? previous : undefined)
			: await createShare(destination, ctx, snapshot, JSON.stringify(trailing), signal);
		if (result.kind === "shared") {
			const { url, gistUrl } = result;
			await writeShareRecord(file, gistUrl ? { destination: "gist", leaf, url, gistUrl } : { destination: "radius", leaf, url });
		}
		return result;
	} catch {
		return { kind: "failed", message: "无法确认分享或保存链接是否成功。请先检查分享服务，再决定是否重试。" };
	}
}

async function createShare(destination: "radius" | "auto", ctx: ExtensionContext, snapshot: string, metadata: string, signal: AbortSignal): Promise<ShareResult> {
	if (ctx.modelRegistry.getProvider("radius")) {
		const auth = (await ctx.modelRegistry.getProviderAuth("radius"))?.auth;
		const authorization = Object.entries(auth?.headers ?? {}).find(([name]) => name.toLowerCase() === "authorization")?.[1];
		const token = auth?.apiKey || (typeof authorization === "string" ? /^Bearer\s+(.+)$/iu.exec(authorization)?.[1] : undefined);
		if (token) return await shareToRadius(`${snapshot}\n${metadata}\n`, token, signal);
	}
	if (destination === "radius") return { kind: "failed", message: "请先在 Pi 中运行 /login radius 登录 Radius。" };
	return shareToGist(`${snapshot}\n`, ctx.cwd, signal);
}

async function shareToRadius(body: string, token: string, signal: AbortSignal): Promise<ShareResult> {
	const url = new URL("/v1/artifacts", radiusGateway);
	url.searchParams.set("visibility", "organization");
	url.searchParams.set("title", "Pi session");
	const response = await fetch(url, {
		method: "POST", redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(40_000)]),
		headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/x-ndjson" }, body,
	});
	if (!response.ok) return { kind: "failed", message: `Radius 上传失败（HTTP ${response.status}），未改用 GitHub Gist。` };
	const result: unknown = await response.json();
	if (result && typeof result === "object" && "artifact" in result && result.artifact && typeof result.artifact === "object"
		&& "canonical_url" in result.artifact && typeof result.artifact.canonical_url === "string" && isHttpsUrl(result.artifact.canonical_url)) {
		return { kind: "shared", url: result.artifact.canonical_url };
	}
	return { kind: "failed", message: "Radius 未返回有效链接，请先到 Radius 确认是否已上传。" };
}

async function shareToGist(snapshot: string, cwd: string, signal: AbortSignal, previous?: Extract<ShareRecord, { destination: "gist" }>): Promise<ShareResult> {
	const cli = process.argv[1];
	if (!cli) return { kind: "failed", message: "找不到 Pi CLI，无法导出会话。" };
	const options = { cwd, windowsHide: true, signal };
	try {
		await run("gh", ["auth", "status", "--hostname", "github.com"], { ...options, timeout: 10_000 });
	} catch {
		return { kind: "failed", message: "请先安装 GitHub CLI，并运行 gh auth login 登录 GitHub。" };
	}
	const directory = await mkdtemp(join(tmpdir(), "pi-web-share-"));
	try {
		const input = join(directory, "session.jsonl");
		const html = join(directory, "session.html");
		await writeFile(input, snapshot, { mode: 0o600 });
		await run(process.execPath, [cli, "--export", input, html], { ...options, timeout: 20_000 });
		const ghOptions = { ...options, timeout: 40_000, env: { ...process.env, GH_HOST: "github.com", GH_PROMPT_DISABLED: "1" } };
		if (previous) {
			const id = gistId(previous.gistUrl);
			if (!id) return { kind: "failed", message: "找不到原 Gist 的 ID。" };
			await run("gh", ["gist", "edit", id, "--filename", "session.html", html], ghOptions);
			return { kind: "shared", url: previous.url, gistUrl: previous.gistUrl };
		}
		const { stdout } = await run("gh", ["gist", "create", "--public=false", html], ghOptions);
		const gistUrl = stdout.trim();
		const id = gistId(gistUrl);
		const viewer = process.env.PI_SHARE_VIEWER_URL || shareViewer;
		// Pi's viewer parses the Gist ID from location.hash, not the request path.
		const prefix = /^https:\/\/pi\.dev\/session\/?$/.test(viewer) ? shareViewer : viewer;
		const url = `${prefix}${id ?? ""}`;
		if (id && isHttpsUrl(url)) return { kind: "shared", url, gistUrl };
		if (id) return { kind: "shared", url: gistUrl, gistUrl };
		return { kind: "failed", message: "GitHub 未返回有效分享链接，请先查看是否已创建 Gist。" };
	} finally {
		await rm(directory, { recursive: true, force: true }).catch(() => {});
	}
}
