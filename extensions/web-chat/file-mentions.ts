// Reuses Pi's terminal file completion without exposing files outside the workbench project.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { CombinedAutocompleteProvider } from "@earendil-works/pi-tui";

export function createFileMentionSearch(cwd: string) {
	let provider: CombinedAutocompleteProvider | undefined;
	return async (prefix: string, signal: AbortSignal) => {
		if (prefix.length > 4096 || !/^@(?:"[^"\r\n]*|[^"\s]*)$/u.test(prefix)) return { items: [] };
		const path = prefix.slice(prefix.startsWith('@"') ? 2 : 1).replaceAll("\\", "/");
		const parts = path.split("/");
		if (/^(?:\/|~\/|[a-z]:)/i.test(path) || parts.some((part) => part === ".." || part === ".git")
			|| parts.at(-1)?.startsWith("-")) return { items: [] };
		const root = await realpath(cwd);
		const withinProject = async (candidate: string) => {
			const target = await realpath(resolve(root, candidate)).catch(() => undefined);
			if (target === undefined) return false;
			const fromRoot = relative(root, target);
			return fromRoot !== ".." && !fromRoot.startsWith(`..${sep}`) && !isAbsolute(fromRoot)
				&& !fromRoot.split(sep).includes(".git");
		};
		const parent = parts.slice(0, -1).join("/");
		if (parent && !(await withinProject(parent))) return { items: [] };
		if (!provider) {
			const bundled = join(getAgentDir(), "bin", process.platform === "win32" ? "fd.exe" : "fd");
			const fd = existsSync(bundled) ? bundled : ["fd", "fdfind"].find((command) =>
				spawnSync(command, ["--version"], { stdio: "ignore", timeout: 1000 }).status === 0);
			if (!fd) return { items: [], message: "找不到 fd，请先安装 fd 或启动一次 Pi 终端。" };
			provider = new CombinedAutocompleteProvider([], cwd, fd);
		}
		const suggestions = await provider.getSuggestions([prefix], 0, prefix.length, { signal });
		if (suggestions?.prefix !== prefix || signal.aborted) return { items: [] };
		const autocomplete = provider;
		const items = await Promise.all(suggestions.items.map(async (item) => {
			if (!item.description || !(await withinProject(item.description))) return;
			const { lines, cursorCol } = autocomplete.applyCompletion([prefix], 0, prefix.length, item, prefix);
			return { label: item.label, path: item.description, text: lines[0], cursor: cursorCol };
		}));
		return { items: items.filter((item) => item !== undefined) };
	};
}
