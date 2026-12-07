import { execFile, spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const packagePath = join("node_modules", "@earendil-works", "pi-coding-agent");

export async function findPi({ platform = process.platform, path = process.env.PATH ?? "", separator = delimiter } = {}) {
  for (const dir of path.split(separator).filter(Boolean)) {
    const directory = resolve(dir.replace(/^"(.*)"$/, "$1"));
    if (platform === "win32") {
      // npm global installs place the package beside pi.cmd; local installs use node_modules/.bin.
      const packageDir = basename(directory).toLowerCase() === ".bin"
        ? resolve(directory, "..", "@earendil-works", "pi-coding-agent")
        : join(directory, packagePath);
      try {
        const manifest = JSON.parse(await readFile(join(packageDir, "package.json"), "utf8"));
        const entry = manifest.bin?.pi;
        if (typeof entry !== "string" || !/\.[cm]?js$/i.test(entry)) continue;
        const cli = resolve(packageDir, entry);
        await access(cli, constants.R_OK);
        return cli;
      } catch { /* Search the rest of PATH. */ }
    } else {
      const cli = join(directory, "pi");
      try { await access(cli, constants.X_OK); return cli; } catch { /* Search the rest of PATH. */ }
    }
  }
  if (platform === "win32") {
    // PowerShell functions are not on PATH; a built checkout already has the same Node CLI.
    const cli = fileURLToPath(new URL("../../../packages/coding-agent/dist/bundle/cli.js", import.meta.url));
    try { await access(cli, constants.R_OK); return cli; } catch { /* The checkout may not have been built. */ }
  }
  throw new Error("找不到 Pi 的 Node.js CLI。请用 npm 安装 @earendil-works/pi-coding-agent 并将安装目录加入 PATH。");
}

export function macLauncherPath() {
  return join(homedir(), "Applications", "Pi Workbench.app");
}

export function windowsLauncherPath(appData) {
  return join(appData, "Pi Workbench", "PiWorkbench.exe");
}

export async function installedLauncher() {
  const platform = process.platform;
  if (platform === "darwin") {
    const path = macLauncherPath();
    return access(join(path, "Contents", "MacOS", "PiWorkbench"), constants.X_OK)
      .then(() => ({ platform, path }), () => undefined);
  }
  if (platform === "win32" && process.env.LOCALAPPDATA) {
    const path = windowsLauncherPath(process.env.LOCALAPPDATA);
    return access(path, constants.R_OK).then(() => ({ platform, path }), () => undefined);
  }
}

export async function launchInstalledWorkbench({ platform, path }) {
  if (platform === "darwin") {
    await run("open", [path]);
    return;
  }
  // The tray app must outlive the Pi session that opened it.
  const child = spawn(path, [], { detached: true, stdio: "ignore", windowsHide: true });
  await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("spawn", resolve);
  });
  child.unref();
}

export function piInvocation(cli) {
  return /\.[cm]?js$/i.test(cli) ? [process.execPath, [cli]] : [cli, []];
}

export function openPairingLink(link) {
  // Only open the local pairing URL, and never pass it through a command shell.
  if (!/^http:\/\/localhost:3142\/#[a-f0-9]{64}$/.test(link)) throw new Error("工作台配对链接无效。");
  return openLocalUrl(link);
}

export async function openWorkbench() {
  const opener = openLocalUrl("http://localhost:3142");
  if (!opener) throw new Error("当前平台不支持自动打开浏览器。");
  await opener;
}

function openLocalUrl(link) {
  if (process.platform === "darwin") return run("open", [link]);
  if (process.platform === "linux") return run("xdg-open", [link]);
  if (process.platform === "win32" && process.env.SystemRoot) {
    return run(join(process.env.SystemRoot, "System32", "rundll32.exe"), ["url.dll,FileProtocolHandler", link], { windowsHide: true });
  }
  return undefined;
}
