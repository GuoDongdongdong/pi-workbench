import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { installedLauncher } from "./launcher-platform.mjs";

/** Installs the desktop launcher for the current project without starting it. */
export async function installDesktopLauncher(pi: ExtensionAPI, ctx: ExtensionContext) {
	const script = fileURLToPath(new URL("./install-launcher.mjs", import.meta.url));
	ctx.ui.notify("正在安装 Pi Workbench 桌面启动器…", "info");
	// In the installer process, argv[1] points at the installer, not Pi.
	const currentEntry = process.argv[1];
	const args = currentEntry ? [script, currentEntry] : [script];
	const result = await pi.exec(process.execPath, args, { cwd: ctx.cwd, maxBuffer: 128 * 1024 });
	if (result.code !== 0) {
		ctx.ui.notify(result.stderr.trim() || `安装启动器失败（退出码 ${result.code}）。`, "error");
		return;
	}
	const launcher = await installedLauncher();
	if (!launcher) throw new Error("安装完成，但没有找到桌面启动器。");
	return launcher;
}
