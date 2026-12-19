import { artEditor, drawArt } from "./eye-art.js";
import { readAtlas, reconstruct, traceLash, vectorLash } from "./eye-hd.js";
import { extractEye, sourceIris, sourceLash } from "./eye-source.js";
import * as T from "three";
const $ = (id) => document.getElementById(id);
const groups = {
  眉形与上眼皮: [
    ["bx", "眉横移", -8, 8],
    ["by", "眉高", -8, 8],
    ["arch", "眉弧", -5, 6],
    ["bw", "眉粗", 0, 3, 1],
    ["browAngle", "眉角度 °", -40, 40],
    ["foldAngle", "褶线角度 °", -45, 45],
    ["foldLength", "褶线长度", 0, 26, 14],
    ["foldX", "褶线横移", -8, 8],
    ["foldArc", "褶线弧高", 0, 4, 1],
    ["fold", "褶线距离", 0, 8, 3],
    ["lid", "上睑弧度", -5, 6],
  ],
  "眼角、眼白与睫毛": [
    ["inner", "内角高度", -5, 5],
    ["outer", "外角高度", -6, 6],
    ["whiteIn", "眼白内收", -3, 6],
    ["whiteOut", "眼白外收", -3, 6],
    ["whiteLift", "下缘上提", -3, 9],
    ["white", "下睑开度", -6, 5],
    ["shadow", "眼白阴影", 0, 1, 0.55],
    ["lashAngle", "睫毛角度 °", -20, 20],
    ["join", "眼尾粗细", 0.3, 2.4, 1],
    ["tail", "尾尖下延", 0, 9, 4],
    ["taper", "眼尾收窄", 0, 1, 0.45],
    ["sweep", "眼尾垂度", -6, 6],
    ["crest", "矢量睫毛弧高", -3, 3],
    ["innerThin", "矢量内侧收细", -0.5, 0.8],
    ["lash", "上睫毛厚", 0.4, 8, 5.8],
    ["middleScale", "中间补绘倍率", 0, 1.6, 1],
    ["middleAngle", "中间补绘角度 °", -26, 26],
    ["outerScale", "眼角补绘倍率", 0, 1.6, 1],
    ["outerAngle", "眼角补绘角度 °", -26, 26],
    ["tip", "上睫毛长", 0, 7, 2.6],
    ["wing", "眼尾长度", 0, 9, 4],
    ["lower", "下睫毛长", 0, 8, 0.4],
    ["ink", "下眼线", 0, 2, 0.2],
  ],
  虹膜与瞳孔: [
    ["ix", "虹膜横移", -7, 7],
    ["iy", "虹膜纵移", -8, 8],
    ["rx", "虹膜半宽", 5, 16, 11.3],
    ["ry", "虹膜半高", 6, 36, 16],
    ["irisAngle", "虹膜角度 °", -45, 45],
    ["pupilAngle", "瞳孔角度 °", -60, 60],
    ["rim", "外环厚度", 0, 3, 1.3],
    ["px", "瞳孔横移", -4, 4],
    ["py", "瞳孔纵移", -5, 5],
    ["pw", "瞳孔半宽", 0, 6, 2],
    ["ph", "瞳孔半高", 0, 8, 2.6],
    ["shape", "瞳孔尖度", 0, 1],
    ["glow", "底部透光", 0, 1, 0.85],
  ],
  主高光与反光: [
    ["lightAngle", "高光角度 °", -90, 90],
    ["hx", "主光横移", -10, 10],
    ["hy", "主光纵移", -10, 10, -8],
    ["hr", "主光半径", 0, 4, 1.6],
    ["sx", "副光横移", -10, 10, 6],
    ["sy", "副光纵移", -10, 10, -7],
    ["sr", "副光半径", 0, 4, 0.9],
    ["spark", "边缘反光", 0, 3, 1],
  ],
};
const fields = Object.values(groups).flat();
export const fresh = () => Object.fromEntries(fields.map(([k, , , , v = 0]) => [k, v]));
const canvas = document.createElement("canvas");
canvas.width = 1120;
canvas.height = 800;
let c = canvas.getContext("2d");
const rad = (a) => (a * Math.PI) / 180;
const map = new T.CanvasTexture(canvas);
map.colorSpace = T.SRGBColorSpace;
map.flipY = false;

