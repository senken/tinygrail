import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
const $ = (s) => document.querySelector(s),
  canvas = $("canvas"),
  renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
const scene = new T.Scene(),
  camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 30);
const orbit = new OrbitControls(camera, canvas);
orbit.minZoom = 0.55;
orbit.maxZoom = 9;
let triptych = false;
const hint = $("#hint").textContent;
function render() {
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  if (!triptych) {
    renderer.setViewport(0, 0, w, h);
    renderer.render(scene, camera);
    return;
  }
  const aspect = w / (3 * h),
    half = Math.max(1.19, 0.478 / aspect);
  const side = new T.OrthographicCamera(-half * aspect, half * aspect, half, -half, 0.01, 30);
  renderer.setScissorTest(true);
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI) / 2;
    side.position.set(5 * Math.sin(a), 1.058, 5 * Math.cos(a));
    side.lookAt(0, 1.058, 0);
    const left = Math.round((w * i) / 3),
      width = Math.round((w * (i + 1)) / 3) - left;
    renderer.setViewport(left, 0, width, h);
    renderer.setScissor(left, 0, width, h);
    renderer.render(scene, side);
  }
  renderer.setScissorTest(false);
}
orbit.addEventListener("change", render);
const sun = new T.DirectionalLight(0xfffaff, 1.31);
sun.position.set(-3, 6, 5);
scene.add(sun, new T.HemisphereLight(0xfffaff, 0xe1e2ff, 2.25));
const color = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
// Keep the inspection light in view space, including in the rear viewport.
const clay = new T.ShaderMaterial({
  side: T.DoubleSide,
  vertexShader: `varying vec3 n;
 void main(){
 n=normalMatrix*normal;
 gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
 }`,
  fragmentShader: `varying vec3 n;
 void main(){
 vec3 normal=normalize(gl_FrontFacing?n:-n);
 float key=max(dot(normal,normalize(vec3(-.5,.75,.58))),0.);
 float edge=pow(1.-max(0.,normal.z),3.);
 vec3 base=vec3(.24,.27,.35)+vec3(.68,.67,.63)*key;
 gl_FragColor=vec4(base*(1.-.35*edge),1.);
 #include <colorspace_fragment>
 }`,
});
const wire = new T.MeshBasicMaterial({ color: 0x243d72, wireframe: true });
const ink = new T.ShaderMaterial({
  side: T.BackSide,
  vertexShader:
    "void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position+normal*.00165,1.);}",
  fragmentShader: "void main(){gl_FragColor=vec4(.10,.115,.225,1.);}",
});
function select(id, i) {
  document.querySelectorAll(id + " button").forEach((el, j) => el.classList.toggle("on", i === j));
}
function view(i) {
  triptych = i === 5;
  orbit.enabled = !triptych;
  $("#hint").textContent = triptych ? "正面　/　侧面　/　背面" : hint;
  if (triptych) {
    select("#views", i);
    render();
    return;
  }
  const a = ([0, 90, 180, 33, 0, 0, 12][i] * Math.PI) / 180;
  camera.zoom = i === 6 ? 6 : i === 4 ? 2.95 : 1;
  orbit.target.set(i === 6 ? 0.35 : 0, i === 6 ? 1.075 : i === 4 ? 1.802 : 1.058, 0);
  camera.position.set(orbit.target.x + 5 * Math.sin(a), orbit.target.y, 5 * Math.cos(a));
  camera.updateProjectionMatrix();
  orbit.update();
  select("#views", i);
  render();
}
orbit.addEventListener("start", () => select("#views", -1));
new ResizeObserver(() => {
  const w = canvas.clientWidth,
    h = canvas.clientHeight,
    aspect = w / h;
  const half = Math.max(1.18, 0.54 / aspect);
  Object.assign(camera, { left: -half * aspect, right: half * aspect, top: half, bottom: -half });
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
  render();
}).observe(canvas);
view(3);
document.querySelectorAll("#views button").forEach((b, i) => (b.onclick = () => view(i)));
const groups = {
  长发: ["Waves", "Scalp"],
  刘海: ["Hair"],
  头饰: ["Headpiece"],
  围裙: ["Apron", "Sash"],
  刺绣: ["Embroidery"],
  鲸尾: ["Tail"],
};
const sheet = $("#sheet img");
sheet.onerror = () => ($("#sheet").style.display = "none");
if (sheet.complete && !sheet.naturalWidth) sheet.onerror();
import { fitGene, saveGene } from "./gene-fit.js";
const models = [],
  save = $(".save"),
  buttons = document.querySelectorAll("#variants button");
let active = 0,
  mode = 0,
  fitted = [];
