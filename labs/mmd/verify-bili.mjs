import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir, writeFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, request } from "node:http";
import { once } from "node:events";

test("Bilibili import restricts links, persists a video and reuses per-page results", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "bili-lab-"));
  process.env.TG3D_ROOT = root;
  t.after(() => rm(root, { recursive: true, force: true }));
  const { bili, parseLink, prioritize } = await import("./bili.mjs");
  const choices = [
    { q: 120, hit: { sourceFps: 25 } },
    { q: 74, video: { frame_rate: "60" } },
    { q: 116, video: { frameRate: "60000/1001" } },
  ];
  assert.equal(prioritize([...choices], true)[0].q, 116);
  assert.equal(prioritize([...choices], false)[0].q, 120);
  assert.equal(prioritize([{ q: 64 }, { q: 32, video: { frameRate: "25" } }], true)[0].q, 64);
  assert.equal(
    prioritize(
      [
        { q: 120, video: { frameRate: "50" } },
        { q: 116, video: { frameRate: "30" } },
      ],
      true
    )[0].q,
    120
  );
  const id = "BV" + (await import("node:crypto")).randomBytes(5).toString("hex"),
    key = id + "-2-q64";
  await assert.rejects(parseLink("https://example.org/video/" + id));
  await assert.rejects(parseLink("https://www.bilibili.com/video/" + id + "/?p=0"));
  assert.deepEqual(await parseLink(id), { id, page: 1 });
  const server = createServer((req, res) => bili(req.url.slice(1), req, res));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const call = (path, input, origin = "http://127.0.0.1:4178", lan = false, access) =>
    new Promise((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port: server.address().port,
          path: "/bili/" + path,
          method: input ? "POST" : "GET",
          headers: {
            ...(lan ? { "x-lab-lan": "1" } : {}),
            ...(access ? { "x-lab-access": access } : {}),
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
  const { code } = JSON.parse((await call("access", { action: "show" })).body);
  assert.ok(code);
  const remote = (path, body) => call(path, body, undefined, true, code);
  assert.equal((await remote("access", { action: "show" })).status, 403);
  const tools = join(root, "bili", "tools");
  await mkdir(tools, { recursive: true });
  await writeFile(
    join(tools, "qrcode.mjs"),
    'export function qrcode(){return {addData(){},make(){},createDataURL(){return "image"}}}'
  );
  let memberRequests = 0;
  t.mock.method(globalThis, "fetch", async (u, options) => {
    const url = new URL(u);
    if (url.hostname === "passport.bilibili.com") {
      if (url.pathname.endsWith("/generate"))
        return Response.json({
          code: 0,
          data: { url: "https://passport.bilibili.com/test", qrcode_key: "fixture" },
        });
      return Response.json(
        { code: 0, data: { code: 0 } },
        { headers: { "Set-Cookie": "SESSDATA=test; Path=/" } }
      );
    }
    if (options.headers.Cookie) {
      assert.equal(url.hostname, "api.bilibili.com");
      assert.ok(url.pathname.endsWith("/playurl"));
      memberRequests++;
    }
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
  assert.equal(JSON.parse((await remote("login", { action: "start" })).body).image, "image");
  assert.deepEqual(JSON.parse((await remote("login", { action: "poll" })).body), {
    connected: true,
  });
  assert.deepEqual(JSON.parse((await call("login", { action: "status" })).body), {
    connected: true,
  });
  assert.match((await remote("import", input)).body, /"item"/);
  assert.equal(memberRequests, 2);
  await call("import", input, undefined, true);
  assert.equal(memberRequests, 2);
  await call("import", input);
  assert.equal(memberRequests, 4);
  await remote("login", { action: "forget" });
  assert.equal(JSON.parse((await call("login", { action: "status" })).body).connected, false);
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
  quality = 116;
  assert.match((await call("import", { ...input, quality: "fast" })).body, /-q116/);
  assert.match((await call("import", input)).body, /-q120/);
  const fastData = { ...data, fps: 60, frames: Array(60).fill(frame) };
  assert.equal((await call(id + "-2-q116/track", { data: fastData, limit: 0 })).status, 200);
  assert.equal(
    (
      await call(key + "/track", {
        data: { ...fastData, fps: 61, frames: Array(61).fill(frame) },
        limit: 0,
      })
    ).status,
    400
  );
  assert.deepEqual(JSON.parse((await call(key + "/track")).body).data, data);
  const target = key + "/delete",
    args = { updated: list[0].updated };
  assert.equal((await call(target, args, undefined, true)).status, 403);
  assert.equal((await remote(target, { updated: args.updated - 1 })).status, 400);
  assert.equal((await call(key + "/video")).body, "video");
  const arms = new URL("./gene/mocap/" + key + ".arms.json", import.meta.url);
  await writeFile(arms, "{}", { flag: "wx" });
  t.after(() => rm(arms, { force: true }));
  assert.equal((await remote(target, args)).status, 200);
  for (const path of [
    arms,
    ...[".capture", ".mp4", ".json"].map((ext) => join(root, "bili", key + ext)),
  ])
    await assert.rejects(stat(path), { code: "ENOENT" });
  assert.equal((await call(id + "-2-q120/video")).body, "video");
  assert.equal(JSON.parse((await call("list")).body).length, 2);
  await call("access", { action: "reset" });
  assert.equal((await remote("login", { action: "status" })).status, 403);
});
