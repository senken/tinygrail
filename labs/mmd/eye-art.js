import { traceSpot } from "./eye-trace.js";
const $ = (id) => document.getElementById(id);
const rad = (a) => (a * Math.PI) / 180;
const clamp = (x) => Math.max(0, Math.min(1, x));
const names = {
  brow: "眉毛",
  fold: "上睑褶线",
  white: "眼白",
  iris: "虹膜",
  glow: "底部透光",
  shade: "上睑阴影",
  pupil: "瞳孔",
  light: "主高光",
  glint: "副高光",
  spark: "边缘反光",
  lash: "上睫毛",
  corner: "眼尾",
  middleTip: "补绘 · 中间睫毛",
  outerTip: "补绘 · 眼角睫毛",
  lower: "下睫毛",
  line: "下眼线",
  blink: "闭眼线",
};
const inks = ["#754339", "#120d19", "#060818", "#1c1020", "#421826"];
const linear = (coords, colors) => ({ coords, colors });
const radial = (x, y, r, colors) => ({ coords: [x, y, r], colors });
const part = (d, fill, opacity = 1) => ({ d, fill, opacity });
const circle = (x, y, w, h) =>
  `M${x - w} ${y} C${x - w} ${y - h * 1.333} ${x + w} ${y - h * 1.333} ${x + w} ${y} C${x + w} ${y + h * 1.333} ${x - w} ${y + h * 1.333} ${x - w} ${y} Z`;
