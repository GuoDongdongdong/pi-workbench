import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { parseTreeNavigation, switchTree, treeRpcCommand, treeRpcNotice } from "./session-tree.ts";
import { type ShareResult, shareCurrentBranch, shareRpcCommand, shareRpcNotice } from "./share.ts";

export default function workspaceInput(pi: ExtensionAPI) {
	pi.registerCommand(shareRpcCommand, {
		description: "供本地网页工作台调用的分享命令",
		async handler(args, ctx) {
			const match = /^([a-f0-9-]{36}) (reuse|regenerate) ([a-zA-Z0-9_-]+)$/.exec(args);
			if (ctx.mode !== "rpc" || !match) return;
			const [, id, mode, leaf] = match;
			const result: ShareResult = await shareCurrentBranch(pi, ctx, Buffer.from(leaf, "base64url").toString("utf8"), mode === "regenerate" ? "regenerate" : "reuse")
				.catch(() => ({ kind: "failed", message: "无法生成分享链接。" }));
			ctx.ui.notify(`${shareRpcNotice}${JSON.stringify({ id, result })}`, "info");
		},
	});
	pi.registerCommand(treeRpcCommand, {
		description: "供本地网页工作台切换分支",
		async handler(args, ctx) {
			const match = /^([a-f0-9-]{36}) ([a-zA-Z0-9_-]+)$/.exec(args);
			if (ctx.mode !== "rpc" || !match) return;
			const [, id, payload] = match;
			const navigation = parseTreeNavigation(Buffer.from(payload, "base64url").toString("utf8"));
			const result = navigation ? await switchTree(pi, ctx, navigation) : { kind: "failed", message: "分支或总结选项无效。" };
			ctx.ui.notify(`${treeRpcNotice}${id}:${JSON.stringify(result)}`, "info");
		},
	});
	pi.on("input", ({ text }) => {
		// RPC dispatches commands before input hooks. Decode the browser's literal slash only afterwards.
		if (text.startsWith("//")) return { action: "transform", text: text.slice(1) };
	});
}
