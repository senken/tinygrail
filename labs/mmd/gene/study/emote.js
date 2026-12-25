import * as T from "three";

import { fitEyes, referenceSheet } from "./expression-fit.js";
const unit = (x) => Math.min(1, Math.max(0, x));
function controls(p, face, gaze) {
  const w = (k) => ((face[k] || 0) * p.strength) / 100;
  const weight = p.faceWeight / 100;
  const preset = (name) => (p.expression === name ? weight : 0);
  const laugh = unit(Math.max(preset("happy"), w("笑い")));
  const smile = unit(Math.max(laugh, preset("smile"), preset("wink"), p.mouthSmile / 100, w("ワ")));
  const close = Math.max(
    laugh,
    preset("closed"),
    preset("half") * 0.5,
    p["まばたき"] / 100,
    w("まばたき"),
    w("笑い"),
    w("じと目") * 0.7,
    p.blink ? unit(1 - Math.abs(p.phase - 86) * 0.32) : 0
  );
  const angry = Math.max(w("怒り"), w("真面目") * 0.7, w("怒り（総"));
  return {
    laugh,
    smile,
    close: p.testBlink ?? close,
    wink: p.testBlink != null ? 0 : Math.max(preset("wink"), p["ウィンク"] / 100),
    jaw: Math.max(p.jawOpen / 100, w("ワ"), w("えー"), w("あーれー")) * (1 - w("口締め")),
    brow: Math.max(w("上"), p["上"] / 100, w("にこり") * 0.38),
    slope: angry - w("困る"),
    wide: unit(Math.max(preset("wide"), w("びっくり"), w("驚き"), w("瞳小"))),
    frown: Math.max(w("∧"), w("む"), w("結び") * 0.7),
    blush: w("赤み"),
    x: gaze.x,
    y: gaze.y,
  };
}
function drawFace(c, img, v, eye, sheet) {
  const size = img.width / 512;
  c.setTransform(size, 0, 0, img.height / 512, 0, 0);
  c.drawImage(img, 0, 0, 512, 512);
  c.lineCap = "round";
  const skin = "#ffede8";
  for (const d of [-1, 1]) {
    const x = 256 + d * 72;
    const shut = (d > 0 ? v.left : v.right) ?? Math.max(v.close, d < 0 ? v.wink : 0);
    c.fillStyle = skin;
    if (v.brow || v.slope || v.wide) {
      c.fillRect(x - 65, 141, 130, 53);
      c.save();
      c.translate(x, 171 - 14 * Math.max(v.wide, v.brow) + 7 * v.slope);
      c.rotate(-d * v.slope * 0.42);
      if (v.wide) {
        // Register the apex to the neutral brow before increasing its arch.
        const height = 31 + 16 * v.wide;
        c.drawImage(sheet, d < 0 ? 100 : 355, 714, 173, 77, -53, -7 - height * 0.21, 106, height);
      } else
        c.drawImage(img, (x - 63) * size, 146 * size, 126 * size, 45 * size, -63, -25, 126, 45);
      c.restore();
    }
    if (shut || v.wide || v.x || v.y) eye(c, d > 0, unit(shut), v);
    if (v.blush) {
      const g = c.createRadialGradient(x, 305, 0, x, 305, 34);
      g.addColorStop(0, "rgba(255,104,120," + v.blush * 0.42 + ")");
      g.addColorStop(1, "rgba(255,127,151,0)");
      c.fillStyle = g;
      c.fillRect(x - 34, 271, 68, 68);
    }
  }
  const mouth = Math.max(v.laugh, v.wide);
  if (mouth && !v.frown) {
    c.fillStyle = skin;
    c.fillRect(226, 323, 60, 41);
    const round = v.wide >= v.laugh,
      w = 20 + (round ? 2 : 32) * mouth,
      h = 6 + (round ? 16 : 26) * mouth;
    const crop = round ? [298, 1054, 32, 32] : [906, 425, 70, 47];
    c.drawImage(sheet, ...crop, 256 - w / 2, 338 - h * 0.25, w, h);
  } else if (v.smile || v.jaw || v.frown) {
    c.fillStyle = skin;
    c.fillRect(226, 323, 60, 41);
    const r = 10 + v.smile * 8 + v.jaw * 4;
    c.strokeStyle = "#914655";
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(256 - r, 338);
    c.quadraticCurveTo(256, 338 + 13 * v.smile - 10 * v.frown - 7 * v.jaw, 256 + r, 338);
    if (v.jaw > 0.03) {
      c.quadraticCurveTo(256, 338 + 14 * v.smile + 36 * v.jaw, 256 - r, 338);
      const color = c.createLinearGradient(0, 338, 0, 338 + 18 * v.jaw);
      color.addColorStop(0, "#8c3445");
      color.addColorStop(1, "#ff9ba0");
      c.fillStyle = color;
      c.fill();
    }
    c.stroke();
  }
}

export async function expressions(face) {
  const sheet = await referenceSheet();
  const maps = new Map();
  for (const mat of [face.material].flat()) {
    const img = mat.map.image;
    if (!maps.has(img)) {
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const tex = new T.CanvasTexture(canvas);
      tex.flipY = false;
      tex.colorSpace = T.SRGBColorSpace;
      tex.anisotropy = 8;
      maps.set(img, { tex, eye: fitEyes(sheet, img) });
    }
    mat.map = maps.get(img).tex;
  }
  let last;
  return (p, face, gaze) => {
    const v = p.eyes
      ? { left: p.eyes[0], right: p.eyes[1], wide: 0, laugh: 0, x: 0, y: 0 }
      : controls(p, face, gaze);
    const key = Object.values(v)
      .map((x) => Math.round(x * 100))
      .join("/");
    if (key === last) return;
    last = key;
    for (const [img, { tex, eye }] of maps) {
      drawFace(tex.image.getContext("2d"), img, v, eye, sheet);
      tex.needsUpdate = true;
    }
  };
}
