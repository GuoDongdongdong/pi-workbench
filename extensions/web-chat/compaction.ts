type CompactionStatus = { kind: "running" } | { kind: "finished"; message: string };

export function createCompactionTask(notify: () => void, onSuccess?: () => void) {
	let status: CompactionStatus | undefined;
	return {
		get status() { return status; },
		get running() { return status?.kind === "running"; },
		start(run: () => Promise<unknown>) {
			status = { kind: "running" };
			notify();
			void (async () => {
				try {
					await run();
					// Successful compaction is already saved as a session entry.
					status = undefined;
					onSuccess?.();
				} catch (error) {
					const detail = error instanceof Error ? error.message : String(error);
					const message = detail === "Compaction cancelled" ? "已取消上下文压缩。"
						: detail === "Already compacted" ? "当前上下文已压缩，无需再次压缩。"
						: detail === "Nothing to compact (session too small)" ? "当前会话内容太少，无需压缩。"
						: `未能压缩上下文：${detail}`;
					status = { kind: "finished", message };
				} finally {
					notify();
				}
			})();
			return { status: 202 };
		},
		clearResult() {
			if (status?.kind === "finished") status = undefined;
		},
	};
}
