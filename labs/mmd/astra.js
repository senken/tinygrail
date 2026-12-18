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
  const a = ([0, 90, 180, 33, 0][i] * Math.PI) / 180;
  camera.zoom = i === 4 ? 2.95 : 1;
  orbit.target.set(0, i === 4 ? 1.802 : 1.058, 0);
  camera.position.set(5 * Math.sin(a), orbit.target.y, 5 * Math.cos(a));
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
  长发: ["Waves"],
  刘海: ["Hair"],
  头饰: ["Headpiece"],
  围裙: ["Apron"],
  刺绣: ["Embroidery"],
  鲸尾: ["Tail"],
};
const sheet = $("#sheet img");
sheet.onerror = () => ($("#sheet").style.display = "none");
if (sheet.complete && !sheet.naturalWidth) sheet.onerror();
new GLTFLoader().load(
  "astra.glb",
  ({ scene: model }) => {
    const meshes = [];
    model.traverse((m) => {
      if (m.isMesh) meshes.push(m);
    });
    let count = 0;
    for (const m of meshes) {
      count += m.geometry.index.count / 3;
      m.material = color;
      if (!["Eyes", "Embroidery"].includes(m.name)) m.add(new T.Mesh(m.geometry, ink));
    }
    scene.add(model);
    $("#stats").textContent = count.toLocaleString() + " 三角面";
    $("#status").hidden = true;
    document.querySelectorAll("#modes button").forEach(
      (b, i) =>
        (b.onclick = () => {
          select("#modes", i);
          for (const m of meshes) {
            m.material = [color, clay, wire][i];
            for (const c of m.children) c.visible = i === 0;
          }
          render();
        })
    );
    for (const [label, names] of Object.entries(groups)) {
      const el = document.createElement("label"),
        box = document.createElement("input");
      box.type = "checkbox";
      box.checked = true;
      box.onchange = () => {
        for (const m of meshes) if (names.includes(m.name)) m.visible = box.checked;
        render();
      };
      el.append(box, label);
      $("#parts").append(el);
    }
    render();
  },
  undefined,
  () => {
    $(".save").style.display = "none";
    $("#status").textContent = "模型未加载，请在 labs/mmd 运行 node astra-build.mjs 后刷新。";
  }
);
