import { bili } from "./bili.mjs";
import { join } from "node:path";
import { startLan } from "./lan.mjs";
import { startVision } from "./vision.mjs";
import { api } from "./jobs.mjs";
import { reference } from "./reference.mjs";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
process.chdir(fileURLToPath(new URL(".", import.meta.url)));
createServer(async (req, res) => {
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
  const path = req.url.split("?")[0].slice(1) || "index.html";
  if (path.startsWith("bili/")) return bili(path, req, res);
  if (path.startsWith("jobs/")) return api(path, req, res);
  if (path.startsWith("ref/")) return reference(path, req, res);
  const asset =
    path === "astra.glb" ||
    path === "sheet.jpg" ||
    /^eyes-[a-f0-9]{64}\.png$/.test(path) ||
    /^bases\/(base-female|hair-sample-female|base-male)\.vrm$/.test(path);
  if (
    (!asset &&
      !/^(index\.html|whale-six\.png|(?:mesh|astra|fit|contour)\.(?:html|js)|(?:face-study|gene-fit|sheet-uv|eyes|eye-source|eye-hd|eye-art|eye-trace)\.js|identify\.js|tagger\.js|node_modules\/vision\/[\w.-]+|maker\.(?:html|js|css)|avatar\.js|studio\.js|poses\.js|(?:gene|node_modules\/three)\/[\w./-]+)$/.test(
        path
      )) ||
    path.includes("..")
  )
    return res.writeHead(404).end();
  try {
    const data = await readFile(
      asset ? join(process.env.TG3D_ROOT || "G:/models/tg3d", "astra", path) : path
    );
    res.setHeader(
      "Content-Type",
      {
        html: "text/html; charset=utf-8",
        js: "text/javascript",
        css: "text/css",
        mjs: "text/javascript",
        wasm: "application/wasm",
        glb: "model/gltf-binary",
        jpg: "image/jpeg",
        png: "image/png",
      }[path.split(".").pop()] || "application/octet-stream"
    );
    res.end(data);
  } catch {
    res.writeHead(404).end();
  }
}).listen(4178, "127.0.0.1", () => {
  startVision();
  startVision(true);
  if (process.argv[2] === "--lan") startLan(process.argv[3]);
  console.log("http://127.0.0.1:4178/");
});
