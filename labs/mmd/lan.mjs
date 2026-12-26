// Optional front door for a trusted LAN. The underlying job queue and
// model endpoints stay on loopback, including when the lab is already up.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { BlockList, isIPv4 } from "node:net";
import { networkInterfaces } from "node:os";
import { join } from "node:path";

const privateRange = new BlockList();
privateRange.addSubnet("10.0.0.0", 8);
privateRange.addSubnet("172.16.0.0", 12);
privateRange.addSubnet("192.168.0.0", 16);

export function lanAccess(address, interfaces = networkInterfaces()) {
  const nic = Object.values(interfaces)
    .flat()
    .find((n) => n.address === address && !n.internal);
  const prefix = Number(nic?.cidr?.split("/")[1]);
  if (
    !nic ||
    !isIPv4(address) ||
    !privateRange.check(address) ||
    !Number.isInteger(prefix) ||
    prefix < 1
  )
    throw Error("请指定本机局域网网卡的私有 IPv4 地址，例如 node serve.mjs --lan 192.168.1.20");
  const network = new BlockList();
  network.addSubnet(address, prefix);
  const host = address + ":4178";
  return (peer, headers, method) => {
    if (!isIPv4(peer) || !privateRange.check(peer) || !network.check(peer) || headers.host !== host)
      return false;
    if (headers.origin && headers.origin !== "http://" + host) return false;
    const site = headers["sec-fetch-site"];
    if (
      site &&
      site !== "same-origin" &&
      site !== "none" &&
      headers["sec-fetch-mode"] !== "navigate"
    )
      return false;
    return (
      method === "GET" ||
      method === "HEAD" ||
      (method === "POST" && headers.origin === "http://" + host)
    );
  };
}

// The LAN page uses ordinary HTTP, where SubtleCrypto may be unavailable.
// Resolve only the atlas matching the same sheet served by this lab.
async function atlasPath() {
  const sheet = await readFile(
    join(process.env.TG3D_ROOT || "G:/models/tg3d", "astra", "sheet.jpg")
  );
  return "/eyes-" + createHash("sha256").update(sheet).digest("hex") + ".png";
}
export function startLan(address) {
  const allow = lanAccess(address);
  const server = createServer(async (req, res) => {
    if (!allow(req.socket.remoteAddress, req.headers, req.method)) return res.writeHead(403).end();
    const path = req.url.split("?")[0];
    const review = path === "/vision/local" || path === "/vision/strata";
    if (!path.startsWith("/") || path.startsWith("//") || path.includes(".."))
      return res.writeHead(404).end();
    if (review && req.method !== "POST") return res.writeHead(405).end();
    if (
      req.method === "POST" &&
      !review &&
      !/^\/bili\/(import|login|BV[0-9A-Za-z]{10}-[1-9]\d{0,3}(?:-q\d{1,3})?\/(?:track|arms|delete))$/.test(
        path
      ) &&
      !/^\/jobs\/(hy|sf)\/(5000|10000|25000|50000)$/.test(path)
    )
      return res.writeHead(404).end();
    // Use only fixed local destinations. Never pass client cookies, Host,
    // credentials or proxy headers to the loopback servers.
    const headers = {};
    if (req.method === "POST") {
      headers["x-lab-lan"] = "1";
      if (path.startsWith("/bili/") && req.headers["x-lab-access"])
        headers["x-lab-access"] = req.headers["x-lab-access"];
      headers.origin = "http://127.0.0.1:4178";
      headers["content-type"] = req.headers["content-type"] || "";
    }
    const port = review ? (path === "/vision/local" ? 4189 : 4191) : 4178;
    let target = review ? "/vision/review" : path;
    if (path === "/eye-atlas.png") {
      try {
        target = await atlasPath();
      } catch {
        return res.writeHead(404).end();
      }
    }
    const upstream = request(
      { host: "127.0.0.1", port, path: target, method: req.method, headers },
      (response) => {
        // Plain HTTP LAN origins cannot opt into cross-origin isolation.
        // Keep the lab’s single-thread WASM fallback on these clients.
        const out = { "Cross-Origin-Resource-Policy": "same-origin" };
        for (const key of ["content-type", "content-length", "cache-control"]) {
          if (response.headers[key]) out[key] = response.headers[key];
        }
        res.writeHead(response.statusCode, out);
        response.on("error", () => res.destroy());
        response.pipe(res);
      }
    );
    upstream.on("error", () => {
      if (res.destroyed) return;
      if (res.headersSent) return res.destroy();
      res.writeHead(502, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          error: review ? "主机视觉评审服务未启动" : "请先启动主机上的角色实验室",
        })
      );
    });
    res.on("close", () => upstream.destroy());
    req.pipe(upstream);
  });
  server.listen(4178, address, () =>
    console.log("LAN http://" + address + ":4178/gene/study/design.html")
  );
  return server;
}
if (import.meta.main) startLan(process.argv[2]);
