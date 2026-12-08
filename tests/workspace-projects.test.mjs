import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { validateDirectory } from "../extensions/web-chat/project-directory.mjs";
import { createWorkspace } from "../extensions/web-chat/workspace-host.ts";
import { startServer } from "../extensions/web-chat/server.ts";
import { sessionRef } from "../extensions/web-chat/session-ref.js";

test("workspace routes keep projects separate even when Pi's storage paths collide", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "pi-workbench-"));
  const agent = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = join(root, "agent");
  let workspace;
  t.after(async () => {
    await workspace?.stop();
    if (agent === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = agent;
    await rm(root, { recursive: true, force: true });
  });

  const a = join(root, "项目 A", "sub");
  const b = join(root, "项目 A-sub");
  await Promise.all([a, b].map((path) => mkdir(path, { recursive: true })));
  assert.equal(await validateDirectory(`${a}/`), a);
  await assert.rejects(validateDirectory("relative"), /完整/);
  await assert.rejects(validateDirectory(join(root, "missing")), /不存在/);

  const sessionManager = SessionManager.create(a);
  const dir = sessionManager.getSessionDir();
  assert.equal(SessionManager.create(b).getSessionDir(), dir);
  await mkdir(dir, { recursive: true });
  for (const [cwd, id] of [[a, "only-a"], [b, "only-b"]]) {
    const header = { type: "session", version: 3, id, cwd, timestamp: "2026-01-01T00:00:00.000Z" };
    const prompt = { type: "message", id: "prompt", parentId: null, timestamp: header.timestamp,
      message: { role: "user", content: `项目关键字 ${id}`, timestamp: Date.parse(header.timestamp) } };
    await writeFile(join(dir, `${id}.jsonl`), `${[header, prompt].map((entry) => JSON.stringify(entry)).join("\n")}\n`);
  }
  await assert.rejects(validateDirectory(join(dir, "only-a.jsonl")), /不是文件夹/);

  workspace = createWorkspace({ cwd: a, sessionManager, modelRegistry: {} }, () => {});
  const [projectA, projectB] = await Promise.all([workspace.routes.project(), workspace.routes.project(b)]);
  assert.equal(await workspace.routes.project(a), projectA);
  assert.equal(projectA.cwd, a);
  assert.equal(projectB.cwd, b);
  assert.deepEqual((await projectA.list()).map(({ id }) => id), ["only-a"]);
  assert.deepEqual((await projectB.list()).map(({ id }) => id), ["only-b"]);
  const signal = AbortSignal.timeout(3000);
  const results = await Promise.all([projectA, projectB].map((project) => project.searchMessages("项目关键字", signal)));
  assert.deepEqual(results.map(({ matches }) => matches.map(({ sessionId, messageId }) => [sessionId, messageId])),
    [[["only-a", "prompt"]], [["only-b", "prompt"]]]);
  const opening = projectB.open("only-a");
  assert.equal(workspace.routes.busy(), true);
  assert.equal(workspace.routes.restart(), undefined);
  assert.equal(await opening, undefined);
  assert.equal(workspace.routes.busy(), false);
  const preview = await projectA.previewDelete("only-a");
  assert.equal(preview.status, 200);
  assert.equal((await projectB.deleteSession("only-a", preview.leaf)).status, 404);
  assert.equal((await projectA.previewDelete("only-a")).status, 200);
});

