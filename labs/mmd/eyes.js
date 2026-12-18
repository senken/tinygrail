import * as T from "three";
const $ = (id) => document.getElementById(id);
const groups = {
  眉形与上眼皮: [
    ["bx", "眉横移", -8, 8],
    ["by", "眉高", -8, 8],
    ["arch", "眉弧", -5, 6],
    ["bw", "眉粗", 0, 3, 1],
    ["fold", "褶线距离", 0, 8, 3],
    ["lid", "上睑弧度", -5, 6],
  ],
  "眼角、眼白与睫毛": [
    ["inner", "内角高度", -5, 5],
    ["outer", "外角高度", -6, 6],
    ["white", "下睑开度", -6, 5],
    ["shadow", "眼白阴影", 0, 1, 0.55],
    ["lash", "上睫毛厚", 0.4, 8, 5.8],
    ["tip", "上睫毛长", 0, 7, 2.6],
    ["wing", "眼尾长度", 0, 9, 4],
    ["lower", "下睫毛长", 0, 8, 0.4],
    ["ink", "下眼线", 0, 2, 0.2],
  ],
  虹膜与瞳孔: [
    ["ix", "虹膜横移", -7, 7],
    ["iy", "虹膜纵移", -8, 8],
    ["rx", "虹膜半宽", 5, 16, 11.3],
    ["ry", "虹膜半高", 6, 20, 13.5],
    ["rim", "外环厚度", 0, 3, 1.3],
    ["px", "瞳孔横移", -4, 4],
    ["py", "瞳孔纵移", -5, 5],
    ["pw", "瞳孔半宽", 0, 6, 2],
    ["ph", "瞳孔半高", 0, 8, 2.6],
    ["shape", "瞳孔尖度", 0, 1],
    ["glow", "底部透光", 0, 1, 0.85],
  ],
  主高光与反光: [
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
const fresh = () => Object.fromEntries(fields.map(([k, , , , v = 0]) => [k, v]));
const canvas = document.createElement("canvas");
canvas.width = 1120;
canvas.height = 800;
const c = canvas.getContext("2d");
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
  let eyes = [fresh(), fresh()];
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
  $("which").onchange = sync;
  $("clearEye").onclick = () => edit((e) => Object.assign(e, fresh()));
  return {
    save: () => ({ enabled: $("layered").checked, eyes }),
    valid: (d) =>
      typeof d?.enabled === "boolean" &&
      Array.isArray(d.eyes) &&
      d.eyes.length === 2 &&
      d.eyes.every((e) =>
        fields.every(([k, , l, h]) => Number.isFinite(e?.[k]) && e[k] >= l && e[k] <= h)
      ),
    reset(d) {
      eyes = d?.eyes || [fresh(), fresh()];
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
      eyes.forEach((e, i) => drawEye(e, points, i, iris, closed));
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
    c.globalAlpha = alpha;
    haze(x, y, r * 1.9, r * 1.9, "#d4f5ffff");
    oval(x, y, r, r * 0.98, "#f4ffff");
  }
  c.restore();
  for (const s of [-1, 1]) oval(w * s * 0.91, h * 0.4, e.spark, e.spark * 0.82, "#e5fbff");
}
function drawEye(e, pts, i, iris, closed) {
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
  c.save();
  c.translate(bx + e.bx, by - e.by);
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
  const arc = `M0 ${l} C${w * 0.17} ${y - 1.5} ${w * 0.79} ${y - 1.3} ${w} ${r}`;
  const opening = new Path2D(
    arc + ` C${w - 1} ${b - 4} ${w * 0.72} ${b} ${w * 0.48} ${b} Q0 ${b} 0 ${l}`
  );
  c.save();
  c.clip(opening);
  c.fillStyle = "#fffefd";
  c.fillRect(-10, 130, 110, 140);
  c.save();
  c.translate(cx - inner - 2 + e.ix, cy + e.iy);
  const size = 1 + (iris + 27) * 0.011;
  c.scale(size, size);
  drawIris(e, side);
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
  fill(`M2 ${a + 1} q6 -3 14 0 q-7 -1 -14 0`, "#aa6b5577");
  const ink = c.createLinearGradient(0, 0, w, 0);
  ink.addColorStop(0, "#6e3833");
  ink.addColorStop(0.27, "#0f0a18");
  ink.addColorStop(0.78, "#0e0914");
  ink.addColorStop(1, "#421a25");
  fill(
    arc +
      ` Q${w + 1} ${r + 3} ${w - 2} ${r + 9} L${w + e.wing} ${r} Q${w + 1} ${r} ${w + 1} ${r - t * 0.85} L${w} ${r - t * 0.62} C${w * 0.82} ${y - t - 1.1} ${w * 0.16} ${y - t - 1.1} 0 ${l}`,
    ink
  );
  fill(`M${w * 0.74} ${y - 1} l${e.tip} ${-e.tip * 2} l-.6 ${e.tip * 2}Z`, ink);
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
