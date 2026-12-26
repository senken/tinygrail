// Optional companion for an already running lab that predates /bili/.
import { createServer } from "node:http";
import { lanAccess } from "./lan.mjs";
import { bili } from "./bili.mjs";
const armsOnly = process.argv[2] === "--arms-only";
const port = armsOnly ? 4193 : 4192;
for (const address of ["127.0.0.1", ...process.argv.slice(armsOnly ? 3 : 2)]) {
  const allow = address === "127.0.0.1" ? null : lanAccess(address);
  createServer((req, res) => {
    const host = req.headers.host;
    const origin = req.headers.origin;
    const local = host === "localhost:" + port && !allow ? "localhost" : address;
    if (
      host !== local + ":" + port ||
      origin !== "http://" + local + ":4178" ||
      !req.url.startsWith("/bili/") ||
      (armsOnly && !/^\/bili\/BV[0-9A-Za-z]{10}-[1-9]\d{0,3}(?:-q\d{1,3})?\/arms$/.test(req.url)) ||
      (allow && !allow(req.socket.remoteAddress, { host: local + ":4178", origin }, "GET"))
    )
      return res.writeHead(403).end();
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods", "GET, POST");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Lab-Access");
      return res.writeHead(204).end();
    }
    req.headers.host = "127.0.0.1:4178";
    req.headers.origin = "http://127.0.0.1:4178";
    return bili(req.url.slice(1), req, res, !allow);
  }).listen(port, address);
}
