import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, request } from "node:http";
import { once } from "node:events";

test("Bilibili import restricts links, persists a video and reuses per-page results", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "bili-lab-"));
  process.env.TG3D_ROOT = root;
  t.after(() => rm(root, { recursive: true, force: true }));
  const { bili, parseLink } = await import("./bili.mjs");
  const id = "BV1KzUDzbEiu",
    key = id + "-2-q64";
  await assert.rejects(parseLink("https://example.org/video/" + id));
  await assert.rejects(parseLink("https://www.bilibili.com/video/" + id + "/?p=0"));
  assert.deepEqual(await parseLink(id), { id, page: 1 });
  const server = createServer((req, res) => bili(req.url.slice(1), req, res));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const call = (path, input, origin = "http://127.0.0.1:4178", lan = false) =>
    new Promise((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port: server.address().port,
          path: "/bili/" + path,
          method: input ? "POST" : "GET",
          headers: {
            ...(lan ? { "x-lab-lan": "1" } : {}),
            host: "127.0.0.1:4178",
            origin,
            "content-type": "application/json",
          },
        },
        async (res) => {
          let body = "";
          for await (const c of res) body += c;
          resolve({ status: res.statusCode, body });
        }
      );
      req.on("error", reject);
      req.end(JSON.stringify(input));
    });
  const input = { url: "https://www.bilibili.com/video/" + id + "/?p=2" };
  assert.equal((await call("import", input, "http://other")).status, 403);
  assert.equal((await call("login", { action: "status" }, undefined, true)).status, 403);
  assert.deepEqual(JSON.parse((await call("login", { action: "status" })).body), {
    connected: false,
  });
  let downloads = 0,
    quality = 64;
  t.mock.method(globalThis, "fetch", async (u) => {
    const url = new URL(u);
    if (url.hostname === "b23.tv")
      return new Response(null, { status: 302, headers: { location: input.url } });
    if (url.hostname === "example.bilivideo.com") {
      downloads++;
      return new Response("video", { headers: { "content-type": "video/mp4" } });
    }
    assert.equal(url.hostname, "api.bilibili.com");
    const data = url.pathname.endsWith("view")
      ? { bvid: id, title: "test", pages: [{}, { cid: 22, duration: 1, part: "P2" }] }
      : {
          quality,
          format: "mp4720",
          timelength: 1000,
          durl: [{ url: "https://example.bilivideo.com/x", size: 5 }],
        };
    return Response.json({ code: 0, data });
  });
  assert.deepEqual(await parseLink("分享 https://b23.tv/abcdef"), { id, page: 2 });
  for (let i = 0; i < 2; i++) assert.match((await call("import", input)).body, /"item"/);
  assert.equal(downloads, 1);
  assert.equal((await call(key + "/video")).body, "video");
  assert.equal((await call(key + "/track", { data: {} })).status, 400);
  const frame = { body: Array.from({ length: 33 }, () => Array(7).fill(0)), palms: [] };
  const data = {
    version: 1,
    crop: "full",
    fps: 10,
    duration: 1,
    width: 1280,
    height: 720,
    frames: Array(10).fill(frame),
  };
  assert.equal((await call(key + "/track", { data, limit: 0, hands: true })).status, 200);
  assert.deepEqual(JSON.parse((await call(key + "/track")).body).data, data);
  const list = JSON.parse((await call("list")).body);
  assert.equal(list.length, 1);
  assert.equal(list[0].track.fps, 10);
  assert.equal(list[0].key, key);
  assert.match((await call("import", { ...input, quality: 120 })).body, /4K 不可用/);
  assert.equal((await call("import", { ...input, quality: -1 })).status, 400);
  quality = 120;
  assert.match((await call("import", input)).body, /-q120/);
  quality = 64;
  assert.match((await call("import", input)).body, /-q120/);
  assert.match((await call("import", { ...input, quality: 64 })).body, /-q64/);
  assert.equal(downloads, 2);
  assert.equal(JSON.parse((await call("list")).body).length, 2);
  assert.deepEqual(JSON.parse((await call(key + "/track")).body).data, data);
});
