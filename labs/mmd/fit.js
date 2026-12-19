import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

import { eyeEditor, paintedSkin, compare } from "./eyes.js";
const editor = eyeEditor(update);
const $ = (id) => document.getElementById(id);
const { abs, hypot, sign, max, min, exp } = Math,
  { clamp, smoothstep } = T.MathUtils;
const engine = new T.WebGLRenderer({ canvas: $("gl"), alpha: true, antialias: true });
engine.setPixelRatio(min(devicePixelRatio, 2));
const camera = new T.OrthographicCamera(-130, 130, 130, -130, 0.1, 8000);
const orbit = new OrbitControls(camera, $("gl")),
  scene = new T.Scene();
orbit.enablePan = false;
orbit.minZoom = 0.6;
orbit.maxZoom = 3;
scene.add(new T.HemisphereLight(0xffffff, 0xfff4ff, 2.8));
const image = new Image();
let irisTex;
function palette() {
  const on = $("palette").checked,
    layered = !held && $("layered").checked;
  for (const { mesh, original, blue, paint } of state.parts) {
    const name = original.name;
    mesh.material = on && blue ? blue : original;
    if (paint) {
      mesh.geometry = layered ? paint.surface : paint.original;
      if (layered) mesh.material = paint.mat;
    }
    mesh.visible =
      !(layered && /_Eye|FaceEye|FaceBrow/.test(name)) &&
      !(pose === 1 && /EyeIris|EyeHighlight/.test(name)) &&
      !($("nohair").checked && name.includes("_HAIR")) &&
      !(on && irisTex && name.includes("EyeHighlight"));
  }
}
function shade(mat) {
  const blue = mat.clone();
  if (mat.name.includes("EyeIris")) {
    if (!irisTex) return;
    blue.map = irisTex;
    blue.color.set(0xffffff);
    blue.alphaTest = 0.4;
  } else if (mat.name.includes("_HAIR")) {
    blue.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <map_fragment>",
        `
 #include <map_fragment>
 float shade=clamp(dot(diffuseColor.rgb,vec3(.23,.62,.15))*3.5,0.,1.);
 diffuseColor.rgb=mix(vec3(.017,.031,.119),vec3(.16,.265,.68),shade);
 `
      );
    };
  } else return;
  return blue;
}
function extractIris() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 128;
  const context = c.getContext("2d");
  for (const [i, x] of [271, 331].entries()) {
    context.save();
    context.beginPath();
    context.ellipse(i * 128 + 64, 64, 62, 62, 0, 0, 2 * Math.PI);
    context.clip();
    context.drawImage(image, x - 11, 195, 22, 28, i * 128, 0, 128, 128);
    // Reinforce the rim and catchlights in the low-resolution iris crop.
    context.strokeStyle = "#192353a8";
    context.lineWidth = 6;
    context.stroke();
    context.fillStyle = "#091638a8";
    context.beginPath();
    context.ellipse(i * 128 + 64, 58, 17, 23, 0, 0, 2 * Math.PI);
    context.fill();
    for (const [dx, dy, r] of [
      [39, 29, 9],
      [92, 74, 5],
      [58, 47, 3],
    ]) {
      context.fillStyle = "#fffffff0";
      context.beginPath();
      context.arc(i * 128 + dx, dy, r, 0, 2 * Math.PI);
      context.fill();
    }
    context.restore();
  }
  irisTex = new T.CanvasTexture(c);
  irisTex.flipY = false;
  irisTex.colorSpace = T.SRGBColorSpace;
}
const ctx = $("guide").getContext("2d");
const fields = [
  ["width", "脸宽", -15, 18],
  ["jaw", "下颌", -21, 18],
  ["length", "脸长", -10, 12],
  ["space", "眼距", -8, 8],
  ["eyeY", "眼高", -20, 9],
  ["eyeW", "眼宽", -20, 60],
  ["eyeH", "开合", -25, 82],
  ["tilt", "眼角", -6, 6],
  ["iris", "虹膜", -55, 32],
  ["brow", "眉高", -10, 14],
  ["nose", "鼻尖", -7, 7],
  ["lip", "嘴高", -7, 8],
  ["lipW", "嘴宽", -84, 35],
  ["gazeX", "瞳距", -5, 5],
  ["gazeY", "视线", -5, 5],
  ["browX", "眉距", -6, 6],
  ["fullness", "下巴饱满", -14, 24],
  ["depth", "鼻深", -9, 9],
  ["chin", "颏深", -9, 9],
  ["height", "身高", -15, 15],
  ["frame", "体宽", -20, 20],
  ["legs", "腿长", -12, 12],
];
const jawGuide = [
  [245, 39],
  [250, 30],
  [255, 17],
];
const zero = Object.fromEntries(fields.map(([k]) => [k, 0]));
const presets = [
  {},
  { width: 8, jaw: 13, length: -6, fullness: 18 },
  { width: -3, jaw: 3, length: 5 },
  { width: -3, jaw: -15, length: 4 },
];
const slider = {};
let state,
  params = { ...zero },
  view = 0,
  pose = 0,
  show = false,
  held = false,
  drag = -1,
  serial = 0;
