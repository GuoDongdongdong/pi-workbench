import type { SlashCommandInfo } from "@earendil-works/pi-coding-agent";

export type WebCommand = { name: string; description: string; arguments?: string; terminal?: true };
type ModelOption = { provider: string; id: string; name: string };
export type CommandResult = { status: number; message?: string } & (
	| { action?: "sessions" | "usage" }
	| { action: "models"; models: ModelOption[]; currentModel?: string }
);

const builtins = [
	{ name: "new", description: "新建空白会话" },
	{ name: "resume", description: "搜索并切换已保存的会话" },
	{ name: "name", description: "查看或设置会话名称", arguments: "[名称]" },
	{ name: "session", description: "查看会话用量" },
	{ name: "model", description: "打开模型选择器，也可直接指定模型", arguments: "[provider/model]" },
	{ name: "thinking", description: "查看或设置思考级别", arguments: "[off | minimal | low | medium | high | xhigh | max | prev | next]" },
	{ name: "compact", description: "压缩上下文；运行中会中止当前任务", arguments: "[额外指令]" },
	{ name: "tree", description: "浏览和切换会话分支" },
	{ name: "fork", description: "从某轮提问创建独立会话" },
	{ name: "hotkeys", description: "查看网页快捷键" },
	{ name: "quit", description: "退出当前网页，继续运行会话" },
	{ name: "share", description: "确认后上传并分享当前会话分支" },
	{ name: "delete", description: "确认后永久删除当前会话" },
] satisfies WebCommand[];

const terminalOnly: WebCommand[] = [
	{ name: "settings", description: "打开 Pi 设置" },
	{ name: "scoped-models", description: "配置可轮换的模型" },
	{ name: "login", description: "登录模型提供商" },
	{ name: "logout", description: "退出模型提供商" },
	{ name: "llama", description: "管理 llama.cpp 模型" },
	{ name: "clone", description: "复制当前会话" },
	{ name: "import", description: "导入 JSONL 会话" },
	{ name: "export", description: "导出会话" },
	{ name: "copy", description: "复制最后一条回复" },
	{ name: "bug", description: "准备问题报告" },
	{ name: "trust", description: "设置项目的信任状态" },
	{ name: "mcp", description: "管理 MCP 服务" },
	{ name: "reload", description: "重新加载 Pi 的扩展和设置" },
	{ name: "changelog", description: "查看更新日志" },
].map((command) => ({ ...command, terminal: true }));

const ownNames = new Set([...builtins, ...terminalOnly].map(({ name }) => name));

export function webCommands(commands: Pick<SlashCommandInfo, "name" | "description" | "source">[]): WebCommand[] {
	return [
		...builtins,
		...commands.filter(({ name }) => !ownNames.has(name)).map(({ name, description, source }) => ({
			name,
			description: description || (source === "extension" ? "扩展命令" : source === "skill" ? "技能" : "提示模板"),
		})),
		...terminalOnly,
	];
}

export function modelChoices(models: readonly ModelOption[], currentModel?: string): CommandResult {
	return { status: 200, action: "models", models: models.map(({ provider, id, name }) => ({ provider, id, name })), currentModel };
}

export function stepThinkingLevel<T extends string>(levels: readonly T[], current: T, direction: "prev" | "next"): T | undefined {
	if (levels.length < 2) return undefined;
	const index = levels.indexOf(current);
	if (index < 0) return direction === "prev" ? levels.at(-1) : levels[0];
	return levels[(index + (direction === "prev" ? -1 : 1) + levels.length) % levels.length];
}