function display() {
  for (const [i, model] of models.entries()) {
    model.root.visible = i === active;
    if (!model.root.visible) continue;
    let count = 0;
    for (const m of model.meshes) {
      m.material = [m.userData.paint, clay, wire][mode];
      m.children.forEach((o) => (o.visible = mode === 0));
      m.visible = ![...document.querySelectorAll("#parts input")].some(
        (b) => !b.checked && groups[b.value].includes(m.name)
      );
      if (m.visible) count += m.geometry.index.count / 3;
    }
    $("#stats").textContent = count.toLocaleString() + " 三角面";
  }
  render();
}
function register(root) {
  const meshes = [];
  root.traverse((m) => {
    if (m.isMesh) meshes.push(m);
  });
  for (const m of meshes) {
    m.userData.paint =
      m.name.startsWith("Gene") || m.material.map || ["Lining", "Sash"].includes(m.name)
        ? m.material
        : color;
    if (!["Eyes", "GeneEyes", "GeneFace", "Embroidery"].includes(m.name))
      m.add(new T.Mesh(m.geometry, ink));
  }
  models.push({ root, meshes });
  scene.add(root);
}
function use(index) {
  active = index;
  select("#variants", [1, 0, 2][index]);
  if (index) adjustFace();
  const stitch = document.querySelector("#parts input[value=刺绣]");
  stitch.parentElement.hidden = index === 2;
  $("#inspect").hidden = index !== 2;
  $("#tune").hidden = !index;
  $("#outfit").hidden = !index;
  save.textContent =
    index === 2 ? "↓　下载原稿 UV 模型" : index ? "↓　下载 Gene 试衣 GLB" : "↓　下载初版 GLB";
  save.onclick = index
    ? async (e) => {
        e.preventDefault();
        try {
          await saveGene(models[active].meshes, false, active === 2);
        } catch (error) {
          $("#note").textContent = "导出失败 " + error.message;
        }
      }
    : null;
  display();
}
$("#inspect").onclick = () => {
  const panel = $("#swatches");
  panel.replaceChildren();
  const labels = {
    Hair: "刘海",
    Waves: "后发",
    GeneEyes: "眼睛",
    GeneFace: "脸部",
    Bodice: "衣身",
    Sleeves: "袖子",
    Apron: "围裙",
    Skirt: "裙摆",
  };
  for (const [name, label] of Object.entries(labels)) {
    const tex = fitted[2].root.getObjectByName(name).userData.paint.map.image;
    const card = document.createElement("div"),
      preview = document.createElement("canvas");
    preview.width = tex.width;
    preview.height = tex.height;
    preview.getContext("2d").drawImage(tex, 0, 0);
    card.append(preview, label + " · " + tex.width + " × " + tex.height);
    panel.append(card);
  }
  $("#atlas").showModal();
};
function adjustFace() {
  fitted[active].adjust(+$("#size").value, +$("#smile").value, $("#iris").checked);
}
async function start() {
  const { scene: original } = await new GLTFLoader().loadAsync("astra.glb");
  register(original);
  for (const [label, names] of Object.entries(groups)) {
    const el = document.createElement("label"),
      box = document.createElement("input");
    box.type = "checkbox";
    box.value = label;
    box.checked = true;
    box.onchange = display;
    el.append(box, label);
    $("#parts").append(el);
  }
  document.querySelectorAll("#modes button").forEach(
    (b, i) =>
      (b.onclick = () => {
        select("#modes", i);
        mode = i;
        display();
      })
  );
  use(0);
  $("#status").textContent = "正在适配 Gene 素体…";
  let preferred = 2;
  buttons[1].onclick = () => {
    preferred = 0;
    use(0);
  };
  try {
    fitted[1] = await fitGene(models[0].meshes);
    register(fitted[1].root);
    buttons[0].disabled = false;
    $("#outfit").onclick = () =>
      saveGene(models[active].meshes, true, active === 2).catch(
        (e) => ($("#note").textContent = e.message)
      );
    buttons[0].onclick = () => {
      preferred = 1;
      use(1);
    };
    $("#tune").oninput = () => {
      adjustFace();
      render();
    };
    try {
      await sheet.decode();
      fitted[2] = await fitGene(models[0].meshes, sheet);
      register(fitted[2].root);
      buttons[2].disabled = false;
      buttons[2].onclick = () => use(2);
    } catch (e) {
      console.error(e);
      $("#note").textContent = "原稿 UV 不可用，需匹配的 sheet.jpg。";
    }
    use(Math.min(preferred, models.length - 1));
  } catch (e) {
    console.error(e);
    $("#note").textContent = "Gene 加载失败，请检查本地模型和贴图。";
  }
  $("#status").hidden = true;
}
start().catch((e) => {
  console.error(e);
  save.style.display = "none";
  $("#status").textContent = "请在 labs/mmd 运行 node astra-build.mjs 后刷新。";
});
