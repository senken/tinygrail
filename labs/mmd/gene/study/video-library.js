import { displayRate } from "./frame-rate.mjs";
// The optional companion lets an older lab keep running until its next restart.
let base = "/bili/";
const local = ["127.0.0.1", "localhost"].includes(location.hostname);
const storageKey = "biliLabAccess";
let access = local ? "" : sessionStorage.getItem(storageKey) || "";
async function request(path, signal, body) {
  const options = { signal, cache: "no-store" };
  if (body)
    Object.assign(options, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  if (body && access && (path === "login" || path === "import" || path.endsWith("/delete")))
    options.headers["X-Lab-Access"] = access;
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
    throw Object.assign(new Error(result?.error || "视频缓存服务不可用，请检查实验室服务"), {
      status: response.status,
    });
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
export function setupDelete($, removed, fail) {
  const dialog = $("cacheDialog"),
    select = $("cacheTarget"),
    submit = $("cacheDelete");
  function describe() {
    const item = select.selectedOptions[0]?.item;
    submit.disabled = !item;
    $("cacheDetails").textContent = item
      ? item.title +
        " · " +
        item.key.split("-")[0] +
        " · P" +
        item.key.split("-")[1] +
        " · " +
        qualityName(item.quality) +
        " · " +
        (item.bytes / 1048576).toFixed(1) +
        " MB"
      : "请选择要删除的缓存";
  }
  select.onchange = describe;
  $("cacheCancel").onclick = () => dialog.close();
  $("manageCache").onclick = async () => {
    try {
      await videoList(select, $("videoLibrary").value);
      describe();
      dialog.showModal();
    } catch (e) {
      fail(e);
    }
  };
  submit.onclick = async () => {
    const item = select.selectedOptions[0]?.item;
    if (!item) return;
    submit.disabled = select.disabled = true;
    try {
      await request(item.key + "/delete", undefined, { updated: item.updated });
      dialog.close();
      await removed(item);
    } catch (e) {
      dialog.close();
      fail(e);
    } finally {
      submit.disabled = select.disabled = false;
    }
  };
}
function pairing($, action, update) {
  const gate = $("accessDialog"),
    button = $("labAccess"),
    input = $("accessInput"),
    submit = $("accessSubmit"),
    note = $("accessState");
  function reflect() {
    button.textContent = local ? "局域网访问码" : access ? "已连接主机" : "连接主机";
    button.setAttribute("aria-pressed", String(!local && !!access));
    $("manageCache").hidden = $("biliLogin").hidden = !local && !access;
  }
  function disconnect() {
    access = "";
    sessionStorage.removeItem(storageKey);
    reflect();
  }
  async function hostCode(action) {
    const result = await (await request("access", undefined, { action })).json();
    if (gate.open) {
      input.value = result.code;
      input.select();
    }
  }
  $("accessClose").onclick = () => gate.close();
  gate.onclose = () => {
    input.value = "";
    note.textContent = "";
  };
  button.onclick = async () => {
    input.type = local ? "text" : "password";
    input.readOnly = local;
    input.disabled = input.hidden = !local && !!access;
    submit.textContent = local ? "更换访问码" : access ? "断开此设备" : "连接主机";
    $("accessHelp").textContent = local
      ? "在可信局域网设备上输入此码，即可扫码登录、共享会员下载及删除缓存。更换访问码或重启服务后需重新配对。"
      : access
        ? "仅断开当前标签页，其他设备仍可使用主机授权。"
        : "在主机的 127.0.0.1:4178 动捕页查看「局域网访问码」。仅在可信局域网使用。";
    gate.showModal();
    if (local)
      try {
        await hostCode("show");
      } catch (e) {
        note.textContent = e.message;
      }
  };
  $("accessForm").onsubmit = async (e) => {
    e.preventDefault();
    submit.disabled = true;
    try {
      if (local) {
        if (confirm("更换访问码将撤销所有设备的配对，确定继续？")) await hostCode("reset");
        return;
      }
      if (access) {
        disconnect();
        gate.close();
        return;
      }
      access = input.value.trim();
      try {
        const state = await action("status");
        sessionStorage.setItem(storageKey, access);
        reflect();
        update(state);
        gate.close();
      } catch (e) {
        disconnect();
        throw e;
      }
    } catch (e) {
      note.textContent = e.message;
    } finally {
      submit.disabled = false;
    }
  };
  reflect();
  return { gate, disconnect };
}
export async function setupLogin($, fail) {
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
    button.hidden = !local && !access;
    button.textContent = connected ? "B 站已共享 · 断开" : "B 站扫码登录";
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
      if (!confirm("确定断开主机的 B 站授权？所有设备将同时失去会员下载权限。")) return;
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
  const { gate, disconnect } = pairing($, action, update);
  async function sync() {
    if ((!local && !access) || dialog.open || gate.open || document.hidden) return;
    try {
      update(await action("status"));
    } catch (e) {
      if (!local && e.status === 403) disconnect();
    }
  }
  document.addEventListener("visibilitychange", sync);
  setInterval(sync, 15000);
  await sync();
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
