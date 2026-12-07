import { access, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type ExtensionAPI, type ExtensionContext, getAgentDir } from "@earendil-works/pi-coding-agent";
import { installedLauncher, launchInstalledWorkbench } from "./launcher-platform.mjs";

const install = "安装桌面启动器";
const dismiss = "不再提示（以后可运行 /web-chat-install）";

/** Offers desktop setup in interactive Pi without running anything during package installation. */
export function registerLauncherSetup(pi: ExtensionAPI) {
	const supported = process.platform === "darwin" || process.platform === "win32";
	pi.on("session_start", async ({ reason }, ctx) => {
		if (reason !== "startup" || ctx.mode !== "tui" || !supported) return;
		const dismissed = join(getAgentDir(), "workbench-launcher-prompt-dismissed");
		if (await access(dismissed).then(() => true, () => false) || await installedLauncher()) return;
		const choice = await ctx.ui.select(`要为当前项目安装 Pi Workbench 桌面启动器吗？\n${ctx.cwd}`, [install, dismiss]);
		if (choice === install) await setupLauncher(pi, ctx);
		else if (choice === dismiss) {
			try {
				await writeFile(dismissed, "", { flag: "a", mode: 0o600 });
			} catch (error) {
				ctx.ui.notify(`无法保存桌面启动器提示设置：${error}`, "warning");
			}
		}
	});

	pi.registerCommand("web-chat-install", {
		description: "安装或打开 Pi Workbench 桌面启动器（仅终端）",
		handler: async (_args, ctx) => {
			if (ctx.mode !== "tui" || !supported) {
				ctx.ui.notify("请在 macOS 或 Windows 的交互式 Pi 中安装桌面启动器。", "warning");
				return;
			}
			const launcher = await installedLauncher();
			if (launcher || await ctx.ui.confirm("安装 Pi Workbench 桌面启动器？", `启动器会记住当前项目：\n${ctx.cwd}`)) {
				await setupLauncher(pi, ctx, launcher);
			}
		},
	});
}

async function setupLauncher(pi: ExtensionAPI, ctx: ExtensionContext, launcher?: Awaited<ReturnType<typeof installedLauncher>>) {
	try {
		if (!launcher) {
			const script = fileURLToPath(new URL("./install-launcher.mjs", import.meta.url));
			ctx.ui.notify("正在安装 Pi Workbench 桌面启动器…", "info");
			const result = await pi.exec(process.execPath, [script], { cwd: ctx.cwd, maxBuffer: 128 * 1024 });
			if (result.code !== 0) {
				ctx.ui.notify(result.stderr.trim() || `安装启动器失败（退出码 ${result.code}）。`, "error");
				return;
			}
			launcher = await installedLauncher();
			if (!launcher) throw new Error("安装完成，但没有找到桌面启动器。");
		}
		if (await ctx.ui.confirm("现在打开 Pi Workbench 吗？", `也可以稍后双击启动器：\n${launcher.path}`)) {
			await launchInstalledWorkbench(launcher);
		}
	} catch (error) {
		ctx.ui.notify(`无法安装或打开 Pi Workbench：${error}`, "error");
	}
}
