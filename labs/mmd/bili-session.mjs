import { pathToFileURL } from "node:url";
import { join } from "node:path";

// All paired clients share the host's in-memory session. Never send
// account identifiers or cookies to the page or CDN.
let timer,
  pending,
  session,
  expires = 0;
export function memberHeaders() {
  if (Date.now() >= expires) session = null;
  return session ? { Cookie: session } : {};
}
export async function login(action, dir, headers) {
  if (action === "forget") {
    clearTimeout(timer);
    pending = session = null;
    return { connected: false };
  }
  if (action === "status") return { connected: !!memberHeaders().Cookie };
  const signal = AbortSignal.timeout(15000);
  const passport = "https://passport.bilibili.com/x/passport-login/web/qrcode/";
  async function get(path) {
    const response = await fetch(passport + path, { headers, signal, redirect: "error" });
    const result = await response.json();
    if (result.code !== 0 || !result.data) throw Error("B 站暂时无法登录");
    return { response, data: result.data };
  }
  if (action === "start") {
    if (memberHeaders().Cookie) return { connected: true };
    if (pending && pending.end > Date.now()) return { image: pending.image };
    const previous = pending;
    const { qrcode } = await import(pathToFileURL(join(dir, "tools", "qrcode.mjs")).href).catch(
      () => {
        throw Error("请先运行 node setup-bili.mjs");
      }
    );
    const { data } = await get("generate");
    const url = new URL(data.url);
    if (url.protocol !== "https:" || !url.hostname.endsWith(".bilibili.com") || !data.qrcode_key)
      throw Error("登录地址异常");
    const qr = qrcode(0, "M");
    qr.addData(url.href);
    qr.make();
    if (memberHeaders().Cookie) return { connected: true };
    if (previous !== pending) throw Error("其他设备正在扫码，请稍后重试");
    pending = { id: data.qrcode_key, end: Date.now() + 180000, image: qr.createDataURL(5) };
    return { image: pending.image };
  }
  if (action === "poll" && memberHeaders().Cookie) return { connected: true };
  if (action !== "poll" || !pending || Date.now() > pending.end)
    throw Error("二维码已过期，请重新扫码");
  const attempt = pending;
  const { data, response } = await get("poll?qrcode_key=" + encodeURIComponent(attempt.id));
  if (memberHeaders().Cookie) return { connected: true };
  if (attempt !== pending) throw Error("登录已取消");
  if (data.code === 86101 || data.code === 86090) return { confirm: data.code === 86090 };
  pending = null;
  if (data.code !== 0) throw Error("二维码已失效");
  const cookie = response.headers
    .getSetCookie()
    .find((s) => s.startsWith("SESSDATA="))
    ?.split(";")[0];
  if (!cookie || cookie === "SESSDATA=") throw Error("登录未生效，请重试");
  session = cookie;
  clearTimeout(timer);
  expires = Date.now() + 8 * 3600000;
  timer = setTimeout(() => {
    session = null;
  }, 8 * 3600000).unref();
  return { connected: true };
}
