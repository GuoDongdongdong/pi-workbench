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
  for (const [cwd, id] of [[a, "only-a"], [b, "only-b"]]) {
    const header = { type: "session", version: 3, id, cwd, timestamp: "2026-01-01T00:00:00.000Z" };
    await writeFile(join(dir, `${id}.jsonl`), `${JSON.stringify(header)}\n`);
  }
  await assert.rejects(validateDirectory(join(dir, "only-a.jsonl")), /不是文件夹/);

  workspace = createWorkspace({ cwd: a, sessionManager, modelRegistry: {} }, () => {});
  const [projectA, projectB] = await Promise.all([workspace.routes.project(), workspace.routes.project(b)]);
  assert.equal(await workspace.routes.project(a), projectA);
  assert.equal(projectA.cwd, a);
  assert.equal(projectB.cwd, b);
  assert.deepEqual((await projectA.list()).map(({ id }) => id), ["only-a"]);
  assert.deepEqual((await projectB.list()).map(({ id }) => id), ["only-b"]);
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
  const projects = new Map(directories.map((cwd) => {
    const chat = {
      sessionId: "same-id",
      snapshot: () => ({ sessionId: "same-id", name: cwd }),
      fork: () => ({ kind: "forked", id: "new-id", draft: "fixture" }),
      submit: (prompt) => { writes.push([cwd, prompt]); return true; },
    };
    return [cwd, { cwd, get: (id) => id === chat.sessionId ? chat : undefined, isRewriting: () => false }];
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
  const sent = await Promise.all(refs.map((id, i) => fetch(endpoint("prompt", id), { method: "POST", headers, body: `prompt-${i}` })));
  assert.deepEqual(sent.map(({ status }) => status), [202, 202]);
  assert.deepEqual(writes.sort(([a], [b]) => a.localeCompare(b)), directories.map((cwd, i) => [cwd, `prompt-${i}`]));
  const fork = await fetch(endpoint("fork", refs[1], { leaf: "leaf" }), { method: "POST", headers, body: "target" });
  assert.equal(fork.status, 200);
  assert.equal((await fork.json()).id, sessionRef(directories[1], "new-id"));
  assert.equal((await fetch(endpoint("state", refs[0]), { headers: { ...headers, "x-pi-workbench-directory": encodeURIComponent(directories[1]) } })).status, 400);
});