// Close each socket only in the painted variant. Share the animated vertex buffer.
export function paintedSkin(mesh, neutral) {
  const geo = mesh.geometry,
    idx = geo.index.array,
    edges = new Map();
  for (let i = 0; i < idx.length; i++) {
    const a = idx[i],
      b = idx[i % 3 === 2 ? i - 2 : i + 1];
    const key = Math.min(a, b) * neutral.length + Math.max(a, b);
    if (edges.has(key)) edges.delete(key);
    else edges.set(key, [a, b]);
  }
  const filled = Array.from(idx);
  for (const side of [-1, 1]) {
    const ring = [...edges.values()].filter(([i]) => {
      const [x, y, z] = neutral[i];
      return side * x > 6 && side * x < 57 && y > 32 && y < 85 && z > 20;
    });
    if (!ring.length) throw Error("找不到眼眶边界");
    const pivot = ring[0][0];
    for (const [a, b] of ring) if (a !== pivot && b !== pivot) filled.push(pivot, b, a);
  }
  const surface = new T.BufferGeometry();
  for (const [name, attr] of Object.entries(geo.attributes)) surface.setAttribute(name, attr);
  surface.setIndex(filled);
  const mat = mesh.material.clone();
  mat.onBeforeCompile = (s) => {
    s.uniforms.eyePaint = { value: map };
    s.vertexShader =
      "varying vec3 facePos;\n" +
      s.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nfacePos=position;"
      );
    s.fragmentShader =
      "uniform sampler2D eyePaint; varying vec3 facePos;\n" +
      s.fragmentShader.replace(
        "#include <map_fragment>",
        `
#include <map_fragment>
vec2 coord=vec2(facePos.x+70.,115.-facePos.y)/vec2(140.,100.);
float fade=smoothstep(20.,33.,facePos.z)*smoothstep(0.,.16,coord.y)*(1.-smoothstep(.81,.99,coord.y))*(1.-smoothstep(54.,69.,abs(facePos.x)));
diffuseColor.rgb=mix(diffuseColor.rgb,texture2D(eyePaint,coord).rgb,fade);
`
      );
  };
  return { surface, mat, original: geo };
}