// Manually marked on the original sheet, in pixel units. The two partially
// occluded brow centres and the faint nose are approximate.
const labels = ["内眼角", "外眼角", "上眼睑", "下眼睑", "虹膜", "眉部", "嘴角", "鼻尖"];
const reference = [
  [288, 208],
  [313, 208],
  [249, 203],
  [352, 203],
  [271, 195],
  [331, 195],
  [271, 222],
  [331, 222],
  [271, 210],
  [331, 210],
  [268, 171],
  [333, 171],
  [297, 240],
  [305, 240],
  [301, 224],
];
let goals = structuredClone(reference);
function active(id, i) {
  [...$(id).children].forEach((b, j) => b.classList.toggle("on", i === j));
}
function group(id, fn) {
  [...$(id).children].forEach((b, i) => (b.onclick = () => fn(i)));
}
function sync() {
  for (const [key] of fields) {
    slider[key].value = params[key];
    slider[key].nextElementSibling.value = params[key];
  }
}
for (const [i, [key, label, lo, hi]] of fields.entries()) {
  const row = document.createElement("label"),
    input = document.createElement("input");
  Object.assign(input, { type: "range", min: lo, max: hi, value: 0, step: 0.1 });
  row.append(label, input, document.createElement("output"));
  $(i < 19 ? "sliders" : "body").append(row);
  slider[key] = input;
  input.oninput = () => {
    params[key] = +input.value;
    input.nextElementSibling.value = params[key];
    active("preset", -1);
    if (i >= 19 && view !== 3) setView(3);
    update();
  };
}
sync();
const bell = (x, w) => exp(-((x / w) ** 2));
function point(x, y, z, kind, p) {
  const ax = abs(x),
    s = sign(x);
  const front = smoothstep(z, 16, 33);
  const dx = ax - state.cx,
    dy = y - state.cy;
  const eyeBand = front * smoothstep(ax, 2, 17) * (1 - smoothstep(abs(dy), 10, 30));
  const outer = clamp((61 - ax) / 17, 0, 1);
  const vertical = front * smoothstep(ax, 2, 16) * clamp((56 - ax) / 14, 0, 1);
  const lip = front * bell(y - state.my, 11) * bell(ax, 22);
  const brow = kind === "brow" ? 1 : 0;
  const skin = front * bell(x, 11) * bell(y - state.ny, 10);
  const face = smoothstep(y, -10, 17) * (1 - smoothstep(y, 78, 115));
  const movement =
    vertical *
    clamp((39 - abs(dy)) / 28, 0, 1) *
    (p.eyeY + p.eyeH * 0.01 * clamp(dy, -10, 10) + p.tilt * clamp(dx / 14, -1, 1));
  const shift = eyeBand * outer * (p.space + p.eyeW * 0.01 * clamp(dx, -13, 13));
  const iris = kind === "iris";
  return [
    x *
      (1 +
        0.01 * p.width * face +
        0.01 * p.jaw * bell(y - 19, 22) +
        p.fullness * 0.01 * bell(y - 8, 11) * smoothstep(ax, 8, 19)) +
      s * shift +
      x * p.lipW * 0.01 * lip +
      (iris ? s * (p.gazeX + p.iris * 0.014 * (ax - state.ix)) : brow ? s * p.browX : 0),
    y +
      y * p.length * 0.01 * (1 - smoothstep(y, 74, 110)) +
      movement +
      p.lip * lip +
      p.nose * skin +
      p.brow * brow +
      (iris ? p.gazeY + p.iris * 0.01 * (y - state.iy) : 0),
    z +
      brow * (abs(p.length) * 0.48 + abs(p.brow) * 0.48 + abs(p.browX) * 0.65) +
      p.depth * skin +
      p.chin * front * bell(y - 6, 14),
  ];
}
function getModel(data, male) {
  const source = data.scene;
  source.updateMatrixWorld(true);
  const meshes = [];
  source.traverse((m) => {
    if (m.isMesh) meshes.push(m);
  });
  const contour = meshes.find((m) => m.material.name.includes("Face_00_SKIN")).geometry.index.array;
  const face = meshes.find((m) => m.material.name.includes("FaceMouth"));
  const pos = face.geometry.attributes.position;
  const nose = male ? 1050 : 1618,
    centre = pos.getX(nose);
  const chin = Math.min(...Array.from({ length: pos.count }, (_, i) => pos.getY(i)));
  const scale =
    160 / (Math.max(...Array.from({ length: pos.count }, (_, i) => pos.getY(i))) - chin);
  const src = (a, i, delta = false) => [
    (delta ? 0 : centre) * scale - a.getX(i) * scale,
    (a.getY(i) - (delta ? 0 : chin)) * scale,
    -a.getZ(i) * scale,
  ];
  const neutral = Array.from({ length: pos.count }, (_, i) => src(pos, i));
  const kinds = [],
    iris = [[], []],
    root = new T.Group(),
    parts = [];
  for (const m of meshes) {
    const g = m.geometry,
      name = m.material.name,
      attr = g.attributes.position;
    const isFace = attr === pos;
    if (isFace) {
      for (const i of new Set(g.index.array)) {
        if (name.includes("FaceBrow")) kinds[i] = "brow";
        if (/EyeIris|EyeHighlight/.test(name)) kinds[i] = "iris";
        if (name.includes("EyeIris")) iris[neutral[i][0] < 0 ? 0 : 1].push(i);
      }
    }
    // VRM 0.x bind positions are in model space. Share the face buffer across
    // its material groups and apply the expression deltas before the warp.
    const base = isFace ? neutral : Array.from({ length: attr.count }, (_, i) => src(attr, i));
    const geo = new T.BufferGeometry();
    geo.setIndex(g.index);
    geo.setAttribute("uv", g.attributes.uv);
    geo.setAttribute("position", new T.Float32BufferAttribute(new Float32Array(attr.count * 3), 3));
    const mat = m.material.clone();
    mat.side = T.DoubleSide;
    if (mat.transparent) {
      mat.depthWrite = false;
      mat.alphaTest = 0.015;
    }
    const renderMesh = new T.Mesh(geo, mat);
    renderMesh.frustumCulled = false;
    renderMesh.renderOrder = name.includes("Highlight")
      ? 4
      : name.includes("Eyelash")
        ? 3
        : mat.transparent
          ? 2
          : 0;
    root.add(renderMesh);
    parts.push({
      mesh: renderMesh,
      paint: g.index.array === contour ? paintedSkin(renderMesh, neutral) : null,
      base,
      isFace,
      original: mat,
      blue: shade(mat),
      ids: [...new Set(g.index.array)],
    });
  }
  const pins = male
    ? [1107, 771, 1131, 740, 1152, 756, 1111, 757, null, null, 85, 20, 1394, 314, nose]
    : [1659, 411, 1696, 402, 1681, 414, 1662, 392, null, null, 955, 900, 1775, 83, nose];
  const mid = (a, b, k) => (abs(neutral[pins[a]][k]) + abs(neutral[pins[b]][k])) / 2;
  function irisCentre(points) {
    return [0, 1, 2].map((k) => {
      const values = points.map((pt) => pt[k]);
      return (min(...values) + max(...values)) / 2;
    });
  }
  const [ix, iy] = irisCentre(iris[1].map((i) => neutral[i]));
  const irisPart = parts.find((part) => part.original.name.includes("EyeIris"));
  const irisUV = irisPart.mesh.geometry.attributes.uv.clone();
  for (const [s, ids] of iris.entries()) {
    const x = ids.map((i) => neutral[i][0]),
      y = ids.map((i) => neutral[i][1]);
    ids.forEach((i, k) =>
      irisUV.setXY(
        i,
        (s + (x[k] - min(...x)) / (max(...x) - min(...x))) * 0.5,
        1 - (y[k] - min(...y)) / (max(...y) - min(...y))
      )
    );
  }
  irisPart.blue?.map && irisPart.mesh.geometry.setAttribute("uv1", irisUV);
  if (irisTex) irisTex.channel = 1;
  const expressions = ["EYE_Close", "MTH_Fun", "MTH_A"].map((suffix) => {
    const key = data.parser.json.meshes[0].primitives[0].extras.targetNames.findIndex((k) =>
      k.endsWith("Fcl_" + suffix)
    );
    const delta = face.geometry.morphAttributes.position[key];
    if (!delta) throw Error("缺少表情 " + suffix);
    return neutral.map((v, i) => src(delta, i, true));
  });
  return {
    root,
    parts,
    contour,
    kinds,
    neutral,
    expressions,
    pins,
    iris,
    irisCentre,
    ix,
    iy,
    cx: mid(0, 2, 0),
    cy: mid(4, 6, 1),
    my: neutral[pins[12]][1],
    ny: neutral[nose][1],
    height: chin * scale,
    targets: face.morphTargetInfluences.length,
  };
}
function measured(p) {
  const vertex = (i) => point(...state.neutral[i], state.kinds[i], p);
  return state.pins.map((id, j) => {
    const [x, y] = id === null ? state.irisCentre(state.iris[j - 8].map(vertex)) : vertex(id);
    return [301 + x, 260 - y];
  });
}
const errors = (p) => measured(p).map(([x, y], i) => hypot(x - goals[i][0], y - goals[i][1]));
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
// Bounded coordinate descent minimizes reprojection error with a small
// penalty on large edits. Keep the cranium and body fixed when fitting.
function fit() {
  const p = { ...params };
  // Keep the current iris scale independent of the socket fit.
  const variables = fields.slice(3, 16).filter(([k]) => k !== "iris");
  const cost = () =>
    mean(errors(p).map((x) => x * x)) +
    0.065 * variables.reduce((s, [k, , l, h]) => s + (p[k] / (h - l)) ** 2, 0);
  for (const step of [8, 4, 2, 1, 0.5, 0.2, 0.1]) {
    for (let pass = 0; pass < 18; pass++) {
      let changed = false;
      for (const [k, , l, h] of variables) {
        const origin = p[k];
        let best = origin,
          score = cost();
        for (const direction of [-1, 1]) {
          p[k] = clamp(origin + direction * step, l, h);
          const next = cost();
          if (next < score) {
            best = p[k];
            score = next;
          }
        }
        p[k] = best;
        changed ||= origin !== best;
      }
      if (!changed) break;
    }
  }
  for (const [k] of fields) p[k] = +p[k].toFixed(1);
  // Reject a refit if the regularized squared loss improved at the expense of the displayed distance.
  if (mean(errors(p)) <= mean(errors(params))) params = p;
  sync();
  setPose(0);
  setView(0);
  update();
}

