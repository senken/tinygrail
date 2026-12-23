import * as T from "three";
import { workshop, $, readControls, setControls } from "./workflow.js";
import { packModel, unpackModel } from "./model-store.js";
import {
  getBody,
  getHead,
  fitBody,
  bodyPreview,
  fitOutfit,
  viewer,
  height,
} from "./character-model.js";

const step = location.pathname.endsWith("body.html")
  ? 2
  : location.pathname.endsWith("outfit.html")
    ? 5
    : 6;
function range(id, label, lo, hi, value = 100, unit = "%") {
  return `<label>${label}<output id="${id}Value"></output>
    <input id="${id}" type="range" min="${lo}" max="${hi}" value="${value}" data-unit="${unit}"/></label>`;
}
function select(id, label, options) {
  return `<label class="row">${label}<select id="${id}">${Object.entries(options)
    .map(([v, n]) => '<option value="' + v + '">' + n + "</option>")
    .join("")}</select></label>`;
}
const bodyPresets = {
  standard: [100, 100, 100, 100],
  petite: [94, 96, 96, 94],
  long: [104, 98, 99, 109],
  broad: [102, 111, 109, 98],
};
const outfits = {
  whale: [true, true, 100, 100, 100, "#ffffff"],
  evening: [false, false, 105, 112, 102, "#ffb9e7"],
  sailor: [false, true, 93, 94, 101, "#93e5ff"],
};
const panels = {
  2: `<h2>VRoid · 身形预设</h2>
  ${select("shape", "素体选择", { standard: "标准身形", petite: "小巧身形", long: "修长身形", broad: "宽肩身形" })}
  ${range("height", "颈下身高", 90, 108)}${range("width", "肩胯宽度", 88, 114)}
  ${range("neck", "脖子粗细", 75, 125)}
  ${range("depth", "身体厚度", 90, 114)}${range("legs", "腿长", 90, 112)}
  <p>素体白模用于检查轮廓和比例。试穿只影响预览，保存时会同步调整衣领和服装。头部仅供比例参考。</p>`,
  5: `<h2>服装与配件</h2>
  ${select("style", "更换套装", { whale: "鲸蓝 · 围裙装", evening: "暮色 · 长礼裙", sailor: "海风 · 短摆裙" })}
  <div class="row"><label><input type="checkbox" checked id="apron"/>围裙与腰带</label>
  <label><input type="checkbox" checked id="tail"/>鲸尾</label><label>染色 <input id="dye" type="color" value="#ffffff"/></label></div><hr/>
  ${range("length", "裙长", 90, 118)}${range("flare", "裙摆宽度", 90, 115)}${range("fit", "衣身松量", 98, 110)}
  <p>三套搭配共用原稿面料与裁片。旋转检查袖口、下摆和后发。调整服装不会改写已保存的发型。</p>`,
  6: `<h2>角色预演</h2>
  ${select("pose", "动作", { rest: "自然站立", open: "张开双臂", hello: "抬手致意", tilt: "侧头" })}
  ${select("expression", "表情", { rest: "原始五官", smile: "微笑", happy: "眯眼笑", wink: "眨眼" })}
  ${range("strength", "动作幅度", 0, 100)}
  ${range("phase", "动作进度", 0, 100, 50)}
  <div class="row"><button id="play">循环预览</button><a href="index.html">Gene 骨骼动作库 ↗</a></div>
  <p>对组装模型进行肩臂、头部变形和五官贴图测试。保存当前帧和预设，重开后仍可播放。GLB 为静态姿态。</p>`,
};

async function assemble(ctx, body) {
  const { root: head, skull } = await getHead(ctx);
  const group = new T.Group();
  group.add(body, head);
  let hairParams = ctx.records[4]?.params;
  if (step !== 2) {
    if (ctx.records[4]) group.add(await unpackModel(ctx.records[4].model));
    else {
      const { defaultHair, hairDefaults } = await import("./hair-model.js");
      group.add(await defaultHair(ctx.urls, head, skull));
      hairParams = hairDefaults;
    }
  }
  return { root: group, hairParams };
}