export function eyeEditor(update) {
  let eyes = [fresh(), fresh()],
    sources;
  const art = artEditor(() => {
    $("fitReport").textContent = "";
    update();
  });
  let atlas,
    sheet,
    detailIndex = 1;
  function enhance() {
    $("enhance").hidden = !sources || !$("source").checked;
    art.refresh();
    $("legacyArt").hidden = $("art").checked;
    $("masks").hidden = !sources || $("art").checked;
    $("super").disabled = !atlas;
    $("vector").disabled = !sources?.every((s) => s.trace);
    $("bakeNote").textContent = atlas
      ? "Real-ESRGAN 动漫版 · 本地 4× 纹理"
      : "未找到匹配的 4× 纹理，使用原始图层";
    if (!sources) return;
    const g = $("atlas").getContext("2d");
    g.clearRect(0, 0, g.canvas.width, g.canvas.height);
    sources.forEach((s, i) => {
      s.hd = $("super").checked && s.rebuilt;
      s.vector = $("vector").checked && !$("vector").disabled && s.trace;
      s.maps.forEach((m, j) => {
        if (j === 4 && s.vector) {
          g.save();
          g.translate(864, 192 * i + 48);
          g.scale(i ? 4 : -4, 4);
          vectorLash(g, s.vector, fresh(), 0, 4.5, 6.2);
          g.restore();
        } else g.drawImage(s.hd?.[j] || m, j * 192, i * 192, 192, 192);
      });
    });
  }
  function zoom() {
    if (!sheet || !$("detail").open) return;
    const g = $("zoomEye").getContext("2d"),
      x = detailIndex ? 336 : 266;
    g.drawImage(sheet, x - 24, 186, 48, 42, 0, 0, 384, 336);
    g.drawImage(canvas, (x - 24 - 231) * 8, (186 - 145) * 8, 384, 336, 0, 336, 384, 336);
  }
  $("detail").ontoggle = zoom;
  $("switchEye").onclick = () => {
    detailIndex = 1 - detailIndex;
    zoom();
  };
  $("super").onchange = $("vector").onchange = () => {
    enhance();
    $("fitReport").textContent = "";
    update();
  };
  const rows = {};
  const selected = () => $("which").selectedIndex;
  function sync() {
    $("layers").hidden = !$("layered").checked;
    for (const [k] of fields) {
      const el = rows[k];
      el.value = eyes[selected() === 2 ? 1 : 0][k];
      el.nextElementSibling.value = !selected() && eyes[0][k] !== eyes[1][k] ? "各异" : el.value;
    }
  }
  function edit(fn) {
    $("fitReport").textContent = "";
    eyes.forEach((eye, i) => {
      if (!selected() || selected() === i + 1) fn(eye);
    });
    sync();
    update();
  }
  for (const [title, items] of Object.entries(groups)) {
    const group = document.createElement("details"),
      summary = document.createElement("summary");
    summary.textContent = title;
    group.append(summary);
    for (const [k, label, min, max] of items) {
      const row = document.createElement("label"),
        el = document.createElement("input");
      Object.assign(el, { type: "range", min, max, step: 0.1, id: "eye-" + k });
      row.append(label, el, document.createElement("output"));
      group.append(row);
      rows[k] = el;
      el.oninput = () => edit((e) => (e[k] = +el.value));
    }
    $("layers").append(group);
  }
  $("layered").onchange = () => {
    sync();
    update();
  };
  $("art").onchange = $("source").onchange = () => {
    enhance();
    $("fitReport").textContent = "";
    update();
  };
  $("which").onchange = sync;
  $("clearEye").onclick = () => edit((e) => Object.assign(e, fresh()));
  return {
    async prepare(image) {
      atlas = await readAtlas();
      this.scan(image);
    },
    scan(image) {
      sheet = image;
      sources =
        image?.naturalWidth === 1536 && image.naturalHeight === 1152
          ? [0, 1].map((i) => extractEye(image, i))
          : null;
      if (!sources?.every(Boolean)) sources = null;
      $("source").disabled = $("refit").disabled = $("masks").hidden = !sources;
      if (!sources) {
        $("source").checked = false;
        return;
      }
      sources.forEach((s, i) => {
        s.trace = traceLash(s.maps[4], i ? 1 : -1);
        s.rebuilt = atlas && reconstruct(s, atlas, i);
      });
      art.scan(sources);
      enhance();
    },
    refit(points, iris) {
      enhance();
      if (!sources || !$("source").checked) return;
      // Occluded tips have no image evidence. Fit only the observed geometry.
      const result = sources.map((src, i) =>
        refine(
          src.art?.repair ? { ...src, art: { ...src.art, repair: false } } : src,
          i,
          points,
          iris
        )
      );
      eyes = result.map(({ eye }, i) => {
        for (const k of [
          "bx",
          "by",
          "arch",
          "bw",
          "browAngle",
          "middleAngle",
          "middleScale",
          "outerScale",
          "outerAngle",
        ])
          eye[k] = eyes[i][k];
        return eye;
      });
      sync();
      $("fitReport").textContent =
        "中央眼区 RGB 平均绝对误差（贴图，0–255） " +
        [0, 1].map((k) => ((result[0].score[k] + result[1].score[k]) / 2).toFixed(1)).join(" → ") +
        "　褶线角度 / 长度（画面左、右） " +
        eyes.map((e) => e.foldAngle + "° / " + e.foldLength + " px").join("、");
    },
    save: () => ({
      artwork: art.save(),
      enabled: $("layered").checked,
      source: $("source").checked,
      super: $("super").checked,
      vector: $("vector").checked,
      eyes,
    }),
    valid: (d, version) =>
      (version < 6 || art.valid(d?.artwork, version)) &&
      (version === 2 || typeof d?.source === "boolean") &&
      (version < 4 || (typeof d.super === "boolean" && typeof d.vector === "boolean")) &&
      typeof d?.enabled === "boolean" &&
      Array.isArray(d.eyes) &&
      d.eyes.length === 2 &&
      d.eyes.every((e) =>
        fields.every(
          ([k, , l, h]) =>
            (version < 7 &&
              e?.[k] === undefined &&
              ["middleAngle", "middleScale", "outerScale", "outerAngle"].includes(k)) ||
            (version < 5 &&
              e?.[k] === undefined &&
              [
                "crest",
                "innerThin",
                "foldLength",
                "foldX",
                "foldArc",
                "whiteIn",
                "whiteOut",
                "whiteLift",
                "tail",
                "taper",
              ].includes(k)) ||
            (version === 2 && e?.[k] === undefined && /Angle$|^join$|^sweep$/.test(k)) ||
            (Number.isFinite(e?.[k]) && e[k] >= l && e[k] <= h)
        )
      ),
    reset(d) {
      art.reset(d ? d.artwork || { enabled: false } : null);
      eyes = d?.eyes?.map((e) => ({ ...fresh(), ...e })) || [fresh(), fresh()];
      $("source").checked = !!sources && (!d || !!d.source);
      $("fitReport").textContent = sources ? "" : "未识别到鲸蓝原稿，使用参数绘制。";
      $("super").checked = !!atlas && (!d || !!d.super);
      $("vector").checked = !!sources?.every((s) => s.trace) && (!d || !!d.vector);
      enhance();
      $("layered").checked = d?.enabled ?? true;
      sync();
    },
    draw(points, iris, closed) {
      c.setTransform(8, 0, 0, 8, 560, -145 * 8);
      const skin = c.createLinearGradient(0, 166, 0, 239);
      skin.addColorStop(0, "#f7ded8");
      skin.addColorStop(0.48, "#fff7f1");
      skin.addColorStop(1, "#fff0e6");
      c.fillStyle = skin;
      c.fillRect(-70, 145, 140, 100);
      eyes.forEach((e, i) =>
        drawEye(e, points, i, iris, closed, $("source").checked && sources?.[i])
      );
      zoom();
      map.needsUpdate = true;
    },
  };
}

