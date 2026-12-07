import { execFile } from "node:child_process";
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from "node:fs/promises";
import { homedir, platform } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { findPi, macLauncherPath } from "./launcher-platform.mjs";
import { installWindowsLauncher } from "./install-windows-launcher.mjs";

const run = promisify(execFile);
const app = macLauncherPath();
const applications = dirname(app);

try {
  if (platform() !== "darwin" && platform() !== "win32") throw new Error("Pi 工作台双击启动器仅适用于 macOS 和 Windows。");
  const agent = process.env.PI_CODING_AGENT_DIR?.replace(/^~[\\/]/, `${homedir()}/`);
  const settings = {
    PiNode: platform() === "darwin" ? await macNodePath() : process.execPath,
    PiCLI: await findPi({ currentEntry: process.argv[2] }),
    PiWorkspaceScript: fileURLToPath(new URL("./workspace.mjs", import.meta.url)),
    PiProjectDirectory: process.cwd(),
    PiPath: process.env.PATH ?? "",
    ...(agent ? { PiAgentDirectory: resolve(agent) } : {}),
  };
  const launcher = platform() === "darwin" ? await installMacLauncher(settings) : await installWindowsLauncher(settings);
  console.log(`已安装 Pi 工作台：${launcher}`);
} catch (error) {
  console.error(error.stderr?.trim() || error.message);
  process.exitCode = 1;
}

async function macNodePath() {
  const executable = await realpath(process.execPath);
  // Keep the PATH symlink when it refers to this Node. Homebrew retargets it on upgrade.
  for (const directory of (process.env.PATH ?? "").split(delimiter)) {
    if (!directory.startsWith("/")) continue;
    const candidate = join(directory, "node");
    if (await realpath(candidate).catch(() => undefined) === executable) return candidate;
  }
  return process.execPath;
}

async function installMacLauncher(settings) {
  const source = fileURLToPath(new URL("./launcher.swift", import.meta.url));
  await mkdir(applications, { recursive: true });
  const temporary = await mkdtemp(join(applications, ".pi-launcher-"));
  try {
    const bundle = join(temporary, "Pi Workbench.app");
    const contents = join(bundle, "Contents");
    const executables = join(contents, "MacOS");
    await mkdir(executables, { recursive: true });
    await run("xcrun", ["swiftc", "-O", source, "-o", join(executables, "PiWorkbench")]);
    const fields = {
      CFBundleIdentifier: "local.pi.workspace-launcher",
      CFBundleExecutable: "PiWorkbench",
      CFBundleName: "Pi 工作台",
      CFBundleDisplayName: "Pi 工作台",
      CFBundlePackageType: "APPL",
      CFBundleShortVersionString: "1.0",
      CFBundleVersion: "1",
      NSHighResolutionCapable: true,
      ...settings,
    };
    const info = join(contents, "Info.plist");
    await writeFile(info, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "https://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
${Object.entries(fields).map(([key, value]) => `<key>${key}</key>${typeof value === "boolean" ? "<true/>" : xmlString(value)}`).join("\n")}
</dict></plist>\n`);
    await run("plutil", ["-lint", info]);
    await run("codesign", ["--sign", "-", bundle]);
    // A nonempty app at the destination is never overwritten by rename.
    try {
      await rename(bundle, app);
    } catch (error) {
      if (error.code === "ENOTEMPTY" || error.code === "EEXIST") {
        throw new Error(`${app} 已存在。更新前请先退出并把旧应用移出该目录。`);
      }
      throw error;
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
  return app;
}

function xmlString(value) {
  return `<string>${value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</string>`;
}
