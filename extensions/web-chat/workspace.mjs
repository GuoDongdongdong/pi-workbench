import { spawn, execFile } from "node:child_process";
import { access, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { homedir, platform } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { findPi, openPairingLink, openWorkbench, piInvocation } from "./launcher-platform.mjs";

const run = promisify(execFile);
const origin = "http://localhost:3142";
const label = "local.pi.web-workspace";
const agents = join(homedir(), "Library", "LaunchAgents");
const plist = join(agents, `${label}.plist`);
const mode = process.argv[2] ?? "start";
let openOnReady = mode === "command";

try {
  if (mode === "start") await start();
  else if (mode === "app" || mode === "command") await startWithParent();
  else if (mode === "install" || mode === "uninstall") await configureLaunchAgent(mode);
  else if (mode === "link") await pairRunning();
  else throw new Error("用法：node extensions/web-chat/workspace.mjs [start | install | uninstall | link]");
} catch (error) {
  if (mode === "command") console.log(`PI_WORKSPACE_ERROR:${JSON.stringify(error.message)}`);
  else console.error(error.message);
  process.exitCode = 1;
}

async function startWithParent() {
  const lifetime = new AbortController();
  const close = () => lifetime.abort();
  process.stdin.once("end", close);
  process.stdin.resume();
  try {
    if (mode === "app" && platform() === "darwin") await takeOverLoginService(lifetime.signal);
    if (!lifetime.signal.aborted) await start(lifetime.signal);
  } catch (error) {
    if (!lifetime.signal.aborted) {
      console.log(`PI_WORKSPACE_ERROR:${JSON.stringify(error.message)}`);
      process.exitCode = 1;
    }
  } finally {
    process.stdin.removeListener("end", close);
    process.stdin.pause();
  }
}

async function takeOverLoginService(signal) {
  const domain = `gui/${process.getuid()}/${label}`;
  try { await access(plist); } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  const loaded = await run("launchctl", ["print", domain]).then(() => true, () => false);
  if (loaded) {
    const agentDir = process.env.PI_CODING_AGENT_DIR?.replace(/^~\//, `${homedir()}/`);
    const token = await readFile(join(agentDir ?? join(homedir(), ".pi", "agent"), "web-workspace-token"), "utf8");
    if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("无法确认旧工作台的登录状态，没有停止旧服务。");
    let waiting = false;
    while (!signal.aborted) {
      const options = { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) };
      const response = await fetch(`${origin}/workspace-busy`, options);
      let busy;
      if (response.status === 404) {
        // Workbenches from before directory switching only have one project.
        const legacy = await fetch(`${origin}/workspace`, options);
        const sessions = legacy.ok ? (await legacy.json()).sessions : undefined;
        if (Array.isArray(sessions)) busy = sessions.some(({ state }) => state !== "idle" && state !== "history");
      } else if (response.ok) busy = (await response.json()).busy;
      if (typeof busy !== "boolean") throw new Error("无法确定旧工作台是否有任务运行，没有停止旧服务。");
      if (!busy) break;
      if (!waiting) console.log("PI_WORKSPACE_WAITING");
      waiting = true;
      await delay(1500, undefined, { signal });
    }
    signal.throwIfAborted();
    await run("launchctl", ["bootout", domain]);
  }
  await unlink(plist);
}

async function start(signal) {
  const configuredCli = process.argv[3];
  const host = fileURLToPath(new URL("./workspace-host.ts", import.meta.url));
  const lifetime = new AbortController();
  const stop = () => lifetime.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  const shutdown = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal;
  try {
    while (!shutdown.aborted) {
      // The desktop launcher passes its saved CLI for compatibility, not as an override of installed Pi.
      const executable = mode === "app" ? await findPi({ savedCli: configuredCli }) : configuredCli ?? await findPi();
      if (shutdown.aborted || !await runHost(executable, host, shutdown)) break;
    }
  } finally {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}

async function runHost(executable, host, signal) {
  const [command, args] = piInvocation(executable);
  const child = spawn(command, [...args, "--mode", "rpc", "--no-session", "-e", host], {
    env: { ...process.env, PI_WEB_WORKSPACE: "1" }, stdio: ["pipe", "pipe", "inherit"], windowsHide: true,
  });
  const shutdown = () => child.stdin.end();
  // Closing the app's lifetime pipe, including on app failure, shuts Pi down.
  signal.addEventListener("abort", shutdown, { once: true });
  child.stdin.on("error", () => {});
  let buffer = "";
  let ready = false;
  let restart = false;
  let startupError;
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    const lines = (buffer + chunk).split("\n");
    buffer = lines.pop();
    for (const line of lines) {
      let record;
      try { record = JSON.parse(line); } catch { continue; }
      if (record.type !== "extension_ui_request" || record.method !== "notify") continue;
      if (record.message.startsWith("PI_WORKSPACE_URL:")) {
        ready = true;
        if (mode === "app" || mode === "command") {
          console.log("PI_WORKSPACE_READY");
          if (openOnReady) {
            openOnReady = false;
            void openWorkbench().catch(() => console.log("PI_WORKSPACE_OPEN_FAILED"));
          }
        } else {
          if (process.stdout.isTTY) console.log(`首次配对链接（请勿分享）：${record.message.slice("PI_WORKSPACE_URL:".length)}`);
          console.log(`Pi 工作台：${origin}`);
        }
      } else if (ready && mode === "app" && (record.message === "PI_WORKSPACE_BROWSER_OPEN" || record.message === "PI_WORKSPACE_BROWSER_CLOSED")) {
        if (!restart) console.log(record.message);
      } else if (ready && record.message === "PI_WORKSPACE_RESTART") {
        restart = true;
        if (mode === "app" && process.env.PI_WORKSPACE_EXIT_WITH_BROWSER === "1") console.log("PI_WORKSPACE_RESTARTING");
        shutdown();
      } else if (record.message.startsWith("PI_WORKSPACE_ERROR:")) {
        startupError = record.message.slice("PI_WORKSPACE_ERROR:".length);
        if (mode === "app") console.log(`PI_WORKSPACE_ERROR:${JSON.stringify(startupError)}`);
        else if (mode !== "command") console.error(startupError);
      }
    }
  });
  const exit = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  }).finally(() => signal.removeEventListener("abort", shutdown));
  if (signal.aborted) return false;
  if (!ready) throw new Error(startupError ?? "Pi 工作台未启动。请确认 3142 端口空闲，且 Pi 支持 RPC 模式。");
  if (restart && exit === 0) return true;
  process.exitCode = exit ?? 0;
  return false;
}

