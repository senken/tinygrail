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
      const options = ["-fsSL", "--max-time", "240", url, "-o", tmp];
      if (process.platform === "win32" && url.startsWith("https://huggingface.co/")) {
        const { stdout } = await run("powershell.exe", [
          "-NoProfile",
          "-Command",
          "[System.Net.WebRequest]::DefaultWebProxy.GetProxy('https://huggingface.co').AbsoluteUri",
        ]);
        if (stdout.trim() !== "https://huggingface.co/") options.push("--proxy", stdout.trim());
      }
      await run("curl", options);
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
if (process.argv.includes("--vision")) {
  const model =
    "https://huggingface.co/Th3ro/wd-swinv2-tagger-v3-Q8/resolve/a475b3621c8ea40b5cc2fd798ff16dca69c44d7e/";
  const ort = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/";
  const files = {
    "model.onnx": "D91E54A7A0097014AEED5C41410747531E262D25EE5C2F6E946B7647F0B5878C",
    "ort-wasm-simd-threaded.mjs":
      "30DD851D9C00622940500F71DDD2FF8820C5CB65270816080175B958705385A8",
    "ort-wasm-simd-threaded.wasm":
      "71AEF04959C5C1B6DE461B6538E2058E306610034A85AAD2742D0C7FD4533FE4",
    "ort.wasm.min.mjs": "6EF726F355B791129F7DDF3F62E7877A16B9B777ABE87004B8AB306E6B9CF265",
    "selected_tags.csv": "298633D94D0031D2081C0893F29C82EAB7F0DF00B08483BA8F29D1E979441217",
  };
  await Promise.all(
    Object.entries(files).map(([name, hash]) =>
      fetchFile("node_modules/vision/" + name, hash, [
        (name.startsWith("ort") ? ort : model) + name,
      ])
    )
  );
}
if (process.argv.includes("--mocap")) {
  const pkg = "node_modules/tasks-vision-0.10.22-rc.20250304.tgz";
  await fetchFile(pkg, "22394F64B4AD92D1E97A586EA08002D73735A390B726AF40BEAC9BB3B0CC6563", [
    "https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-0.10.22-rc.20250304.tgz",
  ]);
  await mkdir("gene/mocap", { recursive: true });
  await run("tar", [
    "-xf",
    pkg,
    "-C",
    "gene/mocap",
    "--strip-components",
    "1",
    "package/vision_bundle.mjs",
    "package/wasm",
  ]);
  const google = "https://storage.googleapis.com/mediapipe-models/";
  await fetchFile(
    "gene/mocap/pose_landmarker_lite.task",
    "59929E1D1EE95287735DDD833B19CF4AC46D29BC7AFDDBBF6753C459690D574A",
    [google + "pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task"]
  );
  await fetchFile(
    "gene/mocap/pose_landmarker_full.task",
    "5134A3AAD27A58B93DA0088D431F366DA362B44E3CCFBE3462B3827A839011B1",
    [google + "pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task"]
  );
  await fetchFile(
    "gene/mocap/face_landmarker.task",
    "64184E229B263107BC2B804C6625DB1341FF2BB731874B0BCC2FE6544E0BC9FF",
    [google + "face_landmarker/face_landmarker/float16/1/face_landmarker.task"]
  );
  await fetchFile(
    "gene/mocap/hand_landmarker.task",
    "FBC2A30080C3C557093B5DDFC334698132EB341044CCEE322CCF8BCF3607CDE1",
    [google + "hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task"]
  );
}
console.log("Ready. Run node serve.mjs");
