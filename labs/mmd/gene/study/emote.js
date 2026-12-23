import * as T from "three";

const unit = (x) => Math.min(1, Math.max(0, x));
function controls(p, face, gaze) {
  const w = (k) => ((face[k] || 0) * p.strength) / 100;
  const joy = p.expression === "happy";
  const smile = Math.max(p.expression !== "rest" ? 1 : 0, p.mouthSmile / 100, w("笑い"), w("ワ"));
  const close = Math.max(
    joy ? 1 : 0,
    p["まばたき"] / 100,
    w("まばたき"),
    w("笑い"),
    w("じと目") * 0.7,
    p.blink ? unit(1 - Math.abs(p.phase - 86) * 0.32) : 0
  );
  const angry = Math.max(w("怒り"), w("真面目") * 0.7, w("怒り（総"));
  return {
    smile,
    close,
    wink: Math.max(p.expression === "wink" ? 1 : 0, p["ウィンク"] / 100),
    jaw: Math.max(p.jawOpen / 100, w("ワ"), w("えー"), w("あーれー")) * (1 - w("口締め")),
    brow: Math.max(w("上"), p["上"] / 100, w("にこり") * 0.38),
    slope: angry - w("困る"),
    wide: Math.max(w("びっくり"), w("驚き")),
    frown: Math.max(w("∧"), w("む"), w("結び") * 0.7),
    blush: w("赤み"),
    x: gaze.x,
    y: gaze.y,
  };
}
function drawFace(c, img, v) {
  const size = img.width / 512;
  c.setTransform(size, 0, 0, img.height / 512, 0, 0);
  c.drawImage(img, 0, 0, 512, 512);
  c.lineCap = "round";
  const skin = "#ffede8";
  for (const d of [-1, 1]) {
    const x = 256 + d * 72;
    const shut = Math.max(v.close, d < 0 ? v.wink : 0);
    c.fillStyle = skin;
    if (v.brow || v.slope) {
      c.fillRect(x - 65, 141, 130, 53);
      c.save();
      c.translate(x, 171 - 14 * v.brow + 7 * v.slope);
      c.rotate(-d * v.slope * 0.42);
      c.drawImage(img, (x - 63) * size, 146 * size, 126 * size, 45 * size, -63, -25, 126, 45);
      c.restore();
    }
    if (shut || v.wide || v.x || v.y) {
      c.fillRect(x - 69, 197, 138, 96);
      if (shut < 0.96) {
        const h = (1 - shut) * (1 + v.wide * 0.1);
        c.save();
        c.translate(x, 249 + 6 * shut);
        c.scale(1, h);
        c.drawImage(img, (x - 69) * size, 197 * size, 138 * size, 94 * size, -69, -52, 138, 94);
        if (v.x || v.y || v.wide || shut > 0.03) {
          // Reproject only the iris, keeping the lashes in place.
          const cx = -d * 2;
          c.beginPath();
          c.ellipse(cx, 11, 30, 30, 0, 0, 2 * Math.PI);
          c.clip();
          c.fillStyle = "#fffaff";
          c.fillRect(-36, -20, 72, 62);
          c.translate(cx + v.x * 6, 11 - v.y * 4);
          c.scale(1 - v.wide * 0.22, Math.min(2.8, 1 / h) * (1 - v.wide * 0.1));
          c.drawImage(img, (x - 28) * size, 230 * size, 56 * size, 60 * size, -28, -30, 56, 60);
        }
        c.restore();
      }
      if (shut > 0.58) {
        c.save();
        c.globalAlpha = unit((shut - 0.58) / 0.32);
        c.strokeStyle = "#291e37";
        c.lineWidth = 6;
        c.beginPath();
        c.moveTo(x - d * 38, 255);
        c.quadraticCurveTo(x, 268 - 38 * v.smile, x + d * 43, 251);
        c.stroke();
        c.lineWidth = 3.4;
        for (const k of [0, 1]) {
          c.beginPath();
          c.moveTo(x + d * (31 + 8 * k), 252);
          c.lineTo(x + d * (41 + 9 * k), 244 + k * 2);
          c.stroke();
        }
        c.restore();
      }
    }
    if (v.blush) {
      const g = c.createRadialGradient(x, 305, 0, x, 305, 34);
      g.addColorStop(0, "rgba(255,104,120," + v.blush * 0.42 + ")");
      g.addColorStop(1, "rgba(255,127,151,0)");
      c.fillStyle = g;
      c.fillRect(x - 34, 271, 68, 68);
    }
  }
  if (v.smile || v.jaw || v.frown) {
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

export function expressions(face) {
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
      maps.set(img, tex);
    }
    mat.map = maps.get(img);
  }
  let last;
  return (p, face, gaze) => {
    const v = controls(p, face, gaze);
    const key = Object.values(v)
      .map((x) => Math.round(x * 100))
      .join("/");
    if (key === last) return;
    last = key;
    for (const [img, tex] of maps) {
      drawFace(tex.image.getContext("2d"), img, v);
      tex.needsUpdate = true;
    }
  };
}
