import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";

export type ShareRecord = { leaf: string; url: string } & (
	| { destination: "gist"; gistUrl: string }
	| { destination: "radius" }
);

const gistUrlPattern = /^https:\/\/gist\.github\.com\/(?:[\w-]+\/)?([\da-f]+)\/?$/i;

export function gistId(url: string): string | undefined {
	return gistUrlPattern.exec(url)?.[1];
}

export function isHttpsUrl(value: string): boolean {
	try {
		const url = new URL(value);
		return url.protocol === "https:" && !url.username && !url.password;
	} catch {
		return false;
	}
}

export async function readShareRecord(file: string | undefined): Promise<ShareRecord | undefined> {
	if (!file) return;
	let raw: string;
	try {
		raw = await readFile(`${file}.web-share.json`, "utf8");
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
		throw error;
	}
	const data: unknown = JSON.parse(raw);
	// A share record lives next to the local transcript, never inside an exported branch.
	if (data && typeof data === "object" && "destination" in data && "leaf" in data && typeof data.leaf === "string"
		&& "url" in data && typeof data.url === "string" && isHttpsUrl(data.url)) {
		const { leaf, url } = data;
		if (data.destination === "radius") return { destination: "radius", leaf, url };
		if (data.destination === "gist" && "gistUrl" in data && typeof data.gistUrl === "string" && gistId(data.gistUrl)) {
			return { destination: "gist", leaf, url, gistUrl: data.gistUrl };
		}
	}
	throw new Error("分享记录无效。");
}

export async function writeShareRecord(file: string, record: ShareRecord) {
	const path = `${file}.web-share.json`;
	const temp = `${path}.${randomUUID()}.tmp`;
	try {
		await writeFile(temp, JSON.stringify(record), { mode: 0o600, flag: "wx" });
		await rename(temp, path);
	} finally {
		await rm(temp, { force: true }).catch(() => {});
	}
}

export async function forgetShareRecord(file: string) {
	await rm(`${file}.web-share.json`, { force: true });
}
