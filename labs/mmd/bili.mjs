import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { randomUUID } from "node:crypto";
import { validate } from "./gene/study/capture-format.mjs";

const dir = join(process.env.TG3D_ROOT || "G:/models/tg3d", "bili");
const bv = /^BV[0-9A-Za-z]{10}$/;
const keyPattern = /^BV[0-9A-Za-z]{10}-[1-9]\d{0,3}$/;
const headers = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36",
  Referer: "https://www.bilibili.com/",
};
const mb = 1024 * 1024;
const reject = (msg) => {
  throw new Error(msg);
};
const meta = (key) => join(dir, key + ".json");
const movie = (key) => join(dir, key + ".mp4");
const track = (key) => join(dir, key + ".capture");
async function info(key) {
  const data = JSON.parse(await readFile(meta(key), "utf8"));
  if ((await stat(movie(key))).size !== data.bytes) reject("缓存视频不完整");
  return data;
}
async function commit(file, content) {
  const tmp = file + "." + randomUUID();
  try {
    await writeFile(tmp, content);
    await rename(tmp, file);
  } finally {
    await rm(tmp, { force: true });
  }
}
export async function parseLink(input, signal) {
  const text = String(input ?? "").trim();
  if (bv.test(text)) return { id: text, page: 1 };
  const match = text.match(/https?:\/\/[^\s【】<>，。]+/i);
  if (!match) reject("请输入 B 站视频链接或 BV 号");
  let url = new URL(match[0]);
  if (url.hostname === "b23.tv" && /^\/[a-zA-Z0-9]+\/?$/.test(url.pathname)) {
    const r = await fetch("https://b23.tv" + url.pathname, { redirect: "manual", headers, signal });
    await r.body?.cancel();
    if (!r.headers.get("location")) reject("短链接解析失败，请使用完整视频地址");
    url = new URL(r.headers.get("location"));
  }
  const id = url.pathname.match(/^\/video\/(BV[0-9A-Za-z]{10}|av[1-9]\d{0,15})(?:\/|$)/)?.[1];
  const p = url.searchParams.get("p") ?? "1";
  if (
    !["www.bilibili.com", "m.bilibili.com", "bilibili.com"].includes(url.hostname) ||
    !id ||
    !/^[1-9]\d{0,3}$/.test(p)
  )
    reject("仅支持 B 站普通投稿视频，请检查地址与分 P");
  return { id, page: Number(p) };
}
async function api(path, signal) {
  const res = await fetch("https://api.bilibili.com/x/" + path, {
    headers,
    signal,
    redirect: "error",
  });
  if (!res.ok) reject("B 站请求失败 · " + res.status);
  const result = await res.json();
  if (result.code !== 0 || !result.data)
    reject("B 站未返回视频 · " + (result.message || result.code));
  return result.data;
}
async function download(input, signal, send) {
  const { id, page } = await parseLink(input, signal);
  if (bv.test(id)) {
    const hit = await info(id + "-" + page).catch(() => null);
    if (hit) return hit;
  }
  const view = await api(
    "web-interface/view?" + (bv.test(id) ? "bvid=" + id : "aid=" + id.slice(2)),
    signal
  );
  const part = view.pages?.[page - 1];
  if (!bv.test(view.bvid) || !Number.isSafeInteger(part?.cid)) reject("未找到指定分 P");
  const key = view.bvid + "-" + page;
  const hit = await info(key).catch(() => null);
  if (hit) return hit;
  const link = "https://www.bilibili.com/video/" + view.bvid + "/?p=" + page;
  const title = (view.title + (view.pages.length > 1 ? " · P" + page + " " + part.part : "")).slice(
    0,
    160
  );
  const play = await api(
    "player/playurl?bvid=" +
      view.bvid +
      "&cid=" +
      part.cid +
      "&qn=80&fnval=1&fnver=0&platform=html5",
    signal
  );
  const media = play.durl?.[0];
  if (play.durl?.length !== 1 || !play.format?.includes("mp4") || !media?.url || play.is_preview)
    reject("未获取到公开的完整 MP4，可改用本地视频导入");
  if (play.timelength / 1000 + 3 < part.duration) reject("仅返回了试看片段，请改用本地视频导入");
  const limit = 1024 * mb;
  if (media.size > limit) reject("视频超过 1 GB，请裁切后本地导入");
  const tmp = movie(key) + "." + randomUUID();
  let bytes = 0;
  try {
    let ok = false;
    for (const src of [media.url, ...(media.backup_url ?? [])].slice(0, 3)) {
      const url = new URL(src);
      if (!/^https?:$/.test(url.protocol) || url.port || !url.hostname.endsWith(".bilivideo.com"))
        continue;
      url.protocol = "https:";
      try {
        const res = await fetch(url, {
          headers: { ...headers, Referer: link },
          signal,
          redirect: "error",
        });
        if (!res.ok || res.headers.get("content-type")?.includes("text")) {
          await res.body?.cancel();
          continue;
        }
        const total = Number(res.headers.get("content-length")) || media.size;
        bytes = 0;
        let last = 0;
        await pipeline(
          res.body,
          async function* (chunks) {
            for await (const chunk of chunks) {
              bytes += chunk.length;
              if (bytes > limit) reject("视频过大");
              if (Date.now() - last > 250) {
                send({ title, bytes, total });
                last = Date.now();
              }
              yield chunk;
            }
          },
          createWriteStream(tmp),
          { signal }
        );
        if (!bytes || (total && bytes !== total) || (media.size && media.size !== bytes)) continue;
        ok = true;
        break;
      } catch (e) {
        if (signal.aborted || e.code === "ENOSPC" || bytes > limit) throw e;
      }
    }
    if (!ok) reject("B 站视频下载失败，请稍后重试或导入本地文件");
    signal.throwIfAborted();
    const item = {
      key,
      title,
      link,
      bytes,
      quality: play.quality,
      duration: part.duration,
      updated: Date.now(),
    };
    await rename(tmp, movie(key));
    await commit(meta(key), JSON.stringify(item));
    return item;
  } finally {
    await rm(tmp, { force: true });
  }
}
async function body(req, max) {
  const parts = [];
  let n = 0;
  for await (const chunk of req) {
    n += chunk.length;
    if (n > max) reject("提交内容过大");
    parts.push(chunk);
  }
  return JSON.parse(Buffer.concat(parts).toString("utf8"));
}
let downloading = false;
const saving = new Set();
export async function bili(path, req, res) {
  const { host, origin } = req.headers;
  const post = req.method === "POST";
  if (
    !["127.0.0.1:4178", "localhost:4178"].includes(host) ||
    (post && (origin !== "http://" + host || req.headers["content-type"] !== "application/json")) ||
    (!post && !["GET", "HEAD"].includes(req.method))
  )
    return res.writeHead(403).end();
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const send = (data) => res.write(JSON.stringify(data) + "\n");
  try {
    await mkdir(dir, { recursive: true });
    if (!post && path === "bili/list") {
      const keys = (await readdir(dir)).filter(
        (f) => f.endsWith(".json") && keyPattern.test(f.slice(0, -5))
      );
      const items = await Promise.all(keys.map((f) => info(f.slice(0, -5)).catch(() => null)));
      return res.end(JSON.stringify(items.filter(Boolean).sort((a, b) => b.updated - a.updated)));
    }
    if (post && path === "bili/import") {
      if (downloading) reject("已有视频正在下载，请稍后重试");
      downloading = true;
      const controller = new AbortController();
      res.on("close", () => controller.abort());
      res.setHeader("Content-Type", "application/x-ndjson");
      try {
        const { url } = await body(req, 4096);
        const item = await download(
          url,
          AbortSignal.any([controller.signal, AbortSignal.timeout(600000)]),
          send
        );
        send({ item });
        return res.end();
      } finally {
        downloading = false;
      }
    }
    const [, key, kind, extra] = path.split("/");
    if (extra !== undefined || !keyPattern.test(key) || !["video", "track"].includes(kind))
      return res.writeHead(404).end();
    const item = await info(key);
    if (!post) {
      const file = kind === "video" ? movie(key) : track(key);
      res.setHeader("Content-Length", (await stat(file)).size);
      if (kind === "video") res.setHeader("Content-Type", "video/mp4");
      if (req.method === "HEAD") return res.end();
      await pipeline(createReadStream(file), res);
      return;
    }
    if (kind !== "track" || saving.size) reject("暂时无法保存，请稍后重试");
    saving.add(key);
    try {
      const { data, hands, faces, limit } = await body(req, 128 * mb);
      validate(data);
      if (
        !["full", "right", "split"].includes(data.crop) ||
        ![0, 5, 30, 60].includes(limit) ||
        data.duration > item.duration + 3
      )
        reject("识别数据与视频不符");
      const summary = {
        fps: data.fps,
        crop: data.crop,
        duration: data.duration,
        hands: !!hands,
        faces: !!faces,
        limit,
      };
      await commit(track(key), JSON.stringify({ data, ...summary }));
      item.track = summary;
      item.updated = Date.now();
      await commit(meta(key), JSON.stringify(item));
      res.end(JSON.stringify(item));
    } finally {
      saving.delete(key);
    }
  } catch (e) {
    if (res.destroyed) return;
    if (!res.headersSent) res.statusCode = 400;
    const error =
      e.name === "TimeoutError"
        ? "下载超时"
        : e.code === "ENOENT"
          ? "缓存文件不存在"
          : /[\u4e00-\u9fa5]/.test(e.message)
            ? e.message
            : "请求失败，请检查视频地址、网络或主机存储";
    res.end(JSON.stringify({ error }) + "\n");
  }
}
