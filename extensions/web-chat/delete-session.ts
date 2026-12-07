import { stat, unlink } from "node:fs/promises";
import { forgetShareRecord } from "./share-record.ts";

export type DeleteResult = { status: 204 } | { status: 404 | 409 | 422; error: string };

export type DeletePreview = { status: 200; name: string; leaf: string } | Exclude<DeleteResult, { status: 204 }>;

export async function savedSessionVersion(path: string): Promise<string | undefined> {
	try {
		const file = await stat(path, { bigint: true });
		// Bind confirmation to the file that was shown, without loading its transcript.
		return `saved:${file.dev}:${file.ino}:${file.size}:${file.mtimeNs}:${file.ctimeNs}`;
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
		throw error;
	}
}

export const deleteConflict: Exclude<DeleteResult, { status: 204 }> = { status: 409, error: "会话正在工作或内容已变化，请重新打开确认框。" };

export async function unlinkSessionFile(path: string | undefined): Promise<DeleteResult> {
	if (!path) return { status: 204 };
	try {
		await unlink(path);
		await forgetShareRecord(path).catch(() => {});
		return { status: 204 };
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT") return { status: 204 };
		return { status: 422, error: "无法删除会话文件，请检查会话目录的权限。" };
	}
}
