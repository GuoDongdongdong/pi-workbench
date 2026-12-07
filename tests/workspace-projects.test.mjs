import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { validateDirectory } from "../extensions/web-chat/project-directory.mjs";
import { createWorkspace } from "../extensions/web-chat/workspace-host.ts";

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