function oval(x, y, rx, ry, color) {
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  c.fill();
}
function fill(d, color) {
  c.fillStyle = color;
  c.fill(new Path2D(d));
}
function haze(x, y, w, h, color) {
  c.save();
  c.translate(x, y);
  c.scale(w, h);
  const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
  g.addColorStop(0, color);
  g.addColorStop(1, color.slice(0, 7) + "00");
  oval(0, 0, 1, 1, g);
  c.restore();
}
function drawIris(e, side) {
  c.save();
  // Horizontal pupil and light offsets are in image coordinates.
  c.scale(side, 1);
  const w = e.rx,
    h = e.ry;
  oval(0, 0, w, h, "#212954");
  c.clip();
  const color = c.createLinearGradient(0, -h, 0, h);
  for (const [t, col] of [
    [0, "#070c23"],
    [0.22, "#1b265c"],
    [0.54, "#25408e"],
    [0.78, "#65adf0"],
    [1, "#cfeaff"],
  ])
    color.addColorStop(t, col);
  oval(0, 0, w - e.rim, h - e.rim, color);
  haze(0, h * 0.78, w * 1.15, h * 0.72, "#87edffb3");
  c.globalAlpha = e.glow;
  haze(0, h * 0.75, w * 0.69, h * 0.32, "#fffdddff");
  haze(0, h * 0.76, w * 0.38, h * 0.22, "#fffefbff");
  c.globalAlpha = 1;
  if (e.pw && e.ph) haze(e.px, e.py, e.pw + 2, e.ph + 2, "#081341cc");
  if (e.pw && e.ph) {
    c.save();
    c.translate(e.px, e.py);
    c.rotate(rad(e.pupilAngle));
    c.scale(e.pw, e.ph);
    const k = 0.5523 * (1 - e.shape);
    fill(`M0 -1 C${k} -1 1 ${-k} 1 0 S${k} 1 0 1 S-1 ${k} -1 0 S${-k} -1 0 -1`, "#06143d");
    c.restore();
  }
  for (const [x, y, r, alpha] of [
    [e.hx, e.hy, e.hr, 1],
    [e.sx, e.sy, e.sr, 0.52],
    [-w * 0.58, -h * 0.48, e.sr, 0.18],
  ]) {
    c.save();
    c.translate(x, y);
    c.rotate(rad(e.lightAngle));
    c.translate(-x, -y);
    c.globalAlpha = alpha;
    haze(x, y, r * 1.9, r * 1.9, "#d4f5ffff");
    oval(x, y, r, r * 0.82, "#f4ffff");
    c.restore();
  }
  c.restore();
  for (const s of [-1, 1]) oval(w * s * 0.91, h * 0.4, e.spark, e.spark * 0.82, "#e5fbff");
}
function drawEye(e, pts, i, iris, closed, src, lashOnly = false) {
  const side = i ? 1 : -1;
  const at = (k) => [(pts[k + i][0] - 301) * side, pts[k + i][1]];
  const [inner, iy] = at(0),
    [outer, oy] = at(2),
    [, top] = at(4),
    [, bottom] = at(6),
    [cx, cy] = at(8),
    [bx, by] = at(10);
  c.save();
  c.scale(side, 1);
  haze(cx + 4, bottom + 6, 21, 8, "#ffac9b66");
  if (src?.art) {
    drawArt(c, src.art, e, side, {
      bx,
      by,
      inner,
      outer,
      top,
      bottom,
      iy,
      oy,
      cx,
      cy,
      iris,
      closed,
      lashOnly,
    });
    c.restore();
    return;
  }
  c.save();
  c.translate(bx + e.bx, by - e.by);
  c.rotate(rad(e.browAngle));
  c.scale(1, e.bw);
  fill(`M-12 0 Q-3 ${-4 - e.arch} 12 4 Q-3 ${-1 - e.arch} -12 0`, "#2c1f32");
  c.restore();
  // Distances are in original sheet pixels, increasing outwards and down.
  const w = Math.max(10, outer - inner - 4),
    y = top + 4.2 - e.lid,
    b = Math.max(y + 2, bottom + 2 + e.white);
  const l = iy - 6.7 - e.inner,
    r = oy - e.outer;
  c.translate(inner + 2, 0);
  if (closed) {
    fill(
      `M0 ${b - 8} Q${w * 0.5} ${b + 3} ${w + e.wing} ${b - 9} Q${w * 0.6} ${b + 3 + e.lash} 0 ${b - 8}`,
      "#231525"
    );
    c.restore();
    return;
  }
  if (lashOnly) {
    c.clearRect(-60, 120, 130, 180);
    sourceLash(c, e, src, side, w, y, l, r);
    c.restore();
    return;
  }
  const arc = `M0 ${l} C${w * 0.17} ${y - 1.5} ${w * 0.79} ${y - 1.3} ${w} ${r}`;
  const left = e.whiteIn,
    right = w - e.whiteOut,
    span = right - left;
  const angle = rad(e.lashAngle),
    startX = src?.vector
      ? w * 0.48 - ((15 * w) / 35) * Math.cos(angle) - (l - y) * Math.sin(angle)
      : left,
    startY = src?.vector ? y - ((15 * w) / 35) * Math.sin(angle) + (l - y) * Math.cos(angle) : l;
  const upper = `M${startX} ${startY} C${left + span * 0.17} ${y - (src ? 4.2 : 1.5)} ${left + span * 0.79} ${y - (src ? 4 : 1.3)} ${right} ${r}`;
  const opening = new Path2D(
    upper +
      (src
        ? ` C${right - 1} ${b - e.whiteLift} ${left + span * 0.73} ${b} ${left + span * 0.48} ${b} C${left + span * 0.26} ${b} ${left} ${b - e.whiteLift} ${startX} ${startY}`
        : ` C${right - 1} ${b - 4 - e.whiteLift} ${left + span * 0.72} ${b} ${left + span * 0.48} ${b} Q${left} ${b - e.whiteLift} ${startX} ${startY}`)
  );
  c.save();
  c.clip(opening);
  c.fillStyle = "#fffefd";
  c.fillRect(-10, 130, 110, 140);
  c.save();
  c.translate(cx - inner - 2 + e.ix, cy + e.iy);
  const size = 1 + (iris + 27) * 0.011;
  c.scale(size, size);
  c.rotate(rad(e.irisAngle));
  if (src) {
    c.scale(side, 1);
    sourceIris(c, e, src);
    for (const s of [-1, 1]) oval(e.rx * s * 0.91, e.ry * 0.4, e.spark, e.spark * 0.8, "#e5fbff");
  } else drawIris(e, side);
  c.restore();
  const shade = c.createLinearGradient(0, y, 0, y + 10);
  shade.addColorStop(0, "#282141");
  shade.addColorStop(1, "#41316000");
  c.globalAlpha = e.shadow;
  c.fillStyle = shade;
  c.fillRect(-5, 130, 100, 140);
  c.restore();
  const t = e.lash,
    a = y - t - e.fold + 1.4;
  c.save();
  c.translate(9 + e.foldX, a);
  c.rotate(rad(e.foldAngle));
  c.filter = `blur(${0.25 * Math.abs(c.getTransform().d)}px)`;
  const h = e.foldLength / 2,
    bend = e.foldArc;
  fill(
    `M${-h} ${bend} Q0 ${-bend - 1.25} ${h} ${bend} Q0 ${-bend + 1.25} ${-h} ${bend}`,
    "#99564097"
  );
  c.restore();

  if (src) sourceLash(c, e, src, side, w, y, l, r);
  else {
    c.save();
    c.translate(w * 0.5, y);
    c.rotate(rad(e.lashAngle));
    c.translate(-w * 0.5, -y);
    const ink = c.createLinearGradient(0, 0, w, 0);
    ink.addColorStop(0, "#6e3833");
    ink.addColorStop(0.27, "#0f0a18");
    ink.addColorStop(0.78, "#0e0914");
    ink.addColorStop(1, "#421a25");
    fill(
      arc +
        ` Q${w + e.join - e.taper} ${r + 3} ${w - 2} ${r + 5 + e.tail + e.sweep} L${w + e.wing} ${r + e.sweep} Q${w + 1} ${r} ${w + 1} ${r - t * 0.85 * e.join} L${w} ${r - t * 0.62 * e.join} C${w * 0.82} ${y - t - 1.1} ${w * 0.16} ${y - t - 1.1} 0 ${l}`,
      ink
    );
    fill(`M${w * 0.74} ${y - 1} l${e.tip} ${-e.tip * 2} l-.6 ${e.tip * 2}Z`, ink);
    c.restore();
  }
  c.lineWidth = e.ink;
  c.strokeStyle = "#994f51a1";
  if (e.ink) c.stroke(new Path2D(`M${w * 0.23} ${b - 1} q${w * 0.26} 2 ${w * 0.54} -.3`));
  for (let j = 0; j < 2; j++)
    fill(
      `M${w * 0.78 + j * 2} ${b - 2 - j * 1.3} l${e.lower} ${e.lower * 0.6} l${1 - e.lower} ${-e.lower * 0.6 - 0.6}Z`,
      "#602c39"
    );
  c.restore();
}

