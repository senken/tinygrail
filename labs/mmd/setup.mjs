import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import assets from "./assets.json" with { type: "json" };

process.chdir(fileURLToPath(new URL(".", import.meta.url)));
const run = promisify(execFile);
const revision = "c7eace43dffaccff6ad0597433ef85fa57c91e03";
const digest = async (path) =>
  createHash("sha256")
    .update(await readFile(path))
    .digest("hex")
    .toUpperCase();
async function fetchFile(path, hash, urls) {
  if ((await digest(path).catch(() => null)) === hash) return;
  await mkdir(dirname(path), { recursive: true });
  const tmp = path + "." + process.pid + ".part";
  for (const url of urls) {
    try {
      console.log("Downloading", path);
      await run("curl", ["-fsSL", "--max-time", "60", url, "-o", tmp]);
      if ((await digest(tmp)) !== hash) throw Error("SHA-256 mismatch");
      await rename(tmp, path);
      return;
    } catch (e) {
      console.warn(e.message);
    } finally {
      await rm(tmp, { force: true });
    }
  }
  throw Error("Could not download " + path);
}
const archive = "node_modules/three-0.169.0.tgz";
await fetchFile(archive, "C86D0937570FB425D981E156DDF919C43DBC45D4E91FD7C8DD0DE56723B3EC71", [
  "https://registry.npmjs.org/three/-/three-0.169.0.tgz",
]);
await mkdir("node_modules/three", { recursive: true });
await run("tar", ["-xf", archive, "-C", "node_modules/three", "--strip-components", "1"]);
const queue = Object.entries(assets);
async function worker() {
  while (queue.length) {
    const [path, hash] = queue.shift();
    await fetchFile("gene/" + path, hash, [
      "https://cdn.jsdelivr.net/gh/mmdagent-ex/gene@" + revision + "/" + path,
      "https://raw.githubusercontent.com/mmdagent-ex/gene/" + revision + "/" + path,
    ]);
  }
}
await Promise.all(Array.from({ length: 5 }, worker));
console.log("Ready. Run node serve.mjs");
