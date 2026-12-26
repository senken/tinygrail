import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { login, memberHeaders } from "./bili-session.mjs";
import { readTiming, rate } from "./gene/study/frame-rate.mjs";
import { openAsBlob, createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { randomUUID, randomBytes, timingSafeEqual } from "node:crypto";
import { validate } from "./gene/study/capture-format.mjs";

const dir = join(process.env.TG3D_ROOT || "G:/models/tg3d", "bili");
const bv = /^BV[0-9A-Za-z]{10}$/;
const keyPattern = /^BV[0-9A-Za-z]{10}-[1-9]\d{0,3}(?:-q\d{1,3})?$/;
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
async function sourceRate(file) {
  try {
    return (await readTiming(await openAsBlob(file)))?.fps || 0;
  } catch {
    return 0;
  }
}
async function info(key) {
  const data = JSON.parse(await readFile(meta(key), "utf8"));
  if ((await stat(movie(key))).size !== data.bytes) reject("缓存视频不完整");
  data.sourceFps ||= await sourceRate(movie(key));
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
async function api(path, signal, credentials = {}) {
  const res = await fetch("https://api.bilibili.com/x/" + path, {
    headers: { ...headers, ...credentials },
    signal,
    redirect: "error",
  });
  if (!res.ok) reject("B 站请求失败 · " + res.status);
  const result = await res.json();
  if (result.code !== 0 || !result.data)
    reject("B 站未返回视频 · " + (result.message || result.code));
  return result.data;
}
const grades = [127, 120, 116, 112, 80, 74, 64, 32, 16];
const maxBytes = 1024 * mb;
const fileKey = (base, quality) => base + "-q" + quality;
async function cached(base) {
  const keys = [base, ...grades.map((q) => fileKey(base, q))];
  const items = await Promise.all(keys.map((k) => info(k).catch(() => null)));
  return items.filter((x) => x && grades.includes(x.quality));
}
function qualityLabel(q) {
  return {
    127: "8K",
    120: "4K",
    116: "1080P 60",
    112: "1080P+",
    80: "1080P",
    74: "720P 60",
    64: "720P",
    32: "480P",
    16: "360P",
  }[q];
}
function fpsOf(s) {
  return (
    rate(s.hit?.sourceFps) ||
    rate(s.video?.frameRate) ||
    rate(s.video?.frame_rate) ||
    ([116, 74].includes(s.q) ? 60 : 0)
  );
}
export function prioritize(sources, fast) {
  // 60000/1001 and 60 are the same tier. Sampling is capped at 60.
  // Some progressive MP4s omit frameRate. Keep them in the normal-rate
  // tier instead of preferring a smaller 25 fps DASH track by accident.
  const nominal = Math.max(0, ...sources.map(fpsOf).filter((f) => f <= 30));
  const tier = (s) => Math.min(60, Math.round(fpsOf(s) || nominal));
  return sources.sort((a, b) => (fast && tier(b) - tier(a)) || b.q - a.q);
}
async function download(input, signal, send, quality, authorized) {
  const fast = quality === "fast";
  if (fast) quality = 0;
  if (quality !== 0 && !grades.includes(quality)) reject("未知清晰度");
  const { id, page } = await parseLink(input, signal);
  const credentials = authorized ? memberHeaders() : {};
  let hits = bv.test(id) ? await cached(id + "-" + page) : [];
  const exact = hits.find((x) => x.quality === (quality || grades[0]));
  if (exact && !fast) return exact;
  let view;
  try {
    view = await api(
      "web-interface/view?" + (bv.test(id) ? "bvid=" + id : "aid=" + id.slice(2)),
      signal
    );
  } catch (e) {
    if (!quality && hits.length && !signal.aborted)
      return prioritize(
        hits.map((hit) => ({ hit, q: hit.quality })),
        fast
      )[0].hit;
    throw e;
  }
  const part = view.pages?.[page - 1];
  if (!bv.test(view.bvid) || !Number.isSafeInteger(part?.cid)) reject("未找到指定分 P");
  const base = view.bvid + "-" + page;
  if (!bv.test(id)) hits = await cached(base);
  const link = "https://www.bilibili.com/video/" + view.bvid + "/?p=" + page;
  const title = (view.title + (view.pages.length > 1 ? " · P" + page + " " + part.part : "")).slice(
    0,
    160
  );
  const common =
    "player/playurl?bvid=" +
    view.bvid +
    "&cid=" +
    part.cid +
    "&qn=" +
    (quality || 127) +
    "&fnver=0&fourk=1&fnval=";
  const [dash, mp4] = await Promise.all(
    ["4048", "1&platform=html5"].map(async (mode) => {
      try {
        const p = await api(common + mode, signal, credentials);
        if (p.is_preview || p.timelength / 1000 + 3 < part.duration) return null;
        return p;
      } catch (e) {
        signal.throwIfAborted();
        return null;
      }
    })
  );
  const sources = hits.map((hit) => ({ q: hit.quality, hit }));
  if (
    mp4?.durl?.length === 1 &&
    mp4.format?.includes("mp4") &&
    mp4.durl[0].url &&
    grades.includes(mp4.quality)
  )
    sources.push({
      q: mp4.quality,
      video: {
        ...mp4.durl[0],
        frameRate:
          mp4.durl[0].frameRate ??
          mp4.frame_rate ??
          dash?.dash?.video?.find((v) => v.id === mp4.quality)?.frameRate,
      },
    });
  const audios = dash?.dash?.audio
    ?.filter((x) => x.codecs?.startsWith("mp4a"))
    .sort((a, b) => b.bandwidth - a.bandwidth);
  const codecs = ["avc1", "av01", "hev1", "hvc1"];
  const rank = (v) => codecs.findIndex((c) => v.codecs?.startsWith(c));
  if (audios?.length)
    for (const video of [...(dash.dash.video ?? [])]
      .filter((x) => rank(x) >= 0)
      .sort((a, b) => rank(a) - rank(b))) {
      if (grades.includes(video.id) && !video.drm_tech_type && !video.widevine_pssh)
        sources.push({ q: video.id, video, audios });
    }
  const available = [...new Set(sources.map((s) => s.q))].sort((a, b) => b - a);
  const choices = prioritize(
    sources.filter(
      (s) => (!quality || quality === s.q) && (s.hit || !hits.some((hit) => hit.quality === s.q))
    ),
    fast
  );
  if (!choices.length)
    reject(
      (quality ? qualityLabel(quality) + " 不可用" : "未获取到完整视频") +
        (available.length ? " · 可用 " + available.map(qualityLabel).join("、") : "") +
        (credentials.Cookie ? " · 请检查会员权限或重新登录" : " · 可在主机扫码登录")
    );
  let last;
  for (const choice of choices) {
    signal.throwIfAborted();
    if (choice.hit) return choice.hit;
    const { q, video, audios: sound } = choice;
    const key = fileKey(base, q);
    const tmp = movie(key) + "." + randomUUID();
    try {
      const progress = (bytes, total) => send({ title, quality: q, bytes, total });
      const n = await transfer(video, tmp, link, signal, progress, maxBytes);
      if (sound) {
        for (const audio of sound) {
          try {
            await transfer(
              audio,
              tmp + ".audio",
              link,
              signal,
              (bytes, total) => progress(n + bytes, total ? n + total : 0),
              maxBytes - n
            );
            break;
          } catch (e) {
            if (signal.aborted || audio === sound.at(-1)) throw e;
          }
        }
        const ff =
          process.env.TG3D_FFMPEG ||
          (process.platform === "win32" ? join(dir, "tools", "ffmpeg.exe") : "ffmpeg");
        try {
          await promisify(execFile)(
            ff,
            [
              "-nostdin",
              "-loglevel",
              "error",
              "-protocol_whitelist",
              "file",
              "-f",
              "mov",
              "-i",
              tmp,
              "-protocol_whitelist",
              "file",
              "-f",
              "mov",
              "-i",
              tmp + ".audio",
              "-map",
              "0:v:0",
              "-map",
              "1:a:0",
              "-c",
              "copy",
              "-movflags",
              "+faststart",
              "-f",
              "mp4",
              tmp + ".mux",
            ],
            { windowsHide: true, signal }
          );
        } catch {
          reject("音视频合并失败，请检查 FFmpeg 或运行 node setup-bili.mjs");
        }
      }
      signal.throwIfAborted();
      const output = sound ? tmp + ".mux" : tmp;
      const item = {
        key,
        title,
        link,
        bytes: (await stat(output)).size,
        quality: q,
        sourceFps: (await sourceRate(output)) || fpsOf(choice),
        duration: part.duration,
        updated: Date.now(),
      };
      await rename(output, movie(key));
      await commit(meta(key), JSON.stringify(item));
      return item;
    } catch (e) {
      signal.throwIfAborted();
      last = e;
    } finally {
      await Promise.all(["", ".audio", ".mux"].map((s) => rm(tmp + s, { force: true })));
    }
  }
  throw last;
}
async function transfer(media, tmp, link, signal, progress, limit) {
  if (media.size > limit) reject("视频超过 1 GB，请裁切后本地导入");

  let bytes = 0;
  let ok = false;
  for (const src of [
    media.url ?? media.baseUrl ?? media.base_url,
    ...(media.backupUrl ?? media.backup_url ?? []),
  ].slice(0, 3)) {
    const url = new URL(src);
    if (!/^https?:$/.test(url.protocol) || url.port || !url.hostname.endsWith(".bilivideo.com"))
      continue;
    url.protocol = "https:";
    try {
      const res = await fetch(url, {
        headers: { ...headers, Referer: link, Range: "bytes=0-" },
        signal,
        redirect: "error",
      });
      if (!res.ok || res.headers.get("content-type")?.includes("text")) {
        await res.body?.cancel();
        continue;
      }
      const total =
        Number(res.headers.get("content-range")?.split("/")[1]) ||
        Number(res.headers.get("content-length")) ||
        media.size;
      bytes = 0;
      let last = 0;
      await pipeline(
        res.body,
        async function* (chunks) {
          for await (const chunk of chunks) {
            bytes += chunk.length;
            if (bytes > limit) reject("视频过大");
            if (Date.now() - last > 250) {
              progress(bytes, total);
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
  return bytes;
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
let reviewing;
async function reviewVideo(key, res, send) {
  if (reviewing || saving.has(key)) reject("主机正在处理视频，请稍后重试");
  const root = process.env.TG3D_ROOT || "G:/models/tg3d";
  const arms = join(root, "vision", "arms");
  const python = process.env.TG3D_PYTHON || join(arms, "env", "Scripts", "python.exe");
  const script = fileURLToPath(new URL("./refine-arms.py", import.meta.url));
  reviewing = key;
  try {
    const child = spawn(
      python,
      [
        "-B",
        script,
        key,
        "--cache",
        dir,
        "--model",
        join(arms, "end2end.onnx"),
        "--segment",
        join(root, "u2netp.onnx"),
        "--reuse",
      ],
      { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }
    );
    const cancel = () => child.kill();
    res.once("close", cancel);
    const timer = setTimeout(cancel, 3600000);
    try {
      const lines = createInterface({ input: child.stdout });
      lines.on("line", (line) => {
        if (!res.destroyed && /^\d+ \d+$/.test(line)) {
          const [frame, total] = line.split(" ").map(Number);
          send({ frame, total });
        }
      });
      const code = await new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("close", resolve);
      });
      if (code !== 0) reject("RTMW 复核失败，请检查主机模型和视频");
    } finally {
      clearTimeout(timer);
      res.off("close", cancel);
    }
  } finally {
    reviewing = undefined;
  }
}
// Pairing is scoped to this lab process. The proxy sets x-lab-lan itself.
let accessCode = randomBytes(9).toString("base64url");
function paired(req) {
  const supplied = Buffer.from(req.headers["x-lab-access"] ?? "");
  const expected = Buffer.from(accessCode);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
const removing = new Set();
async function deleteCache(key, updated) {
  if (downloading || reviewing === key || saving.has(key) || removing.has(key))
    reject("视频正在处理，请稍后再删除");
  removing.add(key);
  try {
    const item = JSON.parse(await readFile(meta(key), "utf8"));
    if (!Number.isFinite(updated) || updated !== item.updated || item.key !== key)
      reject("缓存已更新，请刷新列表后再确认");
    const review = fileURLToPath(new URL("./gene/mocap/" + key + ".arms.json", import.meta.url));
    // Keep metadata until all payloads have been removed. Retries are idempotent.
    for (const file of [review, track(key), movie(key), meta(key)]) await rm(file, { force: true });
  } finally {
    removing.delete(key);
  }
}
let downloading = false;
const saving = new Set();
export async function bili(path, req, res, local = !req.headers["x-lab-lan"]) {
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
    const authorized = local || paired(req);
    const denied = () =>
      res.writeHead(403).end(JSON.stringify({ error: "请先输入主机的局域网访问码" }));
    if (post && path === "bili/access") {
      if (!local) return denied();
      const { action } = await body(req, 512);
      if (action === "reset") accessCode = randomBytes(9).toString("base64url");
      return res.end(JSON.stringify({ code: accessCode }));
    }
    if (post && path === "bili/login") {
      if (!authorized) return denied();
      const { action } = await body(req, 512);
      return res.end(JSON.stringify(await login(action, dir, headers)));
    }
    if (!post && path === "bili/list") {
      const keys = (await readdir(dir)).filter(
        (f) => f.endsWith(".json") && keyPattern.test(f.slice(0, -5))
      );
      const items = await Promise.all(keys.map((f) => info(f.slice(0, -5)).catch(() => null)));
      return res.end(JSON.stringify(items.filter(Boolean).sort((a, b) => b.updated - a.updated)));
    }
    if (post && path === "bili/import") {
      if (req.headers["x-lab-access"] && !authorized) return denied();
      if (downloading || removing.size) reject("已有视频正在下载，请稍后重试");
      downloading = true;
      const controller = new AbortController();
      res.on("close", () => controller.abort());
      res.setHeader("Content-Type", "application/x-ndjson");
      try {
        const { url, quality = 0 } = await body(req, 4096);
        const item = await download(
          url,
          AbortSignal.any([controller.signal, AbortSignal.timeout(600000)]),
          send,
          quality,
          authorized
        );
        send({ item });
        return res.end();
      } finally {
        downloading = false;
      }
    }
    const [, key, kind, extra] = path.split("/");
    if (
      extra !== undefined ||
      !keyPattern.test(key) ||
      !["video", "track", "arms", "delete"].includes(kind)
    )
      return res.writeHead(404).end();
    if (kind === "delete") {
      if (!post) return res.writeHead(405).end();
      if (!authorized) return denied();
      const { updated } = await body(req, 512);
      await deleteCache(key, updated);
      return res.end(JSON.stringify({ removed: key }));
    }
    if (removing.has(key)) reject("视频正在删除");
    const item = await info(key);
    if (kind === "arms") {
      if (!post) return res.writeHead(405).end();
      await body(req, 512);
      if (!item.track) reject("请先完成身体识别");
      res.setHeader("Content-Type", "application/x-ndjson");
      if (removing.has(key)) reject("视频正在删除");
      await reviewVideo(key, res, send);
      if (!res.destroyed) send({ item: { done: true } });
      return res.end();
    }
    if (!post) {
      const file = kind === "video" ? movie(key) : track(key);
      res.setHeader("Content-Length", (await stat(file)).size);
      if (kind === "video") res.setHeader("Content-Type", "video/mp4");
      if (req.method === "HEAD") return res.end();
      await pipeline(createReadStream(file), res);
      return;
    }
    if (kind !== "track" || removing.has(key) || saving.size || reviewing === key)
      reject("暂时无法保存，请稍后重试");
    saving.add(key);
    try {
      const { data, hands, faces, limit } = await body(req, 256 * mb);
      if ((await info(key)).updated !== item.updated) reject("视频缓存已变化，请刷新列表");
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
