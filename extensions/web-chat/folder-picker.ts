import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { validateDirectory } from "./project-directory.mjs";

const run = promisify(execFile);
const macPicker = [
	"try",
	'  set projectFolder to choose folder with prompt "选择项目文件夹"',
	"  return POSIX path of projectFolder",
	"on error number -128",
	'  return ""',
	"end try",
];
const windowsPicker = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$owner = New-Object System.Windows.Forms.Form
try {
    $owner.TopMost = $true
    $owner.ShowInTaskbar = $false
    $dialog.Description = '选择项目文件夹'
    $dialog.ShowNewFolderButton = $false
    if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
        [Console]::Write($dialog.SelectedPath)
    }
} finally {
    $dialog.Dispose()
    $owner.Dispose()
}
`;

export async function chooseProjectFolder(signal: AbortSignal): Promise<string | undefined> {
	const options = { signal, timeout: 120_000, windowsHide: true, encoding: "utf8" as const, maxBuffer: 64 * 1024 };
	let path: string;
	// The commands and their arguments are fixed: no path or script comes from the HTTP request.
	if (process.platform === "win32" && process.env.SystemRoot) {
		const exe = join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
		const script = Buffer.from(windowsPicker, "utf16le").toString("base64");
		const { stdout } = await run(exe, ["-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand", script], options);
		path = stdout;
	} else if (process.platform === "darwin") {
		const { stdout } = await run("/usr/bin/osascript", macPicker.flatMap((line) => ["-e", line]), options);
		path = stdout.replace(/\r?\n$/, "");
	} else {
		throw new Error("此平台没有可用的系统文件夹选择窗口。");
	}
	return path ? validateDirectory(path) : undefined;
}
