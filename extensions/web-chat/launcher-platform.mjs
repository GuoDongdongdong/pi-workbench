import { execFile, spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, readFile, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { directoryKey } from "./project-directory.mjs";

const run = promisify(execFile);
const packageName = "@earendil-works/pi-coding-agent";
const nodeScript = /\.[cm]?js$/i;

async function findRunningPi(entry) {
  if (!entry || !isAbsolute(entry)) return;
  const script = await realpath(entry).catch(() => undefined);
  if (!script) return;
  // A PowerShell function (or another wrapper) can start Pi without putting it on PATH.
  // Verify that the running script belongs to the Pi CLI, not an arbitrary SDK host.
  for (let dir = dirname(script); ; dir = dirname(dir)) {
    const manifest = await readFile(join(dir, "package.json"), "utf8").then(JSON.parse).catch(() => undefined);
    if (manifest?.name === packageName) {
      const bin = manifest.bin?.pi;
      if (typeof bin !== "string" || !nodeScript.test(bin)) return;
      const cli = await realpath(resolve(dir, bin)).catch(() => undefined);
      const localEntry = relative(dir, script);
      const fromSource = localEntry === join("src", "cli.ts");
      if (!fromSource && script !== cli && localEntry !== join("dist", "cli.js")) return;
      // The source wrapper needs Node preload hooks. Use its built CLI for the desktop app.
      const candidate = fromSource ? cli : script;
      if (!candidate || !nodeScript.test(candidate)) return;
      return access(candidate, constants.R_OK).then(() => candidate, () => undefined);
    }
    if (dirname(dir) === dir) return;
  }
}

export async function findPi({ currentEntry, savedCli, platform = process.platform, path = process.env.PATH ?? "", separator = delimiter, appData = process.env.APPDATA } = {}) {
  // Older Windows launchers carry the PATH from installation; also check npm's default global location.
  const directories = path.split(separator).filter(Boolean);
  if (platform === "win32" && appData) directories.push(join(appData, "npm"));
  // Prefer the installed distribution even when /web-chat was invoked from a source checkout.
  let pathExecutable;
  for (const dir of directories) {
    const directory = dir.replace(/^"(.*)"$/, "$1");
    if (!isAbsolute(directory)) continue;
    if (platform === "win32") {
      // npm global installs place the package beside pi.cmd; local installs use node_modules/.bin.
      const packageDir = basename(directory).toLowerCase() === ".bin"
        ? resolve(directory, "..", packageName)
        : join(directory, "node_modules", packageName);
      try {
        const manifest = JSON.parse(await readFile(join(packageDir, "package.json"), "utf8"));
        const entry = manifest.bin?.pi;
        if (manifest.name !== packageName || typeof entry !== "string" || !nodeScript.test(entry)) continue;
        const cli = resolve(packageDir, entry);
        await access(cli, constants.R_OK);
        return cli;
      } catch { /* Search the rest of PATH. */ }
    } else {
      const executable = join(directory, "pi");
      try { await access(executable, constants.X_OK); } catch { continue; }
      const cli = await findRunningPi(executable);
      if (cli) return cli;
      pathExecutable ??= executable;
    }
  }
  if (pathExecutable) return pathExecutable;
  const running = await findRunningPi(currentEntry);
  if (running) return running;
  if (savedCli && isAbsolute(savedCli)) {
    try { await access(savedCli, platform === "win32" || nodeScript.test(savedCli) ? constants.R_OK : constants.X_OK); return savedCli; }
    catch { /* The launcher’s saved installation is no longer available. */ }
  }
  throw new Error("找不到 Pi 的 Node.js CLI。请安装官方 @earendil-works/pi-coding-agent，并将 npm 的命令目录加入 PATH。");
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
  return nodeScript.test(cli) ? [process.execPath, [cli]] : [cli, []];
}

export function openPairingLink(link) {
  // Only open the local pairing URL, and never pass it through a command shell.
  if (!/^http:\/\/localhost:3142\/#[a-f0-9]{64}$/.test(link)) throw new Error("工作台配对链接无效。");
  return openLocalUrl(link);
}

export async function openWorkbenchForProject(cwd, agentDir, start) {
  const state = async () => {
    try {
      const token = await readFile(join(agentDir, "web-workspace-token"), "utf8");
      if (!/^[a-f0-9]{64}$/.test(token)) return;
      const response = await fetch("http://localhost:3142/state", {
        headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(1000), redirect: "error",
      });
      if (response.ok) {
        const data = await response.json();
        if (data.workspace) return data;
      }
    } catch { /* The desktop service may still be starting. */ }
  };
  let current = await state();
  const alreadyRunning = !!current;
  if (!alreadyRunning) {
    await start();
    const deadline = Date.now() + 30_000;
    while (!current && Date.now() < deadline) {
      await delay(250);
      current = await state();
    }
  }
  if (!current) throw new Error("未连接到工作台，请确认启动器已成功启动且使用相同的 Pi 配置目录。");
  if (typeof current.cwd !== "string") throw new Error("正在运行的工作台版本不支持切换目录，请等任务结束后退出并重新打开。");
  // A freshly started desktop launcher already opens its configured default directory.
  if (alreadyRunning || directoryKey(current.cwd) !== directoryKey(cwd)) await openWorkbench(cwd);
}

export async function openWorkbench(cwd) {
  const url = new URL("http://localhost:3142/");
  if (cwd !== undefined) url.searchParams.set("cwd", cwd);
  const opener = openLocalUrl(url.href);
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
