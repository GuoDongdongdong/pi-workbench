import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const agentsLimit = 1024 * 1024;
const digest = (text: string) => createHash("sha256").update(text).digest("hex");

// Keep the bounded version check and replacement together across browser tabs.
export function agentsFile(directory: string, edit?: { version: string; text: string }) {
  const path = join(directory, "AGENTS.md");
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.size > agentsLimit)) {
    return { error: "仅支持不超过 1 MiB 的普通文件，不支持符号链接。" };
  }
  const original = stat ? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(path)) : "";
  const version = stat ? digest(original) : "missing";
  if (!edit) return { path, version, text: original };
  if (edit.version !== version) return { error: "文件已在其他位置修改，请先复制草稿，再重新打开。" };
  let text = edit.text;
  if (original.includes("\r\n")) text = text.replace(/\r?\n/g, "\r\n");
  if (Buffer.byteLength(text) > agentsLimit) return { error: "文件不能超过 1 MiB。" };
  if (!stat) {
    writeFileSync(path, text, { flag: "wx", mode: 0o600 });
  } else {
    const temp = join(directory, `.AGENTS.${randomUUID()}.tmp`);
    writeFileSync(temp, text, { flag: "wx", mode: stat.mode & 0o777 });
    try { renameSync(temp, path); }
    catch (error) { unlinkSync(temp); throw error; }
  }
  return { path, version: digest(text), text };
}