// Whale sheet: pen paths in outward-facing coordinates relative to the eye
// centre. Light and iris layers use image axes to preserve the lighting.
export function build(s, i) {
  const spot = (j, r) => traceSpot((s.rebuilt || s.maps)[j + 1], s.spots[j], r);
  const lash = i
    ? "M-16.5 -7.8 C-14 -12 -12 -15 -8 -16.7 C-4 -16.5 -2 -18.1 3 -17.4 C7 -17 9 -16.2 12 -16.7 L11.6 -18.5 Q13.5 -17.6 13 -15 C15 -14.5 16 -14 18.5 -11 L17 -5.2 C13 -9.6 8 -11.9 3 -12 C-5 -13 -11.4 -10.8 -16.5 -7.8 Z"
    : "M-15.7 -8.3 Q-13 -14 -9 -15.2 C-6 -17.4 1 -18.3 6 -17 Q10 -16 12 -16.5 L14 -18.8 Q13.8 -17 13.5 -15 Q16 -14 18.5 -11 L17 -5.2 C11 -11.3 4 -12.9 -2 -12.1 Q-11 -12 -15.7 -8.3 Z";
  const corner = i
    ? "M15.6 -13 Q18 -12.7 20.2 -9.2 L21.4 -10.4 Q21.2 -8.1 24 -7.2 C21 -6 20.3 -1 16.2 4.6 Q18.1 -1.1 17.2 -4.5 L15.2 -7 Z"
    : "M15.5 -13 Q18 -12.5 20.1 -9.4 L21 -10.6 Q21 -8.5 24.2 -7 C21.4 -6.5 20.2 -.2 15.4 3.8 Q17.7 -.7 17 -4.6 L15 -7 Z";
  const glow = spot(1, 1.6);
  return {
    brow: [part("M-12 0 C-6 -3 4 -1.7 12 4 Q-1 -1.6 -12 0 Z", "#261a32")],
    fold: [
      part(
        "M-7 1.4 C-5 -.9 1 -2 7 .7 Q1 -.25 -7 1.4 Z",
        linear([-7, 0, 7, 0], ["#daaf99", "#995f4b", "#f1ccbb"]),
        0.72
      ),
    ],
    white: [
      part(
        i
          ? "M-16 -8 C-10 -16 12 -17 18 -5 C17 5 11 12 5 13 Q-7 14 -12 9 Q-17 3 -16 -8 Z"
          : "M-16 -8 C-11 -16 10 -18 18 -5 C16 6 11 12 5 13 Q-8 14 -12 9 Q-17 3 -16 -8 Z",
        "#fffefd"
      ),
    ],
    iris: [
      part(
        "M0 -17 C-9 -17 -12 -9 -11 1 C-10 11 -6 17 0 17 C8 17 11 9 11.3 0 C11.4 -10 8 -17 0 -17 Z",
        linear([0, -13, 0, 14], ["#090b29", "#14204b", "#11295e", "#346092", "#7c80a2"])
      ),
      part(
        "M0 -15 C-8 -15 -10.5 -9 -9.8 1 Q-9.5 15 0 17 Q10 15 10 0 Q10.4 -15 0 -15 Z",
        linear([0, -12, 0, 13], ["#111846", "#33418b", "#243e84", "#498de4", "#73bcf6", "#c6d8ed"])
      ),
      part(
        "M-9 4 Q-5 -3 0 1 Q6 -2 9 4 Q7 14 0 15 Q-7 14 -9 4 Z",
        radial(0, 8, 10, ["#aceaff", "#6084ef00"]),
        0.68
      ),
      part(circle(-5, -7, 3, 4), radial(-5, -7, 3, ["#8eaffc", "#4b70dc00"]), 0.43),
    ],
    glow: [
      part(
        circle(0, 10, 6.8, 5.4),
        radial(0, 10, 6.2, ["#ffffef", "#fffde9", "#c3f1ff88", "#c0ffff00"])
      ),
    ],
    shade: [
      part("M-28 -22 L28 -22 L28 3 L-28 3 Z", linear([0, -13, 0, -2], ["#302142", "#39284b00"])),
    ],
    pupil: [part(spot(0, 2.2), linear([0, -3, 0, 3], ["#1c2355", "#031533", "#071b48"]))],
    light: [
      part(circle(0, 0, 3.3, 3.3), radial(0, 0, 3.3, ["#d8eaff", "#8fb6ff00"]), 0.7),
      part(glow, "#f2faff", 0.96),
    ],
    glint: [part(spot(2, 1.1), "#a8bdff", 0.74)],
    spark: [part("M-1.8 .1 Q-.3 -1 1.6 -.3 Q.5 .7 -1.8 .1 Z", "#ecfdff", 0.92)],
    lash: [part(lash, linear([-16, 0, 20, 0], inks))],
    corner: [part(corner, linear([15, -10, 20, 3], ["#251024", "#441522", "#602b32"]))],
    // Inferred pen strokes. The origin sits inside the dark band, so the
    // attachment remains on the lid when the user rotates or scales a tip.
    middleTip: [
      part(
        i
          ? "M-2.8 -1.5 Q.7 -2.1 2.5 -5.5 Q2 -1.4 .9 1.3 Z"
          : "M-2.8 -1.5 Q.7 -1.6 2.6 -5.2 Q2 -1.4 .9 1.3 Z",
        linear([0, -6, 0, 0], ["#170d1b", "#321324"])
      ),
    ],
    outerTip: [
      part(
        i
          ? "M-1.8 -1.4 Q1.6 -.4 5.1 -2.3 Q3.5 .6 -.6 1.7 Z"
          : "M-1.8 -1.4 Q2 -.3 5.1 -2.1 Q3 .9 -.6 1.7 Z",
        linear([0, 0, 6, -2], ["#401727", "#281124"])
      ),
    ],
    lower: [part("M0 0 Q2 .7 4 4 Q1 1.8 0 0 Z", "#643238")],
    line: [part("M-8 -.6 Q-1 .8 9 -.5 Q1 1.8 -8 -.6 Z", "#934550", 0.52)],
    blink: [part("M-16 0 Q0 10 21 -1 Q1 14 -16 0 Z", "#1c1121")],
  };
}
const token = /[MLQCZ]|[-+]?(?:\d*\.)?\d+(?:e[-+]?\d+)?/gi;
function pathFor(d, warp) {
  if (!warp) return new Path2D(d);
  let x;
  return new Path2D(
    d.replace(token, (t) => {
      if (/^[MLQCZ]$/.test(t)) return t;
      if (x === undefined) {
        x = +t;
        return "";
      }
      const p = warp(x, +t);
      x = undefined;
      return " " + p.join(" ") + " ";
    })
  );
}
function paint(c, items, warp) {
  const combined = new Path2D();
  for (const { d, fill, opacity } of items) {
    const shape = pathFor(d, warp);
    combined.addPath(shape);
    c.save();
    c.globalAlpha *= opacity;
    if (typeof fill === "string") c.fillStyle = fill;
    else {
      const { coords: p, colors } = fill;
      const g =
        p.length === 3 ? c.createRadialGradient(p[0], p[1], 0, ...p) : c.createLinearGradient(...p);
      colors.forEach((color, j) => g.addColorStop(j / (colors.length - 1), color));
      c.fillStyle = g;
    }
    c.fill(shape);
    c.restore();
  }
  return combined;
}

