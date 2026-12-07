import { execFile } from "node:child_process";
import { access, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { windowsLauncherPath } from "./launcher-platform.mjs";
import { createWorkbenchIcon } from "./windows-icon.mjs";

const run = promisify(execFile);

export async function installWindowsLauncher(settings) {
  const { LOCALAPPDATA: appData, SystemRoot: windows } = process.env;
  if (!appData || !windows) throw new Error("缺少 Windows 的 LOCALAPPDATA 或 SystemRoot 设置。");
  const compiler = await findCompiler(windows);
  const powershell = join(windows, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const target = windowsLauncherPath(appData);
  const directory = dirname(target);
  const temporary = await mkdtemp(join(appData, "pi-workbench-"));
  try {
    const bundle = join(temporary, "bundle");
    const exe = basename(target);
    await mkdir(bundle);
    const icon = join(temporary, "pi-workbench.ico");
    await writeFile(icon, createWorkbenchIcon());
    await run(compiler, ["/nologo", "/target:winexe", "/codepage:65001", `/out:${join(bundle, exe)}`, `/win32icon:${icon}`,
      "/reference:System.Windows.Forms.dll", "/reference:System.Drawing.dll", "/reference:System.Configuration.dll",
      "/reference:System.Web.Extensions.dll", fileURLToPath(new URL("./launcher-windows.cs", import.meta.url)),
    ], { windowsHide: true });
    const fields = Object.entries(settings).map(([key, value]) => `<add key="${key}" value="${xmlAttribute(value)}" />`);
    await writeFile(join(bundle, `${exe}.config`), `<?xml version="1.0" encoding="utf-8"?>\n<configuration><appSettings>\n${fields.join("\n")}\n</appSettings></configuration>\n`);
    try {
      await rename(bundle, directory);
    } catch (error) {
      if (await access(directory).then(() => true, () => false)) {
        throw new Error(`${directory} 已存在。更新前请先退出并移走旧启动器目录。`);
      }
      throw error;
    }
    try {
      return await createShortcut(powershell, target);
    } catch (error) {
      await rm(directory, { recursive: true, force: true });
      throw error;
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

async function findCompiler(windows) {
  for (const framework of ["Framework64", "Framework"]) {
    const path = join(windows, "Microsoft.NET", framework, "v4.0.30319", "csc.exe");
    try { await access(path); return path; } catch { /* Check the other architecture. */ }
  }
  throw new Error("找不到 Windows .NET Framework 4.x 编译器（csc.exe）。");
}

async function createShortcut(powershell, target) {
  // Pass the resolved target as data, not as PowerShell source. No policy change or elevation is needed.
  const script = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$desktop = [Environment]::GetFolderPath('DesktopDirectory')
if (-not $desktop) { throw 'Desktop directory is unavailable.' }
$path = Join-Path $desktop 'Pi Workbench.lnk'
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($path)
$shortcut.TargetPath = $env:PI_WORKBENCH_SHORTCUT_TARGET
$shortcut.IconLocation = $shortcut.TargetPath + ',0'
$shortcut.WorkingDirectory = Split-Path -LiteralPath $shortcut.TargetPath
$shortcut.Description = 'Pi Workbench'
$shortcut.Save()
[Console]::WriteLine($path)
`;
  const { stdout } = await run(powershell, ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], {
    windowsHide: true,
    env: { ...process.env, PI_WORKBENCH_SHORTCUT_TARGET: target },
  });
  return stdout.trim();
}

function xmlAttribute(value) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
}
