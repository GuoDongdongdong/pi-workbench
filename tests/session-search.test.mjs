import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { matchMessage, searchSavedSession, searchTerm } from "../extensions/web-chat/session-search.ts";

test("search treats the keyword literally and highlights original casing", () => {
  assert.equal(matchMessage("id", "user", "a X.Y\n  test b", searchTerm("x.y test")).match, "X.Y test");
  assert.equal(matchMessage("id", "user", "xay test", searchTerm("x.y test")), undefined);
  assert.equal(matchMessage("id", "assistant", "匹配关键词", searchTerm("关键词")).before, "匹配");
});

test("saved search returns jumpable current-branch messages without writing or returning hidden blocks", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-search-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const path = join(cwd, "session.jsonl");
  const message = (id, parentId, role, content) => ({ type: "message", id, parentId, message: { role, content } });
  const file = [
    { type: "session", version: 3, id: "session", cwd },
    message("prompt", null, "user", "搜索 Keywords"),
    message("old-reply", "prompt", "assistant", [{ type: "text", text: "Abandoned keywords" }]),
    message("reply", "prompt", "assistant", [{ type: "thinking", thinking: "hidden keywords" }, { type: "text", text: "Found KEYWORDS" }]),
    message("tool", "reply", "toolResult", [{ type: "text", text: "tool keywords" }]),
  ].map((entry) => JSON.stringify(entry)).join("\n");
  await writeFile(path, file);
  const term = searchTerm("keywords");
  const signal = new AbortController().signal;
  const results = await searchSavedSession(path, "session", cwd, term, 50, signal);
  assert.deepEqual(results.map(({ messageId, role, match }) => [messageId, role, match]), [
    ["reply", "assistant", "KEYWORDS"], ["prompt", "user", "Keywords"],
  ]);
  assert.deepEqual(await searchSavedSession(path, "session", cwd, searchTerm("hidden"), 50, signal), []);
  assert.deepEqual(await searchSavedSession(path, "session", join(cwd, "other-project"), term, 50, signal), []);
  assert.deepEqual(await searchSavedSession(path, "session", cwd, term, 1, signal), results.slice(0, 1));
  assert.equal(await readFile(path, "utf8"), file);
});
