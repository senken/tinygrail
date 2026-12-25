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
  let response = await fetch(base + path, options);
  if (response.status === 404 && base === "/bili/" && location.port === "4178") {
    base = "http://" + location.hostname + ":4192/bili/";
    response = await fetch(base + path, options);
  }
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw Error(result?.error || "视频缓存服务不可用，请检查实验室服务");
  }
  return response;
}
export async function downloadVideo(url, signal, progress) {
  const response = await request("import", signal, { url });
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
        t.fps +
        "fps · " +
        { full: "全画面", right: "右半", split: "右侧" }[t.crop]
      : "已缓存";
    const option = new Option(label + " ｜ " + item.title, item.key);
    option.title = item.title + " · " + item.key;
    option.item = item;
    select.add(option);
  }
  select.value = active ?? "";
}