// This is the only bridge from the parameter editor to the artwork.
// Each shape stays in its own local frame, including during refits.
export function drawArt(
  c,
  art,
  e,
  side,
  { bx, by, inner, outer, top, bottom, iy, oy, cx, cy, iris, closed, lashOnly }
) {
  const w = Math.max(10, outer - inner - 4),
    origin = inner + 2 + 0.48 * w;
  const y = top + 16 - e.lid;
  const lid = (x, v) => {
    const a = clamp(-x / 16),
      b = clamp(x / 18);
    return [x, v + a * (iy - 209 - e.inner) + b * (oy - 204 - e.outer)];
  };
  function layer(name, x, y, angle = 0, sx = 1, sy = 1, warp) {
    if (!sx || !sy) return;
    c.save();
    c.translate(x, y);
    c.rotate(rad(angle));
    c.scale(sx, sy);
    paint(c, art[name], warp);
    c.restore();
  }
  if (!lashOnly)
    layer("brow", bx + e.bx, by - e.by, e.browAngle, 1, e.bw, (x, v) => [
      x,
      v - e.arch * (1 - Math.abs(x) / 12),
    ]);
  c.save();
  c.translate(origin, y);
  c.scale(w / 35, 1);
  if (closed) {
    layer("blink", 0, bottom - y - 6 + e.white, 0, 1, e.lash / 5.8);
    c.restore();
    return;
  }
  if (lashOnly) c.clearRect(-200, -200, 400, 400);
  else {
    c.save();
    const opening = paint(c, art.white, (x, v) => {
      const down = clamp((v + 7) / 19);
      return lid(
        x + clamp(-x / 14) * e.whiteIn - clamp(x / 15) * e.whiteOut,
        v +
          down * (bottom - y - 11 + e.white) -
          e.whiteLift * clamp(v / 8) * clamp(Math.abs(x) / 12)
      );
    });
    c.clip(opening);
    c.save();
    c.scale(35 / w, 1);
    c.translate(cx - origin + e.ix, cy - y + e.iy);
    c.rotate(rad(e.irisAngle));
    const size = 1 + (iris + 27) * 0.011;
    c.scale(size * side, size);
    c.save();
    c.scale(e.rx / 11.3, e.ry / 17);
    const edge = art.base ? new Path2D() : paint(c, art.iris);
    if (art.base) {
      const { image, iris } = art.base;
      c.save();
      c.scale(11.3 / iris.rx, 17 / iris.ry);
      c.drawImage(image, -24 - iris.x, -24 - iris.y, 48, 48);
      c.restore();
      edge.ellipse(0, 0, 11.3, 17, 0, 0, Math.PI * 2);
    }
    c.clip(edge);
    if (e.rim !== 1.3) {
      c.strokeStyle = e.rim > 1.3 ? "#0b194abe" : "#75acf3a0";
      c.lineWidth = 2 * Math.abs(e.rim - 1.3);
      c.stroke(edge);
    }

    c.save();
    c.globalAlpha = art.base ? Math.max(0, e.glow - 0.75) : e.glow;
    paint(c, art.glow);
    c.restore();
    c.scale(11.3 / e.rx, 17 / e.ry);
    c.save();
    c.filter = `blur(${Math.abs(c.getTransform().d) * 0.32}px)`;
    layer("pupil", e.px, e.py, e.pupilAngle, e.pw / 2, e.ph / 2.6, (x, v) => [
      x * (1 - e.shape * clamp(Math.abs(v) / 3) * 0.7),
      v,
    ]);
    layer("light", e.hx, e.hy, e.lightAngle, e.hr / 1.6, e.hr / 1.6);
    layer("glint", e.sx, e.sy, e.lightAngle, e.sr / 0.9, e.sr / 0.9);
    c.restore();
    c.restore();
    for (const s of [-1, 1]) layer("spark", e.rx * s * 0.91, e.ry * 0.35, 0, e.spark, e.spark);
    c.restore();
    c.globalAlpha = e.shadow;
    paint(c, art.shade);
    c.restore();
    c.save();
    c.filter = `blur(${Math.abs(c.getTransform().d) * 0.26}px)`;
    layer("fold", -7 + e.foldX, -17.5 - e.fold, e.foldAngle, e.foldLength / 14, 1, (x, v) => [
      x,
      v + (e.foldArc - 1) * ((x * x) / 49 - 0.5),
    ]);
    c.restore();
    layer("line", 0, bottom - y + 2 + e.white, 0, 1, e.ink * 2);
    for (const j of [0, 1])
      layer("lower", 12 + j * 1.8, bottom - y - 1 - j + e.white, 0, e.lower / 4, e.lower / 4);
  }
  c.rotate(rad(e.lashAngle));
  c.filter = `blur(${Math.abs(c.getTransform().d) * 0.27}px)`;
  function warp(x, v) {
    const outer = clamp((x - 9) / 8),
      inner = clamp(-x / 14);
    const mid = -15 + 0.017 * x * x;
    const weight = (e.lash / 5.8) * (1 - inner * e.innerThin) * (1 + outer * (e.join - 1));
    const spike = clamp((x - 9) / 3) * clamp((-v - 16) / 2);
    const end = clamp((v + 5) / 9) * outer;
    return lid(
      x + clamp((x - 18) / 6) * (e.wing - 4) - end * (e.taper - 0.45) * 3,
      v +
        (v - mid) * (weight - 1) * (1 - end) -
        e.crest * clamp(1 - (x * x) / 200) +
        outer * e.sweep +
        end * (e.tail - 4) -
        spike * (e.tip - 2.6)
    );
  }
  if (art.repair) {
    const middle = warp(20.1, -8.8),
      outer = warp(22, -6.7);
    layer("middleTip", ...middle, e.middleAngle, e.middleScale, e.middleScale);
    layer("outerTip", ...outer, e.outerAngle, e.outerScale, e.outerScale);
  }
  paint(c, art.lash, warp);
  paint(c, art.corner, warp);
  c.restore();
}

