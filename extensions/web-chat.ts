import { type ChildProcess, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerLauncherSetup } from "./web-chat/launcher-setup.ts";

export default function webChat(pi: ExtensionAPI) {
	registerLauncherSetup(pi);
	let workspace: ChildProcess | undefined;
	pi.registerCommand("web-chat", {
		description: "启动当前项目的网页工作台",
		handler: async (_args, ctx) => {
			if (workspace) {
				ctx.ui.notify("工作台已启动或正在启动：http://localhost:3142", "info");
				return;
			}
			const script = fileURLToPath(new URL("./web-chat/workspace.mjs", import.meta.url));
			const child = spawn(process.execPath, [script, "command", process.argv[1]], {
				cwd: ctx.cwd,
				stdio: ["pipe", "pipe", "ignore"],
				windowsHide: true,
			});
			workspace = child;
			child.stdin.on("error", () => {});
			child.once("error", (error) => ctx.ui.notify(error.message, "error"));
			createInterface({ input: child.stdout }).on("line", (line) => {
				if (line === "PI_WORKSPACE_READY") {
					ctx.ui.notify("Pi 工作台：http://localhost:3142", "info");
				} else if (line === "PI_WORKSPACE_OPEN_FAILED") {
					ctx.ui.notify("无法自动打开浏览器，请访问 http://localhost:3142", "warning");
				} else if (line.startsWith("PI_WORKSPACE_ERROR:")) {
					ctx.ui.notify(JSON.parse(line.slice("PI_WORKSPACE_ERROR:".length)), "error");
				}
			});
			child.once("close", () => { workspace = undefined; });
		},
	});
	pi.on("session_shutdown", async () => { workspace?.stdin?.end(); });
}
