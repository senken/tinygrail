import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
process.chdir(fileURLToPath(new URL(".", import.meta.url)));
createServer(async (req, res) => {
  const path = req.url.split("?")[0].slice(1) || "index.html";
  if (
    !/^(index\.html|maker\.(?:html|js|css)|avatar\.js|studio\.js|poses\.js|(?:gene|node_modules\/three)\/[\w./-]+)$/.test(
      path
    ) ||
    path.includes("..")
  )
    return res.writeHead(404).end();
  try {
    const data = await readFile(path);
    res.setHeader(
      "Content-Type",
      {
        html: "text/html; charset=utf-8",
        js: "text/javascript",
        css: "text/css",
        png: "image/png",
      }[path.split(".").pop()] || "application/octet-stream"
    );
    res.end(data);
  } catch {
    res.writeHead(404).end();
  }
}).listen(4178, "127.0.0.1", () => console.log("http://127.0.0.1:4178/"));
