import { displayRate } from "./frame-rate.mjs";
// The optional companion lets an older lab keep running until its next restart.
let base = "/bili/";
async function request(path, signal, body) {
  const options = { signal, cache: "no-store" };
  if (body)
    Object.assign(options, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const initialBase = base;
  let response = await fetch(initialBase + path, options);
  if (response.status === 404 && initialBase === "/bili/" && location.port === "4178") {
    base = "http://" + location.hostname + ":4192/bili/";
    response = await fetch(base + path, options);
  }
  if (response.status === 404 && path.endsWith("/arms") && location.port === "4178") {
    response = await fetch("http://" + location.hostname + ":4193/bili/" + path, options);
  }
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw Error(result?.error || "视频缓存服务不可用，请检查实验室服务");
  }
  return response;
}
export async function downloadVideo(url, quality, signal, progress) {
  const response = await request("import", signal, { url, quality });
  return readUpdates(response, progress);
}
export async function runArmReview(key, signal, progress) {
  return readUpdates(await request(key + "/arms", signal, {}), progress);
}
async function readUpdates(response, progress) {
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    const rows = (buffer + value).split("\n");
    buffer = rows.pop();
    for (const row of rows) {
      const event = JSON.parse(row);
      if (event.error) throw Error(event.error);
      if (event.item) return event.item;
      progress(event);
    }
  }
  throw Error("视频下载中断");
}
export async function cachedVideo(key, signal) {
  return (await request(key + "/video", signal)).blob();
}
export async function capture(key, signal, body) {
  return (await request(key + "/track", signal, body)).json();
}
export function qualityName(q) {
  return (
    document.querySelector('#biliQuality option[value="' + Number(q) + '"]')?.textContent ?? "原画"
  );
}
export async function setupLogin($, fail) {
  if (!["localhost", "127.0.0.1"].includes(location.hostname)) return;
  const button = $("biliLogin"),
    dialog = $("biliDialog"),
    code = $("biliCode"),
    status = $("biliState");
  const action = async (action) => (await request("login", undefined, { action })).json();
  let connected = false,
    timer,
    generation = 0;
  function update(state) {
    connected = !!state.connected;
    button.hidden = false;
    button.textContent = connected ? "断开 B 站授权" : "B 站扫码登录";
  }
  $("biliClose").onclick = () => dialog.close();
  dialog.onclose = () => {
    generation++;
    clearTimeout(timer);
    code.removeAttribute("src");
    code.hidden = true;
  };
  button.onclick = async () => {
    if (connected) {
      try {
        update(await action("forget"));
      } catch (e) {
        fail(e);
      }
      return;
    }
    dialog.showModal();
    const current = ++generation;
    status.textContent = "正在获取二维码…";
    const poll = async (start) => {
      try {
        const result = await action(start ? "start" : "poll");
        if (current !== generation) return;
        if (result.connected) {
          update(result);
          dialog.close();
          return;
        }
        if (result.image) {
          code.src = result.image;
          code.hidden = false;
        }
        status.textContent = result.confirm ? "已扫码，等待手机确认" : "等待扫码";
        timer = setTimeout(() => poll(false), 2200);
      } catch (e) {
        if (current === generation) {
          code.hidden = true;
          status.textContent = e.message;
        }
      }
    };
    await poll(true);
  };
  try {
    update(await action("status"));
  } catch {
    button.hidden = false;
  }
}
export async function videoList(select, active) {
  const items = await (await request("list")).json();
  select.length = 0;
  select.add(new Option("已缓存 / 已识别 · " + items.length + " 部", ""));
  for (const item of items) {
    const t = item.track;
    const label = t
      ? "已识别 " +
        Math.ceil(t.duration) +
        "s · " +
        displayRate(t.fps) +
        "fps · " +
        { full: "全画面", right: "右半", split: "右侧" }[t.crop]
      : "已缓存";
    const option = new Option(
      qualityName(item.quality) +
        (item.sourceFps ? " " + displayRate(item.sourceFps) + "fps" : "") +
        " · " +
        label +
        " ｜ " +
        item.title,
      item.key
    );
    option.title = item.title + " · " + item.key;
    option.item = item;
    select.add(option);
  }
  select.value = active ?? "";
}
