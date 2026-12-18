// Only public, anonymous reads. Never accept a remote URL from the browser.
const cdn = "https://tinygrail.mange.cn/";
const oss = "https://tinygrail.oss-cn-hangzhou.aliyuncs.com/";
async function read(url, ms, max) {
  const r = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(ms),
    headers: { "User-Agent": "senken/tinygrail (https://github.com/senken/tinygrail)" },
  });
  if (!r.ok) throw Error("HTTP " + r.status);
  const parts = [];
  let n = 0;
  for await (const chunk of r.body) {
    n += chunk.length;
    if (n > max) throw Error("Too large");
    parts.push(chunk);
  }
  return Buffer.concat(parts);
}
async function json(url, ms = 6500) {
  try {
    return JSON.parse(await read(url, ms, 2e6));
  } catch {
    return null;
  }
}
function localPath(url) {
  return String(url || "")
    .replace(
      /^(?:https?:)?\/\/(?:tinygrail\.oss-cn-hangzhou\.aliyuncs\.com|tinygrail\.mange\.cn)\//,
      ""
    )
    .replace(/^\//, "")
    .split(/[?!]/)[0];
}
const imagePattern = /^(?:avatar|cover)\/[\w-]{8,128}\.(?:png|jpg|jpeg|webp)$/i;
const bgmPattern = /^pic\/crt\/[lmg]\/\w+\/\w+\/[\w-]+\.(?:jpg|png|jpeg|webp)$/i;
async function lookup(id) {
  const base = "https://tinygrail.com/api/chara/";
  const [info, temples, bgm] = await Promise.all([
    json(base + id),
    json(base + "temple/" + id),
    json("https://api.bgm.tv/v0/characters/" + id, 3200),
  ]);
  const char = info?.State === 0 ? info.Value : null;
  const sources = [];
  function add(path, label) {
    if (!sources.some((s) => s.path === path)) sources.push({ path, label });
  }
  const icon = localPath(char?.Icon);
  if (imagePattern.test(icon)) add(icon, "小圣杯");
  const pic = String(bgm?.images?.large || char?.Icon || "")
    .replace(/^(?:https?:)?\/\/lain\.bgm\.tv\//, "")
    .split("?")[0];
  if (bgmPattern.test(pic)) add(pic.replace(/\/crt\/[mg]\//, "/crt/l/"), "Bangumi");
  else if (!bgm || bgm.images?.small) add("bgm/character/" + id + "/small.jpg", "Bangumi");
  if (Array.isArray(temples?.Value))
    for (const temple of temples.Value) {
      const cover = localPath(temple.Cover);
      if (imagePattern.test(cover))
        add(cover, "圣殿 " + (1 + sources.filter((s) => s.label.startsWith("圣殿")).length));
      if (sources.length >= 5) break;
    }
  return { name: char?.Name || bgm?.name || "#" + id, sources };
}
async function picture(path) {
  let urls;
  if (imagePattern.test(path)) urls = [cdn + path + "!w480", oss + path];
  else if (bgmPattern.test(path)) urls = [cdn + "bgm/" + path, "https://lain.bgm.tv/" + path];
  else if (/^bgm\/character\/[1-9]\d{0,8}\/small\.jpg$/.test(path)) urls = [cdn + path];
  else throw Error("Invalid path");
  for (const url of urls) {
    try {
      const data = await read(url, 5500, 6000000);
      const type =
        data[0] === 255 && data[1] === 216
          ? "jpeg"
          : data.readUInt32BE(0) === 0x89504e47
            ? "png"
            : data.toString("ascii", 8, 12) === "WEBP"
              ? "webp"
              : null;
      if (type) return { data, type };
    } catch {}
  }
  throw Error("No picture");
}
export async function reference(path, req, res) {
  if (
    req.method !== "GET" ||
    (req.headers["sec-fetch-site"] &&
      !["same-origin", "none"].includes(req.headers["sec-fetch-site"]))
  )
    return res.writeHead(403).end();
  try {
    const id = path.match(/^ref\/([1-9]\d{0,8})$/)?.[1];
    if (id) {
      const meta = await lookup(id);
      res
        .writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "private,max-age=120",
        })
        .end(JSON.stringify(meta));
    } else {
      const { data, type } = await picture(path.slice(4));
      res
        .writeHead(200, {
          "Content-Type": "image/" + type,
          "Cache-Control": "private,max-age=600",
          "X-Content-Type-Options": "nosniff",
        })
        .end(data);
    }
  } catch {
    res.writeHead(404).end();
  }
}
