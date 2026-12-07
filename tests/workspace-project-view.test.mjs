import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { test } from "node:test";

function storage() {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}

test("removing even the default project only changes browser visibility", async (t) => {
  const a = "/fixtures/Project A";
  const b = "/fixtures/Project B";
  const tabs = new EventTarget();
  const calls = [];
  const globals = {
    location: new URL(`http://localhost:3142/?${new URLSearchParams({ cwd: a })}`),
    window: tabs,
    localStorage: storage(),
    sessionStorage: storage(),
    fetch: async (url, { method, headers }) => {
      calls.push({ url, method });
      const cwd = decodeURIComponent(headers["x-pi-workbench-directory"]);
      return Response.json({ sessions: [{ id: "original-session", name: cwd }] });
    },
  };
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  t.after(() => {
    for (const key of Object.keys(globals)) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
      else delete globalThis[key];
    }
  });

  const { createWorkspaceView } = await import("../extensions/web-chat/workspace-view.js");
  const { recentKey, removedKey } = await import("../extensions/web-chat/project-view.js");
  globals.localStorage.setItem(recentKey, JSON.stringify([a, b]));
  globals.sessionStorage.setItem(`pi.workspace-session:${a}`, "original-session");

  let groups;
  const page = createWorkspaceView({}, () => {}, () => {}, (next) => { groups = next; });
  page.initialize(a, a);
  assert.deepEqual(groups.map(({ cwd }) => cwd), [a, b]);
  assert.ok(page.selected);
  assert.equal(page.removeDirectory(a), true);
  assert.equal(page.activeDirectory, undefined);
  assert.equal(page.selected, undefined);
  assert.deepEqual(groups.map(({ cwd }) => cwd), [b]);
  assert.deepEqual(calls, []);
  assert.equal(globals.sessionStorage.getItem(`pi.workspace-session:${a}`), "original-session");
  assert.deepEqual(JSON.parse(globals.localStorage.getItem(removedKey)), [a]);

  const reloaded = createWorkspaceView({}, () => {}, () => {}, (next) => { groups = next; });
  reloaded.initialize(a, a);
  assert.deepEqual(groups.map(({ cwd }) => cwd), [b]);
  assert.equal(reloaded.activeDirectory, undefined);
  reloaded.addDirectory(a);
  await setImmediate();
  assert.deepEqual(JSON.parse(globals.localStorage.getItem(removedKey)), []);
  assert.equal(groups.find(({ cwd }) => cwd === a).sessions[0].name, a);
  assert.ok(calls.length > 0 && calls.every(({ method, url }) => method === "GET" && url === "/workspace"));
});
