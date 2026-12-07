import { type ExtensionAPI, getAgentDir } from "@earendil-works/pi-coding-agent";
import { installedLauncher, launchInstalledWorkbench, openWorkbenchForProject } from "./web-chat/launcher-platform.mjs";
import { installDesktopLauncher } from "./web-chat/launcher-setup.ts";

export default function webChat(pi: ExtensionAPI) {
	pi.registerCommand("web-chat", {
		description: "安装或打开独立的 Pi Workbench 桌面启动器（仅终端）",
		handler: async (_args, ctx) => {
			if (ctx.mode !== "tui" || (process.platform !== "darwin" && process.platform !== "win32")) {
				ctx.ui.notify("请在 macOS 或 Windows 的交互式 Pi 中使用桌面启动器。", "warning");
				return;
			}
			try {
				let launcher = await installedLauncher();
				if (!launcher) {
					if (!await ctx.ui.confirm("安装 Pi Workbench 桌面启动器？", `启动器会记住当前项目：\n${ctx.cwd}`)) return;
					launcher = await installDesktopLauncher(pi, ctx);
					if (!launcher || !await ctx.ui.confirm("现在打开 Pi Workbench 吗？", `也可以稍后双击启动器：\n${launcher.path}`)) return;
				}
				await openWorkbenchForProject(ctx.cwd, getAgentDir(), () => launchInstalledWorkbench(launcher));
			} catch (error) {
				ctx.ui.notify(`无法安装或打开 Pi Workbench：${error}`, "error");
			}
		},
	});
}
