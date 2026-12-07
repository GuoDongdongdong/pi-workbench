import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { findPi, piInvocation } from "../extensions/web-chat/launcher-platform.mjs";

const packageName = "@earendil-works/pi-coding-agent";

async function makePi(dir) {
  const cli = join(dir, "dist", "bundle", "cli.js");
  await mkdir(join(dir, "dist", "bundle"), { recursive: true });
  await writeFile(join(dir, "package.json"), JSON.stringify({ name: packageName, bin: { pi: "dist/bundle/cli.js" } }));
  await writeFile(cli, "");
  return cli;
}

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "Pi 工作台 "));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return realpath(dir);
}

test("uses the running Pi CLI even when PATH is empty", async (t) => {
  const cli = await makePi(await fixture(t));
  const found = await findPi({ currentEntry: cli, platform: "win32", path: "" });
  assert.equal(found, cli);
  assert.deepEqual(piInvocation(found), [process.execPath, [cli]]);
});

test("uses the source checkout's built CLI before a different Pi on PATH", async (t) => {
  const root = await fixture(t);
  const checkout = join(root, "My Pi", "packages", "coding-agent");
  const cli = await makePi(checkout);
  const npm = join(root, "npm");
  await makePi(join(npm, "node_modules", packageName));
  await mkdir(join(checkout, "src"));
  const source = join(checkout, "src", "cli.ts");
  await writeFile(source, "");
  assert.equal(await findPi({ currentEntry: source, platform: "win32", path: npm }), cli);
});

test("standalone install and unrelated JS entry points fall back to npm on PATH", async (t) => {
  const root = await fixture(t);
  const cli = await makePi(join(root, "node_modules", packageName));
  const sdkHost = join(root, "node_modules", packageName, "dist", "index.js");
  await writeFile(sdkHost, "");
  const options = { platform: "win32", path: `"${root}"` };
  assert.equal(await findPi(options), cli);
  assert.equal(await findPi({ ...options, currentEntry: sdkHost }), cli);
});