const keys = Object.keys(names);
const inferred = ["middleTip", "outerTip"];
const legacyKeys = keys.filter((k) => !inferred.includes(k));
const color = (s) => typeof s === "string" && /^#[a-f0-9]{6}([a-f0-9]{2})?$/i.test(s);
function valid(items) {
  return (
    Array.isArray(items) &&
    items.length > 0 &&
    items.length <= 32 &&
    items.every(({ d, fill, opacity }) => {
      if (
        typeof d !== "string" ||
        d.length > 8000 ||
        !d.startsWith("M") ||
        d.replace(token, "").replace(/[ ,\n\t\r]/g, "") ||
        !(Number.isFinite(opacity) && opacity >= 0 && opacity <= 1)
      )
        return false;
      let count = 0;
      for (const t of d.match(token)) {
        if (/^[MLQCZ]$/.test(t)) {
          if (count) return false;
          count = { M: 2, L: 2, Q: 4, C: 6, Z: 0 }[t];
        } else if (!count-- || !(Math.abs(+t) <= 100)) return false;
      }
      if (count) return false;
      return (
        color(fill) ||
        (Array.isArray(fill?.coords) &&
          [3, 4].includes(fill.coords.length) &&
          fill.coords.every((n) => Math.abs(n) <= 100 && Number.isFinite(n)) &&
          (fill.coords.length === 4 || fill.coords[2] > 0) &&
          Array.isArray(fill.colors) &&
          fill.colors.length >= 2 &&
          fill.colors.length <= 32 &&
          fill.colors.every(color))
      );
    })
  );
}
function svg(items) {
  const paths = items.map(({ d, fill, opacity }, j) => {
    let def = "";
    if (!color(fill)) {
      const { coords: p, colors } = fill;
      const tag = p.length === 3 ? "radialGradient" : "linearGradient";
      const attrs = (p.length === 3 ? ["cx", "cy", "r"] : ["x1", "y1", "x2", "y2"])
        .map((k, i) => k + '="' + p[i] + '"')
        .join(" ");
      def =
        "<defs><" +
        tag +
        ' id="g' +
        j +
        '" gradientUnits="userSpaceOnUse" ' +
        attrs +
        ">" +
        colors
          .map((v, i) => '<stop offset="' + i / (colors.length - 1) + '" stop-color="' + v + '"/>')
          .join("") +
        "</" +
        tag +
        "></defs>";
      fill = "url(#g" + j + ")";
    }
    return def + '<path d="' + d + '" fill="' + fill + '" opacity="' + opacity + '"/>';
  });
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-26 -26 52 52" width="520" height="520">' +
    paths.join("\n") +
    "</svg>"
  );
}
// Convert a deliberately small SVG subset to inert geometry. Never attach uploaded markup.
function parse(text) {
  if (/<!DOCTYPE/i.test(text)) throw Error();
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  if (
    doc.documentElement.localName !== "svg" ||
    doc.querySelector("parsererror,[transform],style,script,image,use,g")
  )
    throw Error();
  const items = Array.from(doc.documentElement.children)
    .filter((n) => n.localName !== "defs")
    .map((n) => {
      if (n.localName !== "path") throw Error();
      let fill = n.getAttribute("fill");
      const id = fill?.match(/^url\(#([\w-]+)\)$/);
      if (id) {
        const grad = doc.getElementById(id[1]);
        if (
          !["linearGradient", "radialGradient"].includes(grad?.localName) ||
          grad.getAttribute("gradientUnits") !== "userSpaceOnUse"
        )
          throw Error();
        if (
          !Array.from(grad.children).every(
            (s, i) =>
              s.localName === "stop" &&
              Number(s.getAttribute("offset")) === i / (grad.children.length - 1)
          )
        )
          throw Error();
        const keys =
          grad.localName === "linearGradient" ? ["x1", "y1", "x2", "y2"] : ["cx", "cy", "r"];
        fill = {
          coords: keys.map((k) => Number(grad.getAttribute(k))),
          colors: Array.from(grad.children, (s) => s.getAttribute("stop-color")),
        };
      }
      return { d: n.getAttribute("d"), fill, opacity: Number(n.getAttribute("opacity") ?? 1) };
    });
  if (!valid(items)) throw Error();
  return items;
}
export function artEditor(update) {
  let sources,
    edits = [{}, {}];
  const index = () => Number($("artSide").selectedIndex);
  const key = () => $("artLayer").value;
  for (const [id, name] of Object.entries(names)) $("artLayer").add(new Option(name, id));
  function refresh() {
    $("repairOption").hidden = !$("art").checked;
    $("artTools").hidden = !$("art").checked;
    $("rasterOption").hidden = !$("art").checked || !sources?.[0].rebuilt;
    if (!sources) return;
    for (const [i, s] of sources.entries())
      s.art = $("art").checked
        ? {
            ...s.original,
            ...edits[i],
            repair: $("repair").checked,
            base:
              $("rasterBase").checked && s.rebuilt ? { image: s.rebuilt[0], iris: s.iris } : null,
          }
        : null;
    if (!$("art").checked) return;
    const items = sources[index()].art[key()];
    const g = $("artCanvas").getContext("2d");
    g.resetTransform();
    g.clearRect(0, 0, 520, 260);
    const numbers = items.flatMap((p) => p.d.match(token).map(Number).filter(Number.isFinite));
    const xs = numbers.filter((_, j) => !(j % 2)),
      ys = numbers.filter((_, j) => j % 2);
    const scale = Math.min(
      460 / Math.max(1, Math.max(...xs) - Math.min(...xs)),
      214 / Math.max(1, Math.max(...ys) - Math.min(...ys))
    );
    g.translate(260, 130);
    g.scale(scale, scale);
    g.translate(-(Math.min(...xs) + Math.max(...xs)) / 2, -(Math.min(...ys) + Math.max(...ys)) / 2);
    paint(g, items);
    $("artInfo").textContent =
      (edits[index()][key()]
        ? "已替换"
        : inferred.includes(key())
          ? "遮挡推断"
          : ["pupil", "light", "glint"].includes(key())
            ? "蒙版追踪"
            : "参照原稿绘制") +
      " · " +
      items.length +
      " 条路径 · 局部坐标";
  }
  $("artSide").onchange = $("artLayer").onchange = refresh;
  $("artExport").onclick = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([svg(sources[index()].art[key()])], { type: "image/svg+xml" })
    );
    a.download = (index() ? "right-" : "left-") + key() + ".svg";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $("artImport").onclick = () => $("artFile").click();
  $("artFile").onchange = async (event) => {
    const file = event.target.files[0],
      i = index(),
      k = key();
    event.target.value = "";
    if (!file) return;
    try {
      if (file.size > 200000) throw Error();
      edits[i][k] = parse(await file.text());
      if (k === "iris") $("rasterBase").checked = false;
      refresh();
      update();
    } catch {
      $("artInfo").textContent = "无法读取，请按导出的 SVG 路径格式编辑。";
    }
  };
  $("artReset").onclick = () => {
    delete edits[index()][key()];
    refresh();
    update();
  };
  $("repair").onchange = $("rasterBase").onchange = () => {
    refresh();
    update();
  };
  $("exportPack").onclick = () => {
    const pack = {
      format: "whale-eye-art/2",
      repair: $("repair").checked,
      raster: $("rasterBase").checked,
      sides: sources.map((s, i) => ({ ...s.original, ...edits[i] })),
    };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(pack, null, 2)], { type: "application/json" })
    );
    a.download = "whale-eye-art.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $("importPack").onclick = () => $("packFile").click();
  $("packFile").onchange = async (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    try {
      if (file.size > 1500000) throw Error();
      const pack = JSON.parse(await file.text());
      const old = pack.format === "whale-eye-art/1",
        expected = old ? legacyKeys : keys;
      if (
        (!old &&
          (pack.format !== "whale-eye-art/2" ||
            typeof pack.repair !== "boolean" ||
            typeof pack.raster !== "boolean")) ||
        !Array.isArray(pack.sides) ||
        pack.sides.length !== 2 ||
        !pack.sides.every(
          (s) => Object.keys(s).length === expected.length && expected.every((k) => valid(s[k]))
        )
      )
        throw Error();
      edits = pack.sides;
      $("repair").checked = !old && pack.repair;
      $("rasterBase").checked = !old && pack.raster && !!sources?.[0]?.rebuilt;
      refresh();
      update();
    } catch {
      $("artInfo").textContent = "无效的双眼贴图包。";
    }
  };
  return {
    refresh,
    scan(src) {
      sources = src;
      src.forEach((s, i) => (s.original = build(s, i)));
      refresh();
    },
    save: () => ({
      enabled: $("art").checked,
      raster: $("rasterBase").checked,
      repair: $("repair").checked,
      edits,
    }),
    valid: (d, version) =>
      (version < 7 || typeof d?.repair === "boolean") &&
      typeof d?.raster === "boolean" &&
      typeof d?.enabled === "boolean" &&
      Array.isArray(d.edits) &&
      d.edits.length === 2 &&
      d.edits.every(
        (side) => side && Object.entries(side).every(([k, v]) => keys.includes(k) && valid(v))
      ),
    reset(d) {
      $("rasterBase").checked = d ? !!d.raster : !!sources?.[0]?.rebuilt;
      $("repair").checked = d ? !!d.repair : true;
      edits = d?.edits || [{}, {}];
      $("art").checked = d?.enabled ?? true;
      refresh();
    },
  };
}