// Sample the outer edge of the skin triangles at three independent
// scanlines. Exclude ears, hair and accessories. These are used to tune the preset, outside the point solver.
function jawErrors(p) {
  const idx = state.contour,
    points = state.neutral.map((v, i) => point(...v, state.kinds[i], p));
  return jawGuide.map(([row, half]) => {
    const y = 260 - row;
    let left = 0,
      right = 0;
    for (let i = 0; i < idx.length; i++) {
      const a = points[idx[i]],
        b = points[idx[i % 3 === 2 ? i - 2 : i + 1]];
      if (a[1] > y === b[1] > y) continue;
      const x = a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]);
      left = min(left, x);
      right = max(right, x);
    }
    return { row, half, left, right, error: (abs(left + half) + abs(right - half)) / 2 };
  });
}
function update() {
  if (!state) return;
  palette();
  const p = held ? zero : params;
  const facePoints = state.neutral.map((v, i) => {
    const xyz = pose ? v.map((n, k) => n + state.expressions[pose - 1][i][k]) : v;
    return point(...xyz, state.kinds[i], p);
  });
  for (const { mesh, base, isFace, ids, original } of state.parts) {
    const g = mesh.geometry,
      a = g.attributes.position;
    for (const i of ids) {
      let [x, y, z] = isFace ? facePoints[i] : base[i];
      if (!isFace) {
        if (!held && $("layered").checked && original.name.includes("_HAIR")) {
          x += sign(x) * 7 * bell(abs(x) - 49, 19) * bell(y - 52, 40) * smoothstep(z, 14, 39);
        }
        const body = 1 - smoothstep(y, -110, -6);
        x *= 1 + body * p.frame * 0.01;
        z *= 1 + body * p.frame * 0.005;
        y += min(0, y) * p.height * 0.01 + min(0, y + state.height * 0.4) * p.legs * 0.01;
      }
      a.setXYZ(i, x, y, z);
    }
    a.needsUpdate = true;
    if (!mesh.material.isMeshBasicMaterial) g.computeVertexNormals();
  }
  if (!held && $("layered").checked) editor.draw(measured(p), p.iris, pose === 1);
  const e = errors(p);
  $("outline").textContent =
    "轮廓检查 · 下颌 6 点水平偏差 " + mean(jawErrors(p).map((m) => m.error)).toFixed(2) + " px";
  $("metric").textContent = mean(errors(zero)).toFixed(2) + " → " + mean(e).toFixed(2) + " px";
  $("chart").replaceChildren(
    ...labels.map((s, i) => {
      const el = document.createElement("span");
      el.textContent = s + "　" + mean(e.slice(2 * i, 2 * i + 2)).toFixed(1) + " px";
      return el;
    })
  );
  render();
}
let ratio = 1;
function render() {
  const w = $("stage").clientWidth,
    h = $("stage").clientHeight;
  engine.render(scene, camera);
  ctx.clearRect(0, 0, w, h);
  const front = view === 0 && pose === 0,
    profile = view === 1 && pose === 0;
  compare($("gl"), image, (h * camera.zoom) / (camera.top - camera.bottom), front && !!state);
  $("legend").hidden = !front || !show;
  if (!(front || profile) || !state) return;
  ratio = (h * camera.zoom) / (camera.top - camera.bottom);
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.scale(ratio, ratio);
  ctx.translate(profile ? -755 : -301, -186);
  if (image.naturalWidth) {
    ctx.globalAlpha = +$("opacity").value / 100;
    const start = profile ? 641 : 187;
    ctx.drawImage(image, start, 67, 228, 241, start, 67, 228, 241);
    ctx.globalAlpha = 1;
  }
  if (show && front) {
    ctx.lineWidth = 1.7 / ratio;
    measured(held ? zero : params).forEach(([x, y], i) => {
      const [a, b] = goals[i],
        r = 6 / ratio;
      ctx.strokeStyle = "#14345ba3";
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(a, b);
      ctx.stroke();
      ctx.fillStyle = "#00e2ec";
      ctx.beginPath();
      ctx.arc(x, y, 3.5 / ratio, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = "#ff5800";
      ctx.beginPath();
      ctx.moveTo(a - r, b);
      ctx.lineTo(a + r, b);
      ctx.moveTo(a, b - r);
      ctx.lineTo(a, b + r);
      ctx.stroke();
    });
  }
  if (show && front) {
    for (const { row, half, left, right } of jawErrors(held ? zero : params)) {
      for (const x of [left, right]) {
        ctx.strokeStyle = "#de633a";
        ctx.beginPath();
        ctx.moveTo(301 + sign(x) * half, row - 1.3);
        ctx.lineTo(301 + sign(x) * half, row + 1.3);
        ctx.stroke();
        ctx.fillStyle = "#00c0d4";
        ctx.beginPath();
        ctx.arc(301 + x, row, 3 / ratio, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();
}
function frame() {
  const w = $("stage").clientWidth,
    h = $("stage").clientHeight;
  const half = view === 3 ? max(940, (795 * h) / w) : max(119, (114 * h) / w);
  Object.assign(camera, { left: (-half * w) / h, right: (half * w) / h, top: half, bottom: -half });
  camera.updateProjectionMatrix();
}
function setView(i) {
  view = i;
  active("views", i);
  $("ref").style.visibility = i === 3 ? "hidden" : "visible";
  const y = i === 3 ? -460 : 74,
    a = ([0, 90, 32, 0][i] * Math.PI) / 180;
  orbit.target.set(0, y, 0);
  camera.zoom = 1;
  camera.position.set(3000 * Math.sin(a), y, 3000 * Math.cos(a));
  frame();
  orbit.update();
  render();
}
function setPose(i) {
  pose = i;
  active("pose", i);
  update();
}
group("views", setView);
group("pose", setPose);
group("preset", (i) => {
  for (const k of ["width", "jaw", "length", "fullness"]) params[k] = presets[i][k] || 0;
  active("preset", i);
  sync();
  update();
});
function frontal(side = false) {
  if (pose) setPose(0);
  if (view !== 0 && !(side && view === 1)) setView(0);
}
$("opacity").oninput = () => {
  frontal(true);
  $("opacity").nextElementSibling.value = $("opacity").value + "%";
  render();
};
$("fit").onclick = () => {
  if (state) fit();
};
$("refit").onclick = () => {
  if (!state) return;
  editor.scan(image);
  $("source").checked = !$("source").disabled;
  setPose(0);
  setView(0);
  editor.refit(measured(params), params.iris);
  update();
};
$("marks").onclick = () => {
  frontal();
  show = !show;
  $("marks").classList.toggle("on", show);
  render();
};
$("reset").onclick = () => {
  editor.reset();
  params = { ...zero, iris: -27 };
  goals = structuredClone(reference);
  sync();
  active("preset", 0);
  setPose(0);
  setView(0);
};
$("before").onpointerdown = (e) => {
  e.target.setPointerCapture(e.pointerId);
  held = true;
  update();
};
$("before").onlostpointercapture = () => {
  held = false;
  update();
};
const gl = $("gl");
function pointer(e) {
  const box = gl.getBoundingClientRect();
  return [
    301 + (e.clientX - box.left - box.width / 2) / ratio,
    186 + (e.clientY - box.top - box.height / 2) / ratio,
  ];
}
gl.addEventListener(
  "pointerdown",
  (e) => {
    if (!show || view !== 0 || pose) return;
    const [x, y] = pointer(e);
    let dist = 14 / ratio;
    goals.forEach(([a, b], i) => {
      const d = hypot(a - x, b - y);
      if (d < dist) {
        drag = i;
        dist = d;
      }
    });
    if (drag !== -1) {
      gl.setPointerCapture(e.pointerId);
      e.stopImmediatePropagation();
    }
  },
  true
);
gl.addEventListener("pointermove", (e) => {
  if (drag === -1) return;
  goals[drag] = pointer(e).map(
    (x, k) => +clamp(x, reference[drag][k] - 24, reference[drag][k] + 24).toFixed(1)
  );
  update();
});
gl.onlostpointercapture = () => (drag = -1);
gl.ondblclick = () => setView(0);
orbit.addEventListener("change", () => {
  if (
    view >= 0 &&
    (abs(camera.position.x - 3000 * sinAngle(view)) > 1 ||
      abs(camera.position.y - orbit.target.y) > 1 ||
      (view === 0 && camera.position.z < 0))
  ) {
    view = -1;
    active("views", -1);
  }
  render();
});
function sinAngle(i) {
  return Math.sin(([0, 90, 32, 0][i] * Math.PI) / 180);
}
new ResizeObserver(() => {
  const w = gl.clientWidth,
    h = gl.clientHeight;
  engine.setSize(w, h, false);
  $("guide").width = w * 2;
  $("guide").height = h * 2;
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  frame();
  render();
}).observe($("stage"));
$("nohair").onchange = update;
$("palette").onchange = update;
image.onload = () => {
  extractIris();
  const ref = $("ref");
  ref.width = ref.height = 214;
  ref.getContext("2d").drawImage(image, 194, 66, 214, 214, 0, 0, 214, 214);
  render();
};
image.onerror = () => {
  editor.scan(null);
  $("ref").hidden = true;
  $("opacity").disabled = true;
};
image.src = "sheet.jpg";
const prepared = image
  .decode()
  .then(() => editor.prepare(image))
  .catch(() => editor.scan(null));
const cache = new Map();
async function load(id, restore) {
  const request = ++serial;
  $("save").disabled = true;
  $("status").hidden = false;
  $("status").textContent = "正在读取 VRM…";
  try {
    if (!cache.has(id)) {
      await prepared;
      const raw = await new GLTFLoader().loadAsync("bases/" + id + ".vrm");
      if (raw.parser.json.extensions.VRM.meta.licenseName !== "CC0") throw Error("模型许可不符");
      cache.set(id, getModel(raw, id === "base-male"));
    }
    if (request !== serial) return;
    if (state) scene.remove(state.root);
    state = cache.get(id);
    scene.add(state.root);
    $("info").textContent = state.neutral.length + " 个脸部顶点 · " + state.targets + " 个变形目标";
    params = { ...zero, iris: -27, ...(restore?.params || presets[1]) };
    editor.reset(restore?.paint);
    if (restore?.version === 1) $("layered").checked = false;
    $("layers").hidden = !$("layered").checked;
    if (restore) $("palette").checked = !!restore.palette;
    goals = structuredClone(restore?.goals || reference);
    sync();
    active("preset", restore ? -1 : 1);
    setPose(0);
    setView(0);
    if (!restore) {
      fit();
      editor.refit(measured(params), params.iris);
      update();
    }
    $("save").disabled = false;
    $("status").hidden = true;
  } catch (e) {
    console.error(e);
    $("status").textContent = "加载失败，请检查本地 bases 资源。" + e.message;
  }
}
$("base").onchange = () => load($("base").value);
$("save").onclick = () => {
  if (!state) return;
  const data = {
    version: 7,
    paint: editor.save(),
    base: $("base").value,
    params,
    goals,
    projected: measured(params),
    before: errors(zero),
    after: errors(params),
    labels,
    reference,
    jaw: jawErrors(params),
    palette: $("palette").checked,
  };
  const a = document.createElement("a");
  a.download = data.base + "-fit.json";
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
$("restore").onclick = () => $("file").click();
$("file").onchange = async (e) => {
  try {
    const d = JSON.parse(await e.target.files[0].text());
    if (
      !(
        d.version === 1 ||
        ([2, 3, 4, 5, 6, 7].includes(d.version) && editor.valid(d.paint, d.version))
      ) ||
      ![...$("base").options].some((o) => o.value === d.base) ||
      !fields.every(
        ([k, , l, h]) => Number.isFinite(d.params[k]) && d.params[k] >= l && d.params[k] <= h
      ) ||
      !Array.isArray(d.goals) ||
      d.goals.length !== reference.length ||
      !d.goals.every(
        (v, i) =>
          Array.isArray(v) &&
          v.length === 2 &&
          v.every((x, j) => Number.isFinite(x) && abs(x - reference[i][j]) <= 24)
      )
    )
      throw Error();
    $("base").value = d.base;
    await load(d.base, d);
  } catch {
    $("info").textContent = "参数文件无效";
  }
  e.target.value = "";
};
load($("base").value);
