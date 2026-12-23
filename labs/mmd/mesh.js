import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
const $ = (s) => document.querySelector(s);
const msg = (text) => ($("#status").textContent = text);
const loader = new GLTFLoader();
const material = new T.MeshStandardMaterial({
  color: 0xe0e4ed,
  roughness: 0.8,
  side: T.DoubleSide,
});
const views = [...document.querySelectorAll("article")].map((el) => {
  const canvas = el.querySelector("canvas");
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(32, 1, 0.01, 80);
  const key = new T.DirectionalLight(0xfff4e7, 2.1),
    rim = new T.DirectionalLight(0xceddff, 2.1);
  key.position.set(-4, 6, 4);
  rim.position.set(3, 3, -4);
  scene.add(key, rim, new T.HemisphereLight(0xffffff, 0xa0b0cc, 1.1));
  return { el, canvas, renderer, scene, camera };
});
const controls = views.map((v) => new OrbitControls(v.camera, v.canvas));
let syncing = false;
function draw() {
  for (const v of views) v.renderer.render(v.scene, v.camera);
}
function sync(i) {
  if (syncing) return;
  syncing = true;
  const a = controls[i],
    b = controls[1 - i];
  b.target.copy(a.target);
  b.object.position.copy(a.object.position);
  b.update();
  draw();
  syncing = false;
}
controls.forEach((control, i) => {
  control.enablePan = false;
  control.minDistance = 0.45;
  control.maxDistance = 18;
  control.addEventListener("change", () => sync(i));
});
function reset() {
  const cam = views[0].camera;
  cam.position.set(0, 0, Math.max(4.7, 2.65 / cam.aspect));
  controls[0].target.set(0, 0, 0);
  controls[0].update();
  sync(0);
}
new ResizeObserver(() => {
  for (const { renderer, canvas, camera } of views) {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  reset();
}).observe($("#views"));
$("#home").onclick = reset;
$("#wire").onclick = () => {
  $("#wire").classList.toggle("active");
  material.wireframe = !material.wireframe;
  draw();
};
let generation = 0;
async function display(job) {
  const token = ++generation;
  const dir = "./jobs/" + job.id + "/";
  const urls = ["original", "reduced"].map((k) => dir + k + ".glb");
  const buffers = await Promise.all(
    urls.map(async (url) => {
      const r = await fetch(url);
      if (!r.ok) throw Error("模型读取失败");
      return r.arrayBuffer();
    })
  );
  const meshes = await Promise.all(
    buffers.map((data) => loader.parseAsync(data, "").then((g) => g.scene))
  );
  if (token !== generation) return;
  const box = new T.Box3().setFromObject(meshes[0]);
  const scale = 2 / Math.max(...box.getSize(new T.Vector3()).toArray());
  const offset = box.getCenter(new T.Vector3()).multiplyScalar(-scale);
  meshes.forEach((obj, i) => {
    const v = views[i];
    if (v.obj) {
      v.scene.remove(v.obj);
      v.obj.traverse((m) => m.geometry?.dispose());
    }
    obj.traverse((m) => {
      if (m.isMesh) {
        m.material.map?.dispose();
        m.material.dispose();
        m.geometry.computeVertexNormals();
        m.material = material;
      }
    });
    obj.scale.setScalar(scale);
    obj.position.copy(offset);
    v.obj = obj;
    v.scene.add(obj);
    v.el.querySelector("b").textContent =
      (i ? "减面 · " : "原始 · ") + (i ? job.reduced : job.original).toLocaleString() + " 面";
    const link = v.el.querySelector("a");
    link.href = urls[i];
    link.textContent = (buffers[i].byteLength / 1e6).toFixed(2) + " MB ↓";
    link.title = "下载 GLB";
  });
  $("#metrics").textContent =
    "减少 " +
    ((1 - job.reduced / job.original) * 100).toFixed(1) +
    "% 三角面　 ·　 " +
    job.seconds +
    " 秒　 ·　 PyTorch 峰值 " +
    job.peak +
    " MiB　 ·　拖动同步旋转，滚轮缩放";
  $("#inputLink").href = dir + "input.png";
  $("#inputLink").textContent = "查看输入图 ↗";
  $("#cut").href = dir + "cut.png";
  $("#cut").textContent = "查看抠图 ↗";
  $("#reuse").hidden = false;
  $("#reuse").onclick = () => source(dir + "input.png", "历史输入");
  reset();
}
const history = $("#history"),
  engine = $("#engine");
let state,
  busy = false,
  selection = 0;
function refresh() {
  const has = state?.available[engine.value];
  $("#go").disabled = busy || !has || $("#source").hidden;
  $("#hint").textContent = !has
    ? engine.value === "sf"
      ? "尚缺已授权的 Stable Fast 3D 权重，详见本地 README。"
      : "缺少本机推理环境或混元权重。"
    : "仅在本机运行。选图后点击生成，过程可能需要数分钟。";
  for (const el of document.querySelectorAll(
    "aside input,aside button:not(#go),aside select,#reuse"
  ))
    el.disabled = busy;
}
engine.onchange = refresh;
async function json(url, opt) {
  const r = await fetch(url, opt);
  const data = await r.json();
  if (data.error) throw Error(data.error);
  return data;
}
async function load(id) {
  state = await json("./jobs/status");
  history.replaceChildren();
  for (const j of state.history) {
    const name =
      (j.engine === "hy" ? "混元" : "SF3D") +
      " · " +
      (j.id === "demo" ? "Gene 示例" : new Date(j.time).toLocaleString()) +
      " · " +
      j.reduced.toLocaleString() +
      " 面";
    history.add(new Option(name, j.id));
  }
  history.onchange = () =>
    display(state.history.find((j) => j.id === history.value)).catch((e) => msg(e.message));
  if (state.history.length) {
    history.value =
      id || (state.history.some((j) => j.id === "demo") ? "demo" : state.history[0].id);
    await history.onchange();
  } else history.add(new Option("暂无生成记录"));
  $("#sample").hidden = !state.history.some((j) => j.id === "demo");
  refresh();
}
async function source(url, label, button) {
  const token = ++selection;
  const img = $("#source");
  img.hidden = true;
  refresh();
  img.src = url;
  try {
    await img.decode();
  } catch {
    if (token === selection) msg("图片无法加载，请换一张。");
    return;
  }
  if (token !== selection) return;
  img.hidden = false;
  $("#who").textContent = label;
  for (const b of $("#thumbs").children) b.classList.toggle("active", button === b);
  msg("选图后需点击开始建模，已有结果会保留。");
  refresh();
}
$("#sample").onclick = () => source("./jobs/demo/input.png", "Gene 示例");
$("form").onsubmit = async (e) => {
  e.preventDefault();
  if (busy) return;
  const id = $("#cid").value.trim();
  if (!/^[1-9]\d{0,8}$/.test(id)) return msg("请输入有效的数字 ID。");
  busy = true;
  selection++;
  $("#source").hidden = true;
  $("#thumbs").replaceChildren();
  $("#who").textContent = "";
  refresh();
  msg("正在查找公开图片…");
  try {
    const { name, sources } = await json("./ref/" + id);
    const pics = await Promise.all(
      sources.map(async (item) => {
        const img = new Image();
        img.src = "./ref/" + item.path;
        img.alt = item.label;
        try {
          await img.decode();
          return img;
        } catch {
          return null;
        }
      })
    );
    for (const img of pics.filter(Boolean)) {
      const b = document.createElement("button");
      b.title = img.alt;
      b.append(img);
      b.onclick = () => source(img.src, name + " · " + img.alt, b);
      $("#thumbs").append(b);
    }
    $("#who").textContent = name;
    msg($("#thumbs").childElementCount ? "点击一张参考图后再开始建模。" : "没有可用图片。");
  } catch (e) {
    msg(e.message);
  } finally {
    busy = false;
    refresh();
  }
};
$("#file").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const url = URL.createObjectURL(file);
  await source(url, file.name);
  URL.revokeObjectURL(url);
  e.target.value = "";
};
async function wait(id) {
  busy = true;
  refresh();
  try {
    while (true) {
      const r = await json("./jobs/" + id + "/result");
      if (!r.stage) break;
      msg(r.stage + "…");
      await new Promise((resolve) => setTimeout(resolve, 1600));
    }
    await load(id);
    msg("已生成，右侧显示本次结果。");
  } finally {
    busy = false;
    refresh();
  }
}
$("#go").onclick = async () => {
  busy = true;
  refresh();
  msg("正在准备输入…");
  try {
    const img = $("#source"),
      canvas = document.createElement("canvas");
    const scale = Math.min(1, 1536 / Math.max(img.naturalWidth, img.naturalHeight));
    canvas.width = img.naturalWidth * scale;
    canvas.height = img.naturalHeight * scale;
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    const body = await new Promise((resolve) => canvas.toBlob(resolve));
    const { id } = await json("./jobs/" + engine.value + "/" + $("#target").value, {
      method: "POST",
      body,
    });
    await wait(id);
  } catch (e) {
    busy = false;
    refresh();
    msg(e.message);
  }
};
load()
  .then(async () => {
    if (state.running) return wait(state.running.id);
    if (new URLSearchParams(location.search).get("source") === "design") {
      const { savedPortrait } = await import("./gene/study/workflow.js");
      const design = await savedPortrait();
      if (!design) return msg("请先在设计图页面保存参考图。");
      const url = design.blob ? URL.createObjectURL(design.blob) : "sheet.jpg";
      await source(url, design.name + " · 设计图");
      if (design.blob) URL.revokeObjectURL(url);
      return;
    }
    if (!state.history.length) return;
    if (history.value === "demo") $("#sample").click();
    else $("#reuse").click();
  })
  .catch((e) => msg(e.message));
