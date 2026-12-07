import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";

const prefix = "/api/observability";
const statsPaths = new Set(["/stats/overview", "/stats/sessions", "/stats/tools", "/stats/failures"]);

export async function serveObservability(url: URL, res: ServerResponse) {
	const path = url.pathname.slice(prefix.length);
	const stats = statsPaths.has(path);
	const session = /^\/sessions\/[a-zA-Z0-9_-]{1,128}\/(trace|timeline|spans|events)$/.test(path);
	if (!stats && !session) return res.writeHead(404).end();

	try {
		const base = new URL(process.env.MY_PI_OBSERVABILITY_URL || `http://127.0.0.1:${process.env.MY_PI_OBSERVABILITY_PORT || "43190"}`);
		// Resolve the localhost alias without DNS; never send collector credentials to a remote address.
		if (base.hostname === "localhost") base.hostname = "127.0.0.1";
		if (base.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(base.hostname) || base.username || base.password) {
			return res.writeHead(503).end();
		}
		const token = process.env.MY_PI_OBSERVABILITY_TOKEN?.trim() ||
			(await readFile(process.env.MY_PI_OBSERVABILITY_TOKEN_FILE ?? join(getAgentDir(), "observability-token"), "utf8")).trim();
		if (!token) return res.writeHead(503).end();

		const signal = AbortSignal.timeout(8000);
		// Prove that the listener owns the collector token before sending the credential.
		const challenge = randomBytes(24).toString("base64url");
		const health = await fetch(new URL(`/health?challenge=${challenge}`, base), { signal, redirect: "error" });
		if (!health.ok) {
			await health.body?.cancel();
			return res.writeHead(503).end();
		}
		const result: unknown = await health.json();
		if (!result || typeof result !== "object" || !("proof" in result) || typeof result.proof !== "string") {
			return res.writeHead(503).end();
		}
		const proof = Buffer.from(result.proof);
		const expected = createHmac("sha256", token).update(challenge).digest("base64url");
		if (proof.length !== expected.length || !timingSafeEqual(proof, Buffer.from(expected))) return res.writeHead(503).end();

		const target = new URL(path, base);
		const since = url.searchParams.get("since");
		if (stats && since && Number.isFinite(Date.parse(since))) target.searchParams.set("since", new Date(since).toISOString());
		if (path === "/stats/sessions") target.searchParams.set("limit", "500");
		if (path.endsWith("/events")) target.searchParams.set("limit", "1000");
		const response = await fetch(target, { headers: { Authorization: `Bearer ${token}` }, signal, redirect: "error" });
		if (!response.ok) {
			await response.body?.cancel();
			return res.writeHead(503).end();
		}
		const body = await response.text();
		return res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" }).end(body);
	} catch {
		return res.writeHead(503).end();
	}
}