// Local image-space terms in native reference coordinates. Ignore cool bangs,
// but keep dark outer lashes even where they overlap the hair.
function fitContours(src, side, e, renderPatch) {
  const fold = [],
    lash = [],
    upper = [],
    white = [];
  const mask = src.maps[4].getContext("2d").getImageData(0, 0, 48, 48).data;
  const coverage = (r, g, b) =>
    Math.max(0, Math.min(1, (b - r + 14) / 10)) * Math.max(0, Math.min(1, (g - 210) / 32));
  for (const p of src.pixels) {
    const { x, y, r, g, b } = p,
      u = x * side,
      t = p.j * 4;
    if (y >= -23 && y < -18 && u >= -15 && u < 5 && r >= b && g > 114) fold.push([t, g]);
    if (y >= -18 && y < -9 && u >= -12 && u < 14) upper.push([t, g]);
    if (y >= -20 && y < 8 && u >= -16 && u < 24) {
      const alpha = mask[t + 3] / 255;
      const atTail = u > 14 && y >= -11;
      const dark =
        Math.max(0, Math.min(1, (112 - g) / 75)) * Math.max(0, Math.min(1, (48 - b + r) / 30));
      lash.push([t, atTail ? Math.max(alpha, dark) : alpha, atTail ? 2 : 1]);
    }
    if (y >= -7 && y < 14 && Math.abs(u) > 8 && u >= -19 && u < 19 && g > 179 && b - r < 21) {
      white.push([t, coverage(r, g, b)]);
    }
  }
  // Coordinate descent on the composited patch with separate terms for the
  // light crease, lash silhouette and the low-contrast white/skin boundary.
  function solve(controls, loss, steps, only = false) {
    let best = loss(renderPatch(only));
    for (const step of steps)
      for (const [key, gain] of Object.entries(controls)) {
        const [, , lo, hi] = fields.find(([k]) => k === key);
        const base = e[key];
        let winner = base;
        for (const sign of [-1, 1]) {
          e[key] = +Math.min(hi, Math.max(lo, base + sign * gain * step)).toFixed(1);
          if (e[key] === base) continue;
          const next = loss(renderPatch(only));
          if (next < best) {
            best = next;
            winner = e[key];
          }
        }
        e[key] = winner;
      }
  }
  const cornerPixels = src.pixels.filter(
    (p) => p.x * side >= 15 && p.x * side <= 19 && p.y >= -4 && p.y < 5
  );
  const tipRow = (filter) => Math.max(-5, ...cornerPixels.filter(filter).map((p) => p.y));
  const goalTip = tipRow((p) => p.g < 120 && p.r > p.b);
  const lashLoss = (data) =>
    0.002 * (tipRow((p) => data[4 * p.j + 3] > 55) - goalTip) ** 2 +
    lash.reduce((s, [t, a, w]) => s + w * (data[t + 3] / 255 - a) ** 2, 0) / lash.length;
  const whiteLoss = (data) =>
    white.reduce((s, [t, v]) => s + Math.abs(v - coverage(data[t], data[t + 1], data[t + 2])), 0) /
    Math.max(1, white.length);
  solve(
    {
      lash: 1,
      join: 0.3,
      taper: 0.25,
      wing: 1.5,
      sweep: 1,
      tail: 1.6,
      tip: 1,
      outer: 1,
      inner: 1,
      lashAngle: 2,
      lid: 0.5,
    },
    (data) =>
      lashLoss(data) +
      0.00065 *
        ((e.tail - 6) ** 2 +
          (e.tip - 2.8) ** 2 +
          (e.wing - 4) ** 2 +
          6 * (e.join - 1) ** 2 +
          0.8 * (e.lashAngle / 2) ** 2),
    [1, 1, 0.6, 0.3, 0.15],
    true
  );
  if (src.vector || src.art)
    solve(
      { crest: 0.8, innerThin: 0.22, lash: 0.65, lashAngle: 0.9, inner: 0.6 },
      (data) =>
        upper.reduce((s, [t, g]) => s + Math.abs(data[t + 1] - g), 0) / upper.length +
        e.crest ** 2 +
        e.innerThin ** 2 * 2,
      [1, 0.7, 0.4, 0.2]
    );
  solve(
    { whiteIn: 1.6, whiteOut: 1.6, whiteLift: 3, white: 0.6, shadow: 0.06 },
    (data) =>
      whiteLoss(data) * 100 +
      0.1 * (e.whiteIn ** 2 + e.whiteOut ** 2) +
      0.15 * e.white ** 2 +
      0.03 * (e.whiteLift - 4) ** 2,
    [1, 1, 0.5, 0.25, 0.12]
  );
  if (fold.length > 15) {
    solve(
      { fold: 0.8, foldAngle: 6, foldLength: 2, foldX: 1.5, foldArc: 0.6 },
      (data) =>
        fold.reduce((sum, [t, g]) => sum + (data[t + 1] - g) ** 2, 0) / fold.length +
        4 * (e.foldLength - 12) ** 2 +
        e.foldX ** 2,
      [1, 1, 0.5, 0.5, 0.25, 0.1]
    );
  }
}

