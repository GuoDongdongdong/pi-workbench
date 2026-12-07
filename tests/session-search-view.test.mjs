import assert from "node:assert/strict";
import { test } from "node:test";

test("global results follow project order and separate sessions with identical titles", async (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "location", { value: new URL("http://localhost:3142/"), configurable: true });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "location", previous);
    else delete globalThis.location;
  });
  const { groupSearchMatches } = await import("../extensions/web-chat/session-search-view.js");
  const a = "/work/app";
  const b = "/other/app";
  const hit = (cwd, sessionId, messageId, modified) => ({ cwd, sessionId, name: "同名会话", messageId, modified });
  const matches = [
    hit(b, "one", "reply-b", "2026-04-20"),
    hit(a, "one", "reply-a", "2026-04-19"),
    hit(a, "two", "reply-a2", "2026-04-20"),
    hit(a, "one", "prompt-a", "2026-04-19"),
    hit("/removed", "one", "ignored", "2026-04-21"),
  ];
  const { groups, total } = groupSearchMatches([a, b, "/empty"], matches);
  assert.equal(total, 4);
  assert.deepEqual(groups.map(({ cwd, count }) => [cwd, count]), [[a, 3], [b, 1]]);
  assert.deepEqual(groups.map(({ sessions }) => sessions.map(({ hits }) => hits.map(({ messageId }) => messageId))),
    [[["reply-a2"], ["reply-a", "prompt-a"]], [["reply-b"]]]);

  const many = Array.from({ length: 51 }, (_, index) => hit(a, "one", String(index), "2026-04-19"));
  const capped = groupSearchMatches([a], many);
  assert.equal(capped.total, 51);
  assert.equal(capped.groups[0].count, 50);
});