async function configureLaunchAgent(mode) {
  if (platform() !== "darwin" || !process.getuid) throw new Error("登录启动仅适用于 macOS；其他系统可以用 start 启动。");
  const domain = `gui/${process.getuid()}`;
  if (mode === "uninstall") {
    await access(plist);
    await run("launchctl", ["bootout", `${domain}/${label}`]).catch(() => {});
    await unlink(plist);
    console.log("已关闭登录启动。Pi 会话历史和浏览器授权已保留。");
    return;
  }
  const executable = await findPi();
  const agentDir = process.env.PI_CODING_AGENT_DIR?.replace(/^~\//, `${homedir()}/`);
  const environment = { PATH: process.env.PATH, ...(agentDir ? { PI_CODING_AGENT_DIR: resolve(agentDir) } : {}) };
  const launch = [process.execPath, fileURLToPath(import.meta.url), "start", executable];
  await mkdir(agents, { recursive: true });
  await writeFile(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "https://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key>${string(label)}
<key>ProgramArguments</key><array>${launch.map(string).join("")}</array>
<key>WorkingDirectory</key>${string(process.cwd())}
<key>RunAtLoad</key><true/>
<key>EnvironmentVariables</key><dict>${Object.entries(environment).map(([key, value]) => `<key>${key}</key>${string(value)}`).join("")}</dict>
</dict></plist>\n`, { mode: 0o600, flag: "wx" });
  try {
    await run("launchctl", ["bootstrap", domain, plist]);
  } catch (error) {
    await unlink(plist);
    throw error;
  }
  await pairRunning();
  console.log(`已安装登录启动。之后直接访问 ${origin}。`);
}

async function pairRunning() {
  const agentDir = process.env.PI_CODING_AGENT_DIR?.replace(/^~[\\/]/, `${homedir()}/`);
  const file = join(agentDir ?? join(homedir(), ".pi", "agent"), "web-workspace-token");
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      const token = await readFile(file, "utf8");
      if (/^[a-f0-9]{64}$/.test(token)) {
        const response = await fetch(`${origin}/state`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(1000) });
        if (response.ok && (await response.json()).workspace) {
          // Browser pairing is needed once for this localhost origin. Never log it from the background process.
          const link = `${origin}/#${token}`;
          const opener = openPairingLink(link);
          if (opener) await opener;
          else console.log(`配对链接（请勿分享）：${link}`);
          return;
        }
      }
    } catch { /* The login service may still be starting. */ }
    await delay(250);
  }
  throw new Error(`暂未连接到 ${origin}。请检查工作台是否已启动，且 3142 端口未被占用。`);
}

function string(value) {
  return `<string>${value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</string>`;
}