// Match iris appearance first, before fitting the surrounding contours.
function refine(src, i, points, iris) {
  const saved = c,
    probe = document.createElement("canvas");
  const factor = src.art || src.hd || src.vector ? 4 : 1;
  const target = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  target.canvas.width = target.canvas.height = 48;
  target.imageSmoothingQuality = "high";
  probe.width = probe.height = 48 * factor;
  c = probe.getContext("2d", { willReadFrequently: true });
  try {
    const side = i ? 1 : -1,
      scale = 1 + (iris + 27) * 0.011;
    const [x, y] = points[8 + i],
      { spots, iris: ell } = src;
    const e = fresh();
    const keep = src.pixels.filter(
      ({ x, y }) => y >= -18 && y < 13 && x * side >= -12 && x * side < (y < -13 ? 10 : 18)
    );
    function renderPatch(lashOnly = false) {
      c.setTransform(factor, 0, 0, factor, (24 - 30 * side) * factor, -186 * factor);
      const skin = c.createLinearGradient(0, 166, 0, 239);
      skin.addColorStop(0, "#f7ded8");
      skin.addColorStop(0.48, "#fff7f1");
      skin.addColorStop(1, "#fff0e6");
      c.fillStyle = skin;
      c.fillRect(-80, 180, 160, 60);
      drawEye(e, points, i, iris, false, src, lashOnly);
      if (factor > 1) {
        target.clearRect(0, 0, 48, 48);
        target.drawImage(probe, 0, 0, 48, 48);
      }
      return (factor > 1 ? target : c).getImageData(0, 0, 48, 48).data;
    }
    function cost() {
      const data = renderPatch();
      let sum = 0;
      for (const { j, r, g, b } of keep)
        sum +=
          Math.abs(data[4 * j] - r) + Math.abs(data[4 * j + 1] - g) + Math.abs(data[4 * j + 2] - b);
      return sum / (keep.length * 3);
    }
    const start = cost();
    Object.assign(e, {
      ix: (301 + side * 30 + ell.x - x) * side,
      iy: 210 + ell.y - y,
      rx: ell.rx / scale,
      ry: (src.art ? 17 : ell.ry) / scale,
      shadow: 0.15,
      spark: src.art ? 1 : 0,
      foldAngle: src.foldAngle,
      ink: 0,
      lower: 0,
    });
    for (const [j, prefix] of ["p", "h", "s"].entries()) {
      e[prefix + "x"] = (spots[j].x - ell.x) / scale;
      e[prefix + "y"] = (spots[j].y - ell.y) / scale;
    }
    for (const [k, , lo, hi] of fields) e[k] = +Math.max(lo, Math.min(hi, e[k])).toFixed(1);
    let best = cost();
    for (const step of [1, 0.5, 0.2]) {
      for (const [k, , lo, hi] of fields) {
        if (
          ![
            "ix",
            "iy",
            "rx",
            "ry",
            "lid",
            "white",
            "lash",
            "join",
            "sweep",
            "outer",
            "inner",
            "lashAngle",
            "px",
            "py",
            "hx",
            "hy",
            "shadow",
          ].includes(k)
        )
          continue;
        const base = e[k],
          delta = step * (k === "join" || k === "shadow" ? 0.3 : k === "lashAngle" ? 2 : 1);
        let winner = base;
        for (const dir of [-1, 1]) {
          e[k] = +Math.min(hi, Math.max(lo, base + dir * delta)).toFixed(1);
          const loss = cost();
          if (loss < best) {
            winner = e[k];
            best = loss;
          }
        }
        e[k] = winner;
      }
    }
    if (best >= start) Object.assign(e, fresh());
    fitContours(src, side, e, renderPatch);
    return { eye: e, score: [start, cost()] };
  } finally {
    c = saved;
  }
}

export function compare(gl, image, ratio, front) {
  $("inspection").hidden = !front || !image.naturalWidth;
  if ($("inspection").hidden) return;
  const target = $("compare"),
    g = target.getContext("2d"),
    s = (ratio * gl.height) / gl.clientHeight;
  g.clearRect(0, 0, 672, 792);
  g.drawImage(image, 245, 164, 112, 66, 0, 0, 672, 396);
  g.drawImage(gl, gl.width / 2 - 56 * s, gl.height / 2 - 22 * s, 112 * s, 66 * s, 0, 396, 672, 396);
}
