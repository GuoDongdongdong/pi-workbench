import { stat } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";

export const projectHeader = "x-pi-workbench-directory";

export function directoryKey(path) {
  const normalized = resolve(path);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

export async function validateDirectory(path) {
  // Keep Pi's lexical cwd (and its session storage), rather than following symlinks.
  // On Windows a path beginning with a single slash still depends on the current drive.
  if (!path || path.includes("\0") || !isAbsolute(path)
    || (process.platform === "win32" && !/^(?:[a-z]:[\\/]|[\\/]{2})/i.test(path))) {
    throw new Error("请输入完整的工作目录路径。");
  }
  const cwd = resolve(path);
  const info = await stat(cwd).catch(() => undefined);
  if (!info?.isDirectory()) throw new Error("工作目录不存在、不是文件夹或无法访问。");
  return cwd;
}
