import assert from "node:assert/strict";
import { test } from "node:test";

test("global results follow project order and retain each matching message's session reference", async (t) => {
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
  assert.deepEqual(groups.map(({ cwd, hits }) => [cwd, hits.length]), [[a, 3], [b, 1]]);
  assert.deepEqual(groups.map(({ hits }) => hits.map(({ sessionId, messageId }) => [sessionId, messageId])),
    [[["two", "reply-a2"], ["one", "reply-a"], ["one", "prompt-a"]], [["one", "reply-b"]]]);

  const many = Array.from({ length: 51 }, (_, index) => hit(a, "one", String(index), "2026-04-19"));
  const capped = groupSearchMatches([a], many);
  assert.equal(capped.total, 51);
  assert.equal(capped.groups[0].hits.length, 50);
});
