import * as T from "three";
import { workshop, $, defaults, download, readControls, setControls } from "./workflow.js";
import { loadImage, imageBlob, packModel } from "./model-store.js";

const slots = {
  sheet: ["全身三视图", 3, 1536, 1152],
  head: ["光头六视图", 6, 1536, 1024],
  hair: ["带发六视图", 6, 1536, 1024],
  portrait: ["单张参考", 1],
};
function board(pictures, key) {
  const [, count, w, h] = slots[key];
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext("2d");
  c.fillStyle = "white";
  c.fillRect(0, 0, w, h);
  c.imageSmoothingQuality = "high";
  const rows = pictures.length === 1 ? 1 : count / 3,
    cols = pictures.length === 1 ? 1 : 3;
  pictures.forEach((img, i) => {
    const width = w / cols,
      height = h / rows;
    const zoom = Math.min(width / img.width, height / img.height);
    const x = (i % cols) * width + (width - img.width * zoom) / 2;
    const y = Math.floor(i / cols) * height + (height - img.height * zoom) / 2;
    c.drawImage(img, x, y, img.width * zoom, img.height * zoom);
  });
  return canvas;
}
// A labelled, textured three-plane guide can also be loaded into a DCC.
// Its scale and floor match the body fitter's 1094-row garment space.
function guide(img) {
  const root = new T.Group();
  const map = new T.Texture(img);
  map.colorSpace = T.SRGBColorSpace;
  map.needsUpdate = true;
  for (const [i, x] of [300, 783, 1234].entries()) {
    const g = new T.PlaneGeometry(490 * 2.28, 1152 * 2.28);
    const uv = g.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setX(k, (x + (uv.getX(k) - 0.5) * 490) / 1536);
    const m = new T.Mesh(g, new T.MeshBasicMaterial({ map, side: T.DoubleSide }));
    m.name = ["Front", "Profile", "Back"][i];
    m.position.set(i === 1 ? 720 : 0, 226 - (576 - 87) * 2.28, i === 0 ? -650 : i === 2 ? 650 : 0);
    m.rotation.y = [0, Math.PI / 2, Math.PI][i];
    root.add(m);
  }
  return root;
}
workshop(1, async ({ saved, urls, dirty }) => {
  const block = document.createElement("section");
  block.className = "workspace";
  block.innerHTML = `<div class="stage">
  <div class="row slots">${Object.entries(slots)
    .map(([id, [label]]) => '<button data-slot="' + id + '">' + label + "</button>")
    .join("")}</div>
  <img class="sheet" id="reference" alt="当前设计图"/>
  <div class="row"><span id="size"></span><button id="saveImage">下载当前图</button></div>
  </div>
  <aside>
    <h2>角色与参考</h2>
    <label class="row">角色名 <input id="name" type="text" maxlength="48" value="鲸蓝"/></label>
    <form class="row"><input id="cid" type="text" inputmode="numeric" aria-label="人物 ID" placeholder="小圣杯 / BGM 人物 ID" pattern="[1-9][0-9]{0,8}" required/><button id="find">查找图片</button></form>
    <div class="thumbs" id="thumbs"></div>
    <p id="warn" role="status"></p>
    <hr/>
    <h2 id="slotName"></h2>
    <input id="files" aria-label="选择设计图" type="file" accept="image/png,image/jpeg,image/webp" multiple/>
    <p id="order"></p>
    <div class="row"><button id="generate">生成图板</button><button id="sample">恢复样例</button></div>
    <p>可以导入整张图板，也可以按文件名排序拼合各视角。图板保留原始比例并居中补白。请按鲸蓝样例的位置和比例排版，头模和发片仍使用这套标注。</p>
    <p>单张立绘作为素体对照，不会自动推算缺失的视角。保存后可送到<a href="mesh.html?source=design">单图 AI 建模 ↗</a>。</p>
    <hr/>
    <details><summary>生成多视图的提示词</summary><textarea id="prompt" rows="5" readonly></textarea></details>
    <p>本步保存图板和带贴图的三视图参考架。下一步可对照图板调整素体。</p>
  </aside>`;
  document.querySelector("main").append(block);
  setControls(block, saved?.params);
  const images = { ...saved?.images };
  let slot = saved?.params.slot || "sheet",
    pending = false;
  function select(key) {
    slot = key;
    const [label, n, w, h] = slots[key];
    for (const b of block.querySelectorAll("[data-slot]"))
      b.classList.toggle("active", b.dataset.slot === key);
    $("files").value = "";
    $("files").multiple = n !== 1;
    $("slotName").textContent = label;
    $("reference").src = urls[key] || urls.sheet;
    $("size").textContent =
      key === "portrait" && !urls.portrait
        ? "暂无单图，当前显示三视图"
        : label + (w ? " · " + w + " × " + h : "");
    $("order").textContent =
      n === 1
        ? "导入单张立绘，或在上方选择人物图片。"
        : n === 3
          ? "1 张图板或 3 张单图，按正面、侧面、背面排列。"
          : "1 张图板或 6 张单图，依次为正面、左前、左侧、右前、右侧、背面。";
    $("sample").hidden = n === 1;
    $("generate").textContent = n === 1 ? "应用单图" : "生成图板";
    $("prompt").value =
      "请以所附角色原图为准，严格保留画风、五官、脸型、配色与比例。生成纯白背景" +
      (n === 3
        ? "全身三视图，正面、左侧、背面，1536 × 1152，头顶与足底对齐。"
        : "头部六视图，" +
          (key === "head" ? "移除全部头发，保留眉眼和双耳。" : "保留发型和刘海。") +
          "1536 × 1024，两行三列，正面、左前 45°、左侧 90°、右前 45°、右侧 90°、背面。") +
      "使用正交相机，保持相同缩放与朝向标准，不加文字和分隔线。";
  }
  function replace(key, blob) {
    if (urls[key]?.startsWith("blob:")) URL.revokeObjectURL(urls[key]);
    if (blob) {
      images[key] = blob;
      urls[key] = URL.createObjectURL(blob);
    } else {
      delete images[key];
      urls[key] = defaults[key];
    }
    select(key);
    dirty();
  }
  function run(job) {
    return async (event) => {
      event?.preventDefault();
      if (pending) return;
      pending = true;
      $("warn").textContent = "正在处理…";
      try {
        await job();
        $("warn").textContent = "";
      } catch (e) {
        $("warn").textContent = e.message;
      } finally {
        pending = false;
      }
    };
  }
  for (const b of block.querySelectorAll("[data-slot]")) b.onclick = () => select(b.dataset.slot);
  $("sample").onclick = () => replace(slot);
  $("saveImage").onclick = run(async () => {
    const key = slot;
    download(key + ".png", await imageBlob(await loadImage(urls[key] || urls.sheet)));
  });
  $("generate").onclick = run(async () => {
    const key = slot,
      n = slots[key][1];
    const files = Array.from($("files").files).sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true })
    );
    if (!files.length || ![1, n].includes(files.length)) throw Error("请按说明选择对应数量的图片");
    const list = await Promise.all(
      files.map(async (f) => {
        const url = URL.createObjectURL(f);
        try {
          return await loadImage(url);
        } finally {
          URL.revokeObjectURL(url);
        }
      })
    );
    replace(key, await imageBlob(n === 1 ? list[0] : board(list, key)));
  });
  block.querySelector("form").onsubmit = run(async () => {
    const id = $("cid").value.trim();
    $("thumbs").replaceChildren();
    const { name, sources } = await (await fetch("ref/" + id)).json();
    const pics = await Promise.all(
      sources.map((item) => loadImage("ref/" + item.path).catch(() => null))
    );
    pics.forEach((img, i) => {
      if (!img) return;
      const b = document.createElement("button");
      b.title = img.alt = sources[i].label;
      b.append(img);
      b.onclick = run(async () => {
        const blob = await imageBlob(img);
        $("name").value = name;
        replace("portrait", blob);
      });
      $("thumbs").append(b);
    });
    if (!$("thumbs").children.length) throw Error("没有可用的公开图片，请尝试本地上传。");
  });
  select(slot);
  return async () => {
    if (pending || $("files").files.length) throw Error("请先生成图板或应用单图");
    const params = {
      ...readControls(block),
      slot,
      name: $("name").value.trim() || "未命名角色",
      custom: Object.keys(images),
    };
    const sheet = await loadImage(urls.sheet);
    return { params, images: { ...images }, model: await packModel(guide(sheet)) };
  };
});