test("HTTP actions stay in their referenced directory when session IDs match", async (t) => {
  const directories = [join(tmpdir(), "项目 A"), join(tmpdir(), "项目 B")];
  const writes = [];
  const openedProjects = [];
  const projects = new Map(directories.map((cwd) => {
    const chat = {
      sessionId: "same-id",
      snapshot: () => ({ sessionId: "same-id", name: cwd }),
      fork: () => ({ kind: "forked", id: "new-id", draft: "fixture" }),
      submit: (prompt) => { writes.push([cwd, prompt]); return true; },
    };
    return [cwd, {
      cwd, get: (id) => id === chat.sessionId ? chat : undefined, isRewriting: () => false,
      open: async (id) => { openedProjects.push([cwd, id]); return { id: "new-id" }; },
      searchMessages: async (query) => ({ matches: [{ sessionId: "same-id", messageId: "reply", name: cwd, match: query }], truncated: false, incomplete: false }),
    }];
  }));
  const token = "0".repeat(64);
  const server = await startServer(token, {
    defaultDirectory: directories[0],
    project: async (cwd = directories[0]) => projects.get(cwd),
    busy: () => false,
    restart: () => undefined,
  }, 0);
  t.after(() => server.close());
  const { origin } = new URL(server.url);
  const headers = { Authorization: `Bearer ${token}`, Origin: origin };
  const refs = directories.map((cwd) => sessionRef(cwd, "same-id"));
  const endpoint = (path, session, other) => `${origin}/${path}?${new URLSearchParams({ session, ...other })}`;

  const snapshots = await Promise.all(refs.map(async (id) => {
    const res = await fetch(endpoint("state", id), { headers });
    assert.equal(res.status, 200);
    return res.json();
  }));
  assert.deepEqual(snapshots, refs.map((sessionId, i) => ({ sessionId, name: directories[i] })));
  const currentDirectoryHeaders = { ...headers, "x-pi-workbench-directory": encodeURIComponent(directories[1]) };
  const current = await fetch(`${origin}/state`, { headers: currentDirectoryHeaders });
  assert.equal(current.status, 200);
  assert.equal((await current.json()).cwd, directories[1]);
  const opened = await fetch(`${origin}/workspace`, { method: "POST", headers: currentDirectoryHeaders });
  assert.equal(opened.status, 200);
  assert.equal((await opened.json()).id, "new-id");
  assert.deepEqual(openedProjects, [[directories[1], undefined]]);
  const searchUrl = `${origin}/search-messages?q=${encodeURIComponent("关键词")}`;
  assert.equal((await fetch(searchUrl)).status, 403);
  assert.equal((await fetch(`${origin}/search-messages`, { headers })).status, 400);
  const found = await Promise.all(directories.map(async (cwd) => {
    const response = await fetch(searchUrl, { headers: { ...headers, "x-pi-workbench-directory": encodeURIComponent(cwd) } });
    assert.equal(response.status, 200);
    return (await response.json()).matches[0];
  }));
  assert.deepEqual(found, refs.map((sessionId, i) => ({ sessionId, name: directories[i], messageId: "reply", match: "关键词" })));
  const sent = await Promise.all(refs.map((id, i) => fetch(endpoint("prompt", id), { method: "POST", headers, body: `prompt-${i}` })));
  assert.deepEqual(sent.map(({ status }) => status), [202, 202]);
  assert.deepEqual(writes.sort(([a], [b]) => a.localeCompare(b)), directories.map((cwd, i) => [cwd, `prompt-${i}`]));
  const fork = await fetch(endpoint("fork", refs[1], { leaf: "leaf" }), { method: "POST", headers, body: "target" });
  assert.equal(fork.status, 200);
  assert.equal((await fork.json()).id, sessionRef(directories[1], "new-id"));
  assert.equal((await fetch(endpoint("state", refs[0]), { headers: { ...headers, "x-pi-workbench-directory": encodeURIComponent(directories[1]) } })).status, 400);
});

test("native folder selection requires a local authenticated POST and allows only one picker", { timeout: 5000 }, async (t) => {
  const cwd = join(tmpdir(), "项目 文件夹");
  const token = "0".repeat(64);
  const picked = Promise.withResolvers();
  const opened = Promise.withResolvers();
  let calls = 0;
  const server = await startServer(token, {
    defaultDirectory: cwd,
    project: async () => { throw new Error("picking must not register a project"); },
    busy: () => false,
    restart: () => undefined,
  }, 0, async () => {
    if (++calls > 1) return undefined;
    opened.resolve();
    return picked.promise;
  });
  t.after(() => { picked.resolve(); server.close(); });
  const { origin } = new URL(server.url);
  const url = `${origin}/pick-project-folder`;
  const headers = { Authorization: `Bearer ${token}`, Origin: origin };
  const post = (requestHeaders) => fetch(url, { method: "POST", headers: requestHeaders });
  assert.equal((await fetch(url, { headers })).status, 405);
  assert.equal((await post({ Origin: origin })).status, 403);
  assert.equal((await post({ ...headers, Origin: "http://example.test" })).status, 403);
  assert.equal(calls, 0);

  const selecting = post(headers);
  await opened.promise;
  assert.equal((await post(headers)).status, 409);
  picked.resolve(cwd);
  const response = await selecting;
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { cwd });
  assert.equal((await post(headers)).status, 204);
  assert.equal(calls, 2);
});
