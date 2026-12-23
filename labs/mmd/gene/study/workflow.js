import { downloadModel } from "./model-store.js";

export const $ = (id) => document.getElementById(id);
const path = (slug) => (slug === "contour" ? "" : "gene/study/") + slug + ".html";
const steps = [
  ["design", "设计图输入与生成"],
  ["body", "素体选择微调"],
  ["contour", "头模五官拟合"],
  ["hair", "发型拟合"],
  ["outfit", "服装拟合与更换"],
  ["action", "动作表情预设测试"],
];
export const defaults = {
  sheet: "sheet.jpg",
  head: "whale-six.png",
  hair: "gene/study/whale-hair-six.png",
};
export function readControls(root) {
  return Object.fromEntries(
    Array.from(root.querySelectorAll("input:not([type=file]), select"), (el) => [
      el.id || el.value,
      el.type === "checkbox" ? el.checked : el.value,
    ])
  );
}
export function setControls(root, values = {}) {
  for (const el of root.querySelectorAll("input:not([type=file]),select")) {
    const key = el.id || el.value;
    if (!Object.hasOwn(values, key)) continue;
    if (el.type === "checkbox") el.checked = values[key];
    else if (el.tagName !== "SELECT" || Array.from(el.options).some((o) => o.value === values[key]))
      el.value = values[key];
  }
}
// Revision IDs also need to work on an HTTP LAN origin where
// crypto.randomUUID is unavailable.
function revisionId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0")
  ).join("");
}
function openStore() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("astra-workshop", 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("versions");
      req.result.createObjectStore("stages");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export async function savedPortrait() {
  const db = await openStore();
  try {
    const { records } = await transaction(db, 1);
    const design = records[1];
    if (!design) return;
    return { blob: design.images.portrait ?? design.images.sheet, name: design.params.name };
  } finally {
    db.close();
  }
}
// Metadata and binary models always have the same revision. Compare inside
// the write transaction so a second tab cannot silently undo an edit.
function transaction(db, step, update) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["versions", "stages"], update ? "readwrite" : "readonly");
    const versions = tx.objectStore("versions"),
      stages = tx.objectStore("stages");
    const records = {},
      meta = {};
    let conflict;
    tx.oncomplete = () => resolve({ records, meta });
    tx.onabort = () => reject(conflict || tx.error || Error("读写中断"));
    for (let i = 1; i <= steps.length; i++) {
      const info = versions.get(i);
      info.onsuccess = () => {
        meta[i] = info.result;
        if (update && !conflict && i <= step && info.result?.id !== update.previous[i]?.id) {
          conflict = Error("另一个页面已保存新版本，请重新载入后再编辑。");
          tx.abort();
        }
      };
      if (!update && i <= step) {
        const data = stages.get(i);
        data.onsuccess = () => (records[i] = data.result);
      }
    }
    if (update) {
      versions.put(update.version, step);
      stages.put(update.record, step);
    }
  });
}
export function download(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.download = name;
  a.href = url;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export async function workshop(step, start) {
  const [slug, title] = steps[step - 1];
  document.title = title + " · 小圣杯角色实验室";
  const bar = document.createElement("div");
  bar.className = "workflow";
  bar.innerHTML = `<div class="rail"><a href="gene/study/design.html">ASTRA　/　角色实验室</a>
  <span id="projectName"></span><a href="index.html">Gene 动作库 ↗</a></div>
  <div class="steps">${steps.map(([url, name], i) => `<a href="${path(url)}" ${i + 1 === step ? 'aria-current="step"' : ""}><em>0${i + 1}</em>${name}<i></i></a>`).join("")}</div>
  <div class="tools"><h1>${title}</h1><button id="restoreStep" disabled>重新载入</button>
  <button id="paramsStep" disabled>参数 JSON</button><button id="modelStep" disabled>模型 GLB</button>
  <button id="saveStep" disabled>保存本步</button>
  ${step < 6 ? '<button class="primary" id="applyStep" disabled>保存并应用到下一步 →</button>' : ""}</div>
  <div class="rail state"><span id="saveState" role="status">正在载入本机工作区…</span><span id="inputs"></span></div>`;
  document.querySelector("main").prepend(bar);
  const message = (s, bad = false) => {
    $("saveState").textContent = s;
    $("saveState").classList.toggle("warning", bad);
  };
  try {
    const db = await openStore();
    const { records, meta } = await transaction(db, step);
    const dependencies = (i) => steps.slice(0, i - 1).map((_, j) => meta[j + 1]?.id ?? null);
    const stale = (i) => !!meta[i] && dependencies(i).some((id, j) => id !== meta[i].inputs[j]);
    const urls = { ...defaults };
    for (const [key, blob] of Object.entries(records[1]?.images ?? {}))
      urls[key] = URL.createObjectURL(blob);
    const links = bar.querySelectorAll(".steps a");
    const current = () => records[step];
    function render() {
      $("projectName").textContent = records[1]?.params.name || "鲸蓝";
      links.forEach((a, i) => {
        a.dataset.state = stale(i + 1) ? "stale" : meta[i + 1] ? "saved" : "";
        a.title = stale(i + 1) ? "上游已改动" : meta[i + 1] ? "本机已保存" : "尚未保存";
      });
      $("inputs").textContent = steps
        .slice(0, step - 1)
        .map(
          (_, j) => "0" + (j + 1) + (stale(j + 1) ? " 待更新" : meta[j + 1] ? " 已保存" : " 默认")
        )
        .join("　");
      const date = meta[step]?.time;
      const needsReview = steps.slice(0, step - 1).findIndex((_, i) => stale(i + 1));
      if (!stale(step) && needsReview >= 0) {
        message("第 " + (needsReview + 1) + " 步的输入有变化，当前使用上次保存的部件。", true);
        return;
      }
      message(
        stale(step)
          ? "上游已更改，请检查最新组合并重新保存。"
          : date
            ? "本机已保存 · " + new Date(date).toLocaleString()
            : "使用默认参数 · 尚未保存",
        stale(step)
      );
    }
    render();
    $("restoreStep").disabled = false;
    $("restoreStep").onclick = () => location.reload();
    let loaded = false,
      busy = false,
      changes = 0;
    const dirty = () => {
      if (!loaded) return;
      changes++;
      if (!busy) message("有未保存的修改 · 保存本步后可在其他页面使用", true);
    };
    function buttons() {
      for (const id of ["saveStep", "applyStep"]) if ($(id)) $(id).disabled = busy || !loaded;
      for (const id of ["modelStep", "paramsStep"]) {
        $(id).disabled = busy || !current();
        $(id).title = "下载本步上次保存的版本";
      }
    }
    $("paramsStep").onclick = () =>
      download(
        slug + ".json",
        new Blob(
          [JSON.stringify({ step, version: meta[step], params: current().params }, null, 2)],
          { type: "application/json" }
        )
      );
    $("modelStep").onclick = async () => {
      try {
        await downloadModel(current().model, slug, download);
      } catch (e) {
        message("导出失败 · " + e.message, true);
      }
    };
    buttons();
    window.addEventListener("pageshow", (e) => {
      if (e.persisted && changes === 0) location.reload();
    });
    const snapshot = await start({ records, urls, stale, dirty, saved: current(), message });
    loaded = true;
    document.querySelector("main").addEventListener("input", dirty);
    buttons();
    async function save(next) {
      if (busy) return;
      busy = true;
      buttons();
      const revision = changes;
      message("正在保存参数和网格…");
      try {
        const record = await snapshot();
        if (!record.model?.meshes.length) throw Error("没有可保存的网格");
        const version = { id: revisionId(), time: Date.now(), inputs: dependencies(step) };
        await transaction(db, step, { previous: meta, record, version });
        meta[step] = version;
        records[step] = record;
        render();
        if (changes !== revision) message("已保存刚才的版本，后续改动仍需保存。", true);
        else if (next) location.assign(new URL(path(steps[step][0]), document.baseURI));
      } catch (e) {
        message("保存失败 · " + e.message, true);
      } finally {
        busy = false;
        buttons();
      }
    }
    $("saveStep").onclick = () => save(false);
    if ($("applyStep")) $("applyStep").onclick = () => save(true);
  } catch (e) {
    message("载入失败 · " + e.message, true);
    console.error(e);
  }
}
