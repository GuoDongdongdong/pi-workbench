import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { test } from "node:test";
import { findPi } from "../extensions/web-chat/launcher-platform.mjs";

const packageName = "@earendil-works/pi-coding-agent";

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "pi-workspace-cli-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  async function createPackage(directory) {
    const entry = "dist/bundle/cli.js";
    const cli = join(directory, entry);
    await mkdir(dirname(cli), { recursive: true });
    await writeFile(join(directory, "package.json"), JSON.stringify({ name: packageName, bin: { pi: entry } }));
    await writeFile(cli, "");
    return cli;
  }
  const checkout = join(root, "My-Pi", "packages", "coding-agent");
  const localCli = await createPackage(checkout);
  const currentEntry = join(checkout, "src", "cli.ts");
  await mkdir(dirname(currentEntry));
  await writeFile(currentEntry, "");
  return { root, localCli, currentEntry, createPackage };
}

test("installed Pi takes precedence over both a source entry and a legacy launcher CLI", async (t) => {
  const { root, localCli, currentEntry, createPackage } = await fixture(t);
  const npm = join(root, "npm install");
  const installed = await createPackage(join(npm, "node_modules", packageName));
  const options = { platform: "win32", path: [".", `"${npm}"`].join(delimiter), appData: "" };
  assert.equal(await findPi({ ...options, currentEntry }), installed);
  assert.equal(await findPi({ ...options, savedCli: localCli }), installed);
});

test("an old Windows launcher can find npm's default directory without it on PATH", async (t) => {
  const { root, localCli, createPackage } = await fixture(t);
  const appData = join(root, "AppData");
  const installed = await createPackage(join(appData, "npm", "node_modules", packageName));
  assert.equal(await findPi({ platform: "win32", path: "", appData, savedCli: localCli }), installed);
});

test("the current checkout or a saved CLI remains a fallback when Pi is not installed", async (t) => {
  const { localCli, currentEntry } = await fixture(t);
  const options = { platform: "win32", path: "", appData: "" };
  assert.equal(await findPi({ ...options, currentEntry }), localCli);
  assert.equal(await findPi({ ...options, savedCli: localCli }), localCli);
});
