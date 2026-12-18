import { identify } from "./identify.js";
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { avatar, styles } from "./avatar.js";

const $ = (s) => document.querySelector(s);
const groups = {
  脸型: { width: "脸宽", length: "脸长", jaw: "下颌宽度", chin: "下巴长度" },
  眉眼: {
    eyeSize: "眼睛大小",
    spacing: "眼距",
    tilt: "眼角倾斜",
    openness: "眼裂高度",
    pupil: "虹膜大小",
    brows: "眉高",
    iris: "瞳色",
  },
  鼻唇: { smile: "嘴角弧度", nose: "鼻尖高度", mouth: "嘴宽", lips: "嘴部高度" },
  头发: { style: "发型", hair: "发色", fringe: "刘海偏移", volume: "蓬松度", hairLength: "发长" },
  身材: { head: "头部比例", shoulders: "肩宽", waist: "腰宽", torso: "上身长度", legs: "腿长" },
};
const ranges = Object.keys(Object.assign({}, ...Object.values(groups))).filter(
  (k) => !["style", "hair", "iris"].includes(k)
);
const neutral = Object.fromEntries(ranges.map((k) => [k, 0]));
const presets = [
  [
    "薄荷",
    1,
    "#399e97",
    "#307684",
    {
      smile: 58,
      openness: 28,
      width: 38,
      length: -45,
      jaw: 35,
      eyeSize: 64,
      tilt: -42,
      head: 48,
      legs: -48,
    },
  ],
  [
    "琥珀",
    5,
    "#ae522d",
    "#bb7722",
    {
      brows: -45,
      pupil: -52,
      smile: 27,
      fringe: 94,
      width: -28,
      length: 31,
      jaw: -56,
      chin: 34,
      tilt: 62,
      mouth: 62,
      legs: 58,
      shoulders: 42,
    },
  ],
  [
    "星夜",
    3,
    "#393757",
    "#8242bf",
    {
      brows: -58,
      openness: -55,
      smile: -31,
      fringe: -65,
      length: 55,
      chin: 33,
      eyeSize: -47,
      spacing: 32,
      tilt: 64,
      head: -34,
      legs: 70,
      waist: -45,
    },
  ],
  [
    "桃夭",
    2,
    "#e9909f",
    "#a73561",
    {
      pupil: 54,
      smile: 86,
      openness: -48,
      fringe: 68,
      width: 66,
      length: -52,
      chin: -40,
      eyeSize: 53,
      spacing: 25,
      head: 66,
      torso: -39,
      legs: -60,
    },
  ],
  ["霜雪", 0, "#c6cee1", "#3565ad", {}],
  [
    "青岚",
    4,
    "#264760",
    "#3d9876",
    {
      pupil: -54,
      brows: 47,
      smile: -50,
      fringe: -100,
      length: 41,
      width: -31,
      eyeSize: -33,
      tilt: 69,
      spacing: -36,
      mouth: 44,
      shoulders: 65,
      torso: 48,
    },
  ],
  [
    "金穗",
    3,
    "#e4ad54",
    "#649739",
    {
      pupil: 42,
      brows: 36,
      smile: 62,
      fringe: 53,
      width: 29,
      length: -34,
      jaw: 31,
      eyeSize: 35,
      tilt: -69,
      hairLength: 54,
      volume: 52,
      head: 40,
      legs: -40,
    },
  ],
  [
    "藤紫",
    1,
    "#8a66bd",
    "#ca637a",
    {
      pupil: -45,
      smile: -28,
      width: -39,
      jaw: -48,
      eyeSize: 33,
      tilt: 56,
      volume: -39,
      hairLength: -78,
      legs: 42,
    },
  ],
].map(([name, style, hair, iris, shape]) => ({
  name,
  params: { ...neutral, style, hair, iris, ...shape },
}));
function random() {
  const rand = (n) => Math.floor(Math.random() * n);
  const color = () =>
    "#" +
    new T.Color()
      .setHSL(Math.random(), 0.24 + Math.random() * 0.48, 0.09 + Math.random() * 0.47)
      .getHexString();
  return {
    ...Object.fromEntries(ranges.map((k) => [k, rand(161) - 80])),
    style: rand(styles.length),
    hair: color(),
    iris: color(),
  };
}
function valid(p) {
  return (
    p &&
    ranges.every((k) => Number.isInteger(p[k]) && Math.abs(p[k]) <= 100) &&
    Number.isInteger(p.style) &&
    p.style >= 0 &&
    p.style < styles.length &&
    [p.hair, p.iris].every((c) => typeof c === "string" && /^#[a-f0-9]{6}$/i.test(c))
  );
}
function button(parent, text, click) {
  const b = document.createElement("button");
  b.textContent = text;
  b.onclick = click;
  parent.append(b);
  return b;
}
function select(buttons, index) {
  Array.from(buttons).forEach((b, i) => b.classList.toggle("active", i === index));
}
async function main() {
  const canvas = $("#stage");
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true });
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(28, 1, 0.1, 140);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.minDistance = 6;
  controls.maxDistance = 95;
  controls.minPolarAngle = 0.88;
  controls.maxPolarAngle = 2.15;
  const sun = new T.DirectionalLight(0xfff6f0, 1.38);
  sun.position.set(3, 6, 5);
  const model = await avatar();
  scene.add(model.root, sun, new T.AmbientLight(0xffffff, 1.23));
  const storage = "tg.maker.v1";
  let params,
    initial,
    title,
    tab = 0,
    view = 1,
    size,
    frame = 0;
  const views = document.querySelectorAll("nav button");
  const draw = () => renderer.render(scene, camera);
  controls.addEventListener("change", draw);
  let previousHeight = 20;
  function focus(reset = false) {
    const { face, height } = size;
    const [y, d] = [
      [height * 0.46, Math.max(2.63, 1.15 / camera.aspect) * height],
      [face - 0.98, Math.max(16, 13 / camera.aspect)],
      [face - 0.2, Math.max(9.8, 8 / camera.aspect)],
    ][view];
    if (reset) camera.position.set(0, y, d);
    else {
      camera.position.y += y - controls.target.y;
      if (view === 0)
        camera.position
          .sub(new T.Vector3(0, y, 0))
          .multiplyScalar(height / previousHeight)
          .add(new T.Vector3(0, y, 0));
    }
    previousHeight = height;
    controls.target.set(0, y, 0);
    controls.update();
    draw();
  }
  function setView(i) {
    view = i;
    select(views, i);
    focus(true);
  }
  views.forEach((b, i) => (b.onclick = () => setView(i)));
  $("#angle").onclick = () => focus(true);
  function render() {
    cancelAnimationFrame(frame);
    size = model.apply(params);
    focus();
    try {
      localStorage.setItem(storage, JSON.stringify(params));
    } catch {
      $("#note").textContent = "浏览器无法保存，请导出参数。";
    }
  }
  function change(k, value) {
    params[k] = value;
    $("#name").textContent = title + " · 已调整";
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(render);
  }
  function fields() {
    const area = $("#fields");
    area.replaceChildren();
    select($("#tabs").children, tab);
    for (const [k, label] of Object.entries(Object.values(groups)[tab])) {
      if (k === "style") {
        const row = document.createElement("div");
        row.className = "choices";
        styles.forEach((name, i) =>
          button(row, name, () => {
            change(k, i);
            select(row.children, i);
          })
        );
        select(row.children, params.style);
        area.append(row);
        continue;
      }
      const row = document.createElement("label"),
        input = document.createElement("input"),
        out = document.createElement("output");
      row.append(label, input);
      input.name = k;
      if (ranges.includes(k)) {
        input.type = "range";
        input.min = -100;
        input.max = 100;
        out.value = params[k];
        row.append(out);
        input.oninput = () => {
          out.value = input.value;
          change(k, input.valueAsNumber);
        };
      } else {
        input.type = "color";
        input.oninput = () => change(k, input.value);
      }
      input.value = params[k];
      area.append(row);
    }
  }
  Object.keys(groups).forEach((name, i) =>
    button($("#tabs"), name, () => {
      tab = i;
      fields();
      setView([2, 2, 2, 1, 0][tab]);
    })
  );
  function choose(item, index = -1) {
    initial = item;
    title = item.name;
    params = { ...item.params };
    $("#name").textContent = title;
    select($("#gallery").children, index);
    fields();
    render();
  }
  $("#random").onclick = () => choose({ name: "随机", params: random() });
  $("#reset").onclick = () =>
    choose(
      initial,
      [...$("#gallery").children].findIndex((b) => b.classList.contains("active"))
    );
  $("#save").onclick = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify({ version: 1, params }, null, 2)], { type: "application/json" })
    );
    a.download = "gene-" + Date.now() + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $("#load").onclick = () => $("#file").click();
  $("#file").onchange = async (e) => {
    try {
      const f = e.target.files[0];
      if (!f) return;
      if (f.size > 16384) throw Error();
      const data = JSON.parse(await f.text());
      if (data.version !== 1 || !valid(data.params)) throw Error();
      choose({ name: "已导入", params: data.params });
      $("#note").textContent = "已载入人物参数。";
    } catch {
      $("#note").textContent = "导入失败，请选择本页导出的完整 v1 参数文件。";
    }
    e.target.value = "";
  };
  function resize(reset = true) {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    focus(reset);
  }
  // Render actual portraits with one WebGL context, then restore the editor.
  let currentItems;
  $("#mode").onchange = () => gallery(currentItems);
  function gallery(items) {
    currentItems = items;
    const mode = $("#mode").selectedIndex;
    const grid = $("#gallery");
    grid.classList.toggle("tall", mode === 2);
    grid.replaceChildren();
    renderer.setPixelRatio(1);
    const h = mode === 2 ? 380 : 224;
    renderer.setSize(240, h, false);
    const cam = new T.PerspectiveCamera(28, 240 / h, 0.1, 100);
    items.forEach((item, i) => {
      const { face } = model.apply(
        mode === 1
          ? {
              ...item.params,
              style: 0,
              fringe: 0,
              hairLength: 0,
              volume: 0,
              hair: "#685450",
              iris: "#764929",
              head: 0,
            }
          : item.params
      );
      if (mode === 2) cam.position.set(0, 11.6, 51);
      else if (mode === 1) cam.position.set(0, face - 0.12, 10);
      else cam.position.set(0, face - 0.62, 13.5);
      renderer.render(scene, cam);
      const img = new Image();
      img.src = canvas.toDataURL();
      img.alt = "";
      button(grid, item.name, () => choose(item, i)).prepend(img);
    });
    size = model.apply(params);
    resize(false);
    select(grid.children, items.indexOf(initial));
  }
  $("#batch").onclick = () =>
    gallery(Array.from({ length: 8 }, (_, i) => ({ name: "样本 " + (i + 1), params: random() })));
  $("#original").onclick = () => gallery(presets);
  let cached;
  try {
    cached = JSON.parse(localStorage.getItem(storage));
  } catch {}
  choose(valid(cached) ? { name: "上次编辑", params: cached } : presets[0]);
  gallery(presets);
  identify(neutral, (item) => {
    choose(item);
    setView(1);
  });
  $("#generate").disabled = false;
  $("#loading").remove();
  new ResizeObserver(() => resize()).observe(canvas);
}
main().catch((e) => {
  console.error(e);
  $("#loading").textContent = "加载失败，请检查模型资源和 WebGL 2。" + e.message;
});
