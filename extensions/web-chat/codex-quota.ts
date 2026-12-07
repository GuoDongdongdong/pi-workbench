import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

const endpoint = "https://chatgpt.com/backend-api/wham/usage";
const provider = "openai-codex";
const fiveHours = 5 * 60 * 60;
const oneWeek = 7 * 24 * 60 * 60;

type WindowQuota = { remaining: number; resetsAt?: number };
export type CodexQuota =
	| { kind: "ready"; fiveHours?: WindowQuota; oneWeek?: WindowQuota }
	| { kind: "not_connected" | "auth_failed" | "unavailable" };

export function createCodexQuotaReader(registry: Pick<ExtensionContext["modelRegistry"], "getProviderAuth">) {
	let latest: { result: CodexQuota; expiresAt: number } | undefined;
	let pending: Promise<CodexQuota> | undefined;
	return () => {
		if (latest && latest.expiresAt > Date.now()) return Promise.resolve(latest.result);
		pending ??= readQuota(registry).then((result) => {
			latest = { result, expiresAt: Date.now() + 30_000 };
			pending = undefined;
			return result;
		});
		return pending;
	};
}

async function readQuota(registry: Pick<ExtensionContext["modelRegistry"], "getProviderAuth">): Promise<CodexQuota> {
	let token: string | undefined;
	try {
		token = (await registry.getProviderAuth(provider))?.auth.apiKey;
	} catch {
		return { kind: "auth_failed" };
	}
	if (!token) return { kind: "not_connected" };
	const accountId = getAccountId(token);
	if (!accountId) return { kind: "auth_failed" };
	try {
		// Use only the Codex account service, not a model URL that settings can override.
		const response = await fetch(endpoint, {
			headers: { Authorization: `Bearer ${token}`, "ChatGPT-Account-Id": accountId, Accept: "application/json" },
			redirect: "error",
			signal: AbortSignal.timeout(8000),
		});
		if (!response.ok) {
			await response.body?.cancel();
			return { kind: response.status === 401 || response.status === 403 ? "auth_failed" : "unavailable" };
		}
		const payload: unknown = await response.json();
		const rawLimit = fields(payload)?.rate_limit;
		const limit = fields(rawLimit);
		if (rawLimit !== null && !limit) return { kind: "unavailable" };
		const windows = [fields(limit?.primary_window), fields(limit?.secondary_window)];
		return { kind: "ready", fiveHours: quotaWindow(windows, fiveHours), oneWeek: quotaWindow(windows, oneWeek) };
	} catch {
		return { kind: "unavailable" };
	}
}

function getAccountId(token: string): string | undefined {
	try {
		// The JWT claim supplies request routing metadata; ChatGPT validates the credential itself.
		const parts = token.split(".");
		if (parts.length !== 3) return undefined;
		const payload: unknown = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
		const accountId = fields(fields(payload)?.["https://api.openai.com/auth"])?.chatgpt_account_id;
		return typeof accountId === "string" && /^[a-z0-9_-]+$/i.test(accountId) ? accountId : undefined;
	} catch {
		return undefined;
	}
}

function fields(value: unknown): Record<string, unknown> | undefined {
	// OAuth claims and usage JSON are external input, not typed Pi messages.
	return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function quotaWindow(windows: (Record<string, unknown> | undefined)[], duration: number): WindowQuota | undefined {
	const window = windows.find((item) => item?.limit_window_seconds === duration);
	const used = window?.used_percent;
	if (typeof used !== "number" || !Number.isFinite(used) || used < 0) return undefined;
	const reset = window?.reset_at;
	return {
		remaining: Math.max(0, 100 - used),
		resetsAt: typeof reset === "number" && Number.isSafeInteger(reset) && reset > 0 && reset <= 8_640_000_000_000
			? reset * 1000
			: undefined,
	};
}