function expressions(face) {
  const paints = new Map();
  for (const mat of [face.material].flat()) {
    const img = mat.map.image;
    const canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    const texture = new T.CanvasTexture(canvas);
    texture.flipY = false;
    texture.colorSpace = T.SRGBColorSpace;
    texture.anisotropy = 8;
    paints.set(texture, img);
    mat.map = texture;
  }
  let last;
  return (expression) => {
    if (last === expression) return;
    last = expression;
    for (const [texture, img] of paints) {
      const c = texture.image.getContext("2d");
      c.setTransform(img.width / 512, 0, 0, img.height / 512, 0, 0);
      c.drawImage(img, 0, 0, 512, 512);
      c.fillStyle = "#ffede8";
      c.strokeStyle = "#4a2945";
      c.lineCap = "round";
      if (expression !== "rest") {
        c.fillRect(230, 324, 52, 34);
        c.beginPath();
        c.lineWidth = 2.4;
        c.strokeStyle = "#984852";
        c.moveTo(242, 336);
        c.quadraticCurveTo(256, expression === "happy" ? 355 : 347, 270, 336);
        c.stroke();
      }
      if (["wink", "happy"].includes(expression)) {
        for (const x of expression === "happy" ? [177, 335] : [177]) {
          c.beginPath();
          c.ellipse(x, 248, 68, 49, 0, 0, Math.PI * 2);
          c.fill();
          c.strokeStyle = "#271b37";
          c.lineWidth = 7;
          c.beginPath();
          c.moveTo(x - 42, 256);
          c.quadraticCurveTo(x, 224, x + 42, 256);
          c.stroke();
          const d = x < 256 ? -1 : 1;
          c.beginPath();
          c.lineWidth = 4;
          c.moveTo(x + d * 34, 251);
          c.lineTo(x + d * 49, 246);
          c.stroke();
        }
      }
      texture.needsUpdate = true;
    }
  };
}
function animate(root, bodyParams = {}) {
  const paint = expressions(root.getObjectByName("Face"));
  const pivot = new T.Group();
  pivot.position.y = height(261);
  root.add(pivot);
  // The neck stays on the shoulders while its upper edge follows the
  // tilting jaw. The saved head is in the same space as the pivot.
  const neck = root.getObjectByName("Neck").geometry;
  const { position, neckPin } = neck.attributes;
  const restNeck = position.array.slice();
  const follow = Float32Array.from({ length: position.count }, (_, i) =>
    neckPin?.getX(i) ? 1 : T.MathUtils.smoothstep(position.getY(i), height(265), height(238))
  );
  const arms = [];
  const width = (bodyParams.width || 100) / 100;
  const shoulder = height(271 + (44 * (bodyParams.height || 100)) / 100);
  root.updateMatrixWorld(true);
  const meshes = [];
  root.traverseVisible((m) => {
    if (m.isMesh) meshes.push(m);
  });
  for (const mesh of meshes) {
    const section = mesh.userData.section;
    if (mesh.name === "Neck") continue;
    if (section === "head" || section?.startsWith("hair-")) pivot.attach(mesh);
    else if (mesh.name === "VRoidBody") {
      // This fitted body has no surviving VRM skin weights. Cull only the
      // covered torso and upper arm triangles of the clothed preview, so
      // posing the sleeves never drags hip vertices into the forearms.
      const g = mesh.geometry,
        pos = g.attributes.position,
        idx = g.index.array,
        kept = [];
      for (let i = 0; i < idx.length; i += 3) {
        const tri = idx.subarray(i, i + 3);
        if (
          tri.every((j) => {
            const row = 1094 - pos.getY(j) / 0.002;
            return row < 295 || row > 555 + (bodyParams.height - 100 || 0) * 3;
          })
        )
          kept.push(...tri);
      }
      g.setIndex(kept);
    } else if (["VRoidHands", "Sleeves"].includes(mesh.name)) {
      const g = mesh.geometry,
        pos = g.attributes.position;
      const rest = pos.array.slice();
      arms.push({
        g,
        pos,
        rest,
        matrix: mesh.matrixWorld.clone(),
        inverse: mesh.matrixWorld.clone().invert(),
      });
    }
  }
  return (p) => {
    paint(p.expression);
    const f = ((p.strength / 100) * (1 - Math.cos((p.phase / 50) * Math.PI))) / 2;
    pivot.rotation.z = (p.pose === "tilt" ? 0.15 : p.pose === "hello" ? -0.06 : 0) * f;
    for (let i = 0; i < position.count; i++) {
      const a = pivot.rotation.z * follow[i];
      const x = restNeck[i * 3],
        y = restNeck[i * 3 + 1] - pivot.position.y;
      position.setXY(
        i,
        Math.cos(a) * x - Math.sin(a) * y,
        pivot.position.y + Math.sin(a) * x + Math.cos(a) * y
      );
    }
    position.needsUpdate = true;
    neck.computeVertexNormals();
    const point = new T.Vector3();
    for (const { g, pos, rest, matrix, inverse } of arms) {
      for (let i = 0; i < pos.count; i++) {
        point.fromArray(rest, 3 * i).applyMatrix4(matrix);
        const sign = Math.sign(point.x);
        const amount = p.pose === "open" ? 1.1 : p.pose === "hello" && sign > 0 ? 1.77 : 0;
        const a = sign * amount * f;
        const cx = sign * 75 * width * 2.28,
          x = point.x - cx,
          y = point.y - shoulder;
        point.x = cx + Math.cos(a) * x - Math.sin(a) * y;
        point.y = shoulder + Math.sin(a) * x + Math.cos(a) * y;
        point.applyMatrix4(inverse);
        pos.setXYZ(i, point.x, point.y, point.z);
      }
      pos.needsUpdate = true;
      g.computeVertexNormals();
      g.computeBoundingSphere();
    }
  };
}
workshop(step, async (ctx) => {
  const { records, urls, saved, stale, dirty } = ctx;
  const panel = document.createElement("section");
  panel.className = "workspace";
  panel.innerHTML = `<div class="stage">
    <div class="row" id="shots"><button data-shot="full">全身</button><button data-shot="bust">半身</button>${step === 2 ? '<button data-shot="neck">颈肩</button><button data-shot="dress">躯干</button><label><input type="checkbox" id="tryOn"/>试穿服装</label>' : '<button data-shot="face">五官</button><button data-shot="dress">衣装</button>'}
    <span>拖动旋转</span></div>
    <canvas width="1024" height="1024" aria-label="角色预览" id="actor"></canvas>
    <div class="row"><button data-angle="0">正面</button><button data-angle="45">45°</button><button data-angle="90">侧面</button><button data-angle="180">背面</button>
    <label>角度 <input id="angle" aria-label="视角" type="range" min="-180" max="180" value="0"/></label></div>
    </div><aside>${panels[step]}<hr/>
    <div class="row"><button id="reset">恢复默认</button><span id="parts"></span></div>
    <details ${step === 2 ? "open" : ""}><summary>查看输入参考</summary>
    <a href="${urls.portrait || urls.sheet}" target="_blank"><img class="reference" src="${urls.portrait || urls.sheet}" alt="输入参考"/></a></details>
    </aside>`;
  document.querySelector("main").append(panel);
  const view = viewer($("actor"));
  // Older outfits may contain the retired example haircut. Also avoid
  // carrying a temporary try-on into a different hairstyle or session.
  const fromOutfit =
    step === 6 && records[5] && !stale(5) && records[4] && records[5].draftId === ctx.draftId;
  let root,
    update,
    guide,
    preview,
    hairParams = records[4]?.params;
  if (fromOutfit) {
    root = await unpackModel(records[5].model);
  } else {
    const body = await getBody(ctx, step === 2);
    ({ root, hairParams } = await assemble(ctx, body));
    if (step === 2) {
      update = fitBody(body, root.getObjectByName("Neck"));
      preview = bodyPreview(root);
    } else {
      update = fitOutfit(body);
      if (step === 6 && records[5]) update(records[5].params);
    }
  }
  if (step === 2 && records[1]) {
    guide = await unpackModel(records[1].model);
    root.add(guide);
    for (const m of guide.children) {
      m.material.transparent = true;
      m.material.depthWrite = false;
      m.material.depthTest = false;
      m.renderOrder = 10;
    }
    panel
      .querySelector("aside")
      .insertAdjacentHTML(
        "beforeend",
        "<hr/>" +
          range("overlay", "叠加上一步的三视图", 0, 85, 0) +
          "<small>正面、侧面和背面可叠图检查。斜视时自动隐藏。</small>"
      );
  }
  if (step === 6) update = animate(root, records[2]?.params);
  view.mount(root, records[3]?.params, hairParams);
  $("parts").textContent =
    step === 2
      ? "素体白模"
      : ctx.draftId
        ? "第 4 步发型预览 · 未保存"
        : fromOutfit
          ? "已载入整套模型"
          : records[4]
            ? "已装配保存的发型"
            : "第 4 步默认发型 · 径向拟合";
  const initial = readControls(panel);
  let shot = saved?.params.shot || "full";
  if (step === 2 && shot === "face") shot = "neck";
  setControls(panel, saved?.params);
  const read = () => ({ ...readControls(panel), shot });
  function draw() {
    for (const b of panel.querySelectorAll("[data-shot]"))
      b.classList.toggle("active", b.dataset.shot === shot);
    const angle = +$("angle").value;
    if (guide) {
      guide.children.forEach((m, i) => {
        m.visible = +$("overlay").value > 0 && Math.abs(angle) === i * 90;
        m.material.opacity = +$("overlay").value / 100;
      });
    }
    if (preview) {
      preview($("tryOn").checked);
      $("parts").textContent = $("tryOn").checked ? "试穿预览" : "素体白模";
    }
    try {
      view.draw(angle, shot);
    } finally {
      preview?.(true);
    }
  }
  function change() {
    for (const el of panel.querySelectorAll("[data-unit]"))
      $(el.id + "Value").value = el.value + el.dataset.unit;
    update(read());
    draw();
  }
  panel.oninput = (e) => {
    if (e.target.id === "shape") {
      const [height, width, depth, legs] = bodyPresets[$("shape").value];
      setControls(panel, { height, width, depth, legs });
    }
    if (e.target.id === "style") {
      const [apron, tail, length, flare, fit, dye] = outfits[$("style").value];
      setControls(panel, { apron, tail, length, flare, fit, dye });
    }
    if (e.target.id === "angle") draw();
    else change();
  };
  let drag, anim;
  const canvas = $("actor");
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    drag = [e.clientX, +$("angle").value];
  };
  canvas.onlostpointercapture = () => (drag = null);
  canvas.onpointermove = (e) => {
    if (!drag) return;
    $("angle").value =
      ((drag[1] + ((drag[0] - e.clientX) * 360) / canvas.clientWidth + 1980) % 360) - 180;
    draw();
  };
  panel.onclick = (e) => {
    const { angle, shot: next } = e.target.dataset;
    if (angle !== undefined) $("angle").value = angle;
    if (next) shot = next;
    if (angle !== undefined || next) {
      dirty();
      draw();
    }
  };
  function stop() {
    cancelAnimationFrame(anim);
    anim = null;
    if ($("play")) $("play").textContent = "循环预览";
  }
  if (step === 6)
    $("play").onclick = () => {
      if (anim) return stop();
      const origin = performance.now() - Number($("phase").value) * 36;
      if ($("pose").value === "rest") $("pose").value = "hello";
      $("play").textContent = "暂停";
      dirty();
      function loop(t) {
        $("phase").value = ((t - origin) / 36) % 100;
        change();
        anim = requestAnimationFrame(loop);
      }
      anim = requestAnimationFrame(loop);
    };
  $("reset").onclick = () => {
    stop();
    dirty();
    setControls(panel, initial);
    shot = "full";
    change();
  };
  change();
  return async () => {
    stop();
    const params = read();
    const model = await packModel(step === 2 ? root.children[0] : root);
    return { params, model, draftId: ctx.draftId };
  };
});
