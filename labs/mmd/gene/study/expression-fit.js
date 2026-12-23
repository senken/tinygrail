// Landmark traces in the original 627px tiles, outer to inner corner.
// Each trace follows the underside of the lash, including the outer wing.
// The second curve is its registered position on the 512-unit face UV.
const keys = [
  [
    93,
    259,
    [307, 323, 328, 331, 333, 332, 328, 321, 308],
    [258, 267, 271, 274, 275, 274, 271, 266, 258],
  ],
  [
    92,
    260,
    [307, 324, 313, 302, 295, 292, 292, 297, 314],
    [262, 269, 261, 254, 249, 247, 247, 251, 261],
  ],
  [
    94,
    262,
    [273, 294, 275, 255, 247, 244, 244, 249, 267],
    [244, 259, 247, 232, 226, 224, 224, 228, 242],
  ],
  [
    89,
    259,
    [292, 309, 321, 301, 299, 299, 300, 300, 296],
    [253, 264, 271, 260, 259, 259, 259, 259, 256],
  ],
  [
    119,
    223,
    [246, 255, 269, 242, 234, 231, 232, 235, 244],
    [246, 255, 269, 242, 234, 231, 232, 235, 244],
  ],
];
const clamp = (t) => Math.max(0, Math.min(1, t));
const mix = (a, b, t) => a + (b - a) * t;
function curve(points, t) {
  const f = clamp(t) * (points.length - 1),
    i = Math.min(points.length - 2, Math.floor(f)),
    u = f - i;
  const a = points[i],
    b = points[i + 1],
    m = (b - (points[i - 1] ?? a)) / 2,
    n = ((points[i + 2] ?? b) - a) / 2;
  return mix(a, b, u * u * (3 - 2 * u)) + u * (1 - u) * ((1 - u) * m - u * n);
}
function surface(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c.getContext("2d", { willReadFrequently: true });
}
// Upper fold landmarks, sampled separately so the crease can travel
// more slowly than the lid without leaving a second line during a blink.
const folds = [
  [145, 260, 260, 235],
  [135, 255, 248, 219],
  [151, 254, 209, 203],
  [152, 251, 244, 228],
  [151, 219, 211, 211],
];
const W = 208,
  H = 100;
function extract(image, k, right) {
  const [left, end, trace, target] = keys[k],
    size = k === 4 ? 512 : 627;
  const c = surface(size, size);
  if (right) {
    c.translate(size, 0);
    c.scale(-1, 1);
  }
  if (k === 4) c.drawImage(image, 0, 0, size, size);
  else c.drawImage(image, (k % 2) * size, Math.floor(k / 2) * size, size, size, 0, 0, size, size);
  const pixels = c.getImageData(0, 0, size, size).data;
  const strip = new Uint8ClampedArray(W * H * 4),
    edge = [];
  const [start, finish, y1, foldY] = folds[k];
  const fold = surface(140, 44);
  const ink = fold.createImageData(140, 44);
  for (let x = 0; x < 140; x++) {
    const t = x / 139,
      sx = Math.round(mix(start, finish, t)),
      sy = y1;
    for (let y = 0; y < 44; y++) {
      const at = (Math.round(sy + (y - 22) * (k === 4 ? 0.5 : 0.8)) * size + sx) * 4;
      const r = pixels[at],
        g = pixels[at + 1],
        b = pixels[at + 2];
      ink.data.set(
        [r, g, b, 255 * clamp((r - g - 18) / 22) * clamp((g - 50) / 35)],
        (y * 140 + x) * 4
      );
    }
  }
  fold.putImageData(ink, 0, 0);
  // Flatten the lash line so blending two frames never draws two eyelids.
  for (let x = 0; x < W; x++) {
    const t = (x + 0.5) / W,
      sx = Math.round(mix(left, end, t)),
      sy = curve(trace, t);
    edge.push(curve(target, t));
    for (let y = 0; y < H; y++) {
      const offset = (y - H + 1) * 0.5 * (k === 4 ? 1 : 1.6);
      const at = (Math.round(sy + offset) * size + sx) * 4,
        dst = (y * W + x) * 4;
      const r = pixels[at],
        g = pixels[at + 1],
        b = pixels[at + 2];
      // Reject sclera and blue iris just below the ink. The warm crease is painted separately.
      const alpha =
        clamp((140 - g) / 55) *
        clamp((g - r + 42) / 20) *
        clamp((78 + g - b) / 30) *
        clamp((H - y) / 3);
      strip.set([r, g, b, 255 * alpha], dst);
    }
  }
  return { strip, edge, fold: fold.canvas, foldY };
}
export async function referenceSheet() {
  const img = new Image();
  img.src = new URL("./expression-keys.png", import.meta.url).href;
  await img.decode();
  return img;
}
export function fitEyes(sheet, base) {
  const sides = [false, true].map((right) =>
    keys.map((_, i) => extract(i === 4 ? base : sheet, i, right))
  );
  const out = surface(W, 240),
    frame = out.createImageData(W, 240);
  return function eye(c, right, shut, v) {
    const wide = v.wide;
    const half = 1 - Math.abs(2 * shut - 1),
      closed = Math.max(0, 2 * shut - 1),
      open = 1 - half - closed;
    const weights = [
      closed * (1 - v.laugh),
      closed * v.laugh,
      open * wide,
      half,
      open * (1 - wide),
    ];
    const parts = sides[+right],
      data = frame.data;
    data.fill(0);
    const top = [];
    for (let x = 0; x < W; x++) {
      let edge = 0;
      for (let k = 0; k < 5; k++) edge += weights[k] * parts[k].edge[x];
      top.push(edge);
      const row = Math.round((edge - 170) * 2) - H;
      for (let y = Math.max(0, -row); y < H; y++) {
        const src = (y * W + x) * 4,
          dst = src + row * W * 4;
        let r = 0,
          g = 0,
          b = 0,
          a = 0;
        for (let k = 0; k < 5; k++) {
          if (!weights[k]) continue;
          const p = parts[k].strip,
            w = p[src + 3] * weights[k];
          a += w;
          r += w * p[src];
          g += w * p[src + 1];
          b += w * p[src + 2];
        }
        if (a) {
          data[dst] = r / a;
          data[dst + 1] = g / a;
          data[dst + 2] = b / a;
          // Preserve dark ink through overlaps between adjacent lash tips.
          data[dst + 3] = 255 * (1 - (1 - a / 255) ** 2);
        }
      }
    }
    out.putImageData(frame, 0, 0);
    c.save();
    if (right) {
      c.translate(512, 0);
      c.scale(-1, 1);
    }
    c.fillStyle = "#ffede8";
    c.fillRect(112, 196, 120, 97);
    if (shut < 1) {
      c.save();
      const bottom = [246, 255, 269, 283, 288, 289, 287, 274, 244];
      const floor = (x) => mix(curve(bottom, x / W) + wide * 3 - half * 3, top[x], closed);
      c.beginPath();
      for (let x = 46; x < W - 5; x++) c.lineTo(119 + x / 2, top[x] - 3);
      for (let x = W - 6; x >= 46; x--) c.lineTo(119 + x / 2, Math.max(top[x] - 2, floor(x)));
      c.closePath();
      c.clip();
      const white = c.createLinearGradient(0, 228 + shut * 36, 0, 274 + shut * 12);
      white.addColorStop(0, "#b9adc7");
      white.addColorStop(0.58, "#fffaff");
      c.fillStyle = white;
      c.fillRect(118, 203, 108, 92);
      // One complete iris from the surprised tile. Gaze moves behind the aperture.
      c.translate(186 + (right ? -1 : 1) * v.x * 6, 260 - v.y * 4 - 5 * wide);
      c.scale(1 - 0.21 * wide, 1 - 0.18 * wide);
      c.beginPath();
      c.ellipse(0, 0, 27.5, 31, 0, 0, 2 * Math.PI);
      c.clip();
      c.drawImage(sheet, 167, 885, 75, 84, -27.5, -31, 55, 62);
      if (wide < 1) {
        c.globalAlpha = 1 - clamp(wide * 3);
        if (right) c.scale(-1, 1);
        const size = base.width / 512;
        c.drawImage(
          base,
          (right ? 299 : 159) * size,
          230 * size,
          54 * size,
          59 * size,
          -27,
          -31,
          54,
          62
        );
      }
      c.restore();
      c.beginPath();
      for (let x = 82; x < 167; x++) c.lineTo(119 + x / 2, floor(x));
      c.strokeStyle = "rgba(124,64,74," + 0.55 * (1 - closed) + ")";
      c.lineWidth = 1;
      c.stroke();
    }
    const y = parts.reduce((sum, p, k) => sum + p.foldY * weights[k], 0);
    for (let k = 0; k < 5; k++) {
      if (!weights[k]) continue;
      c.globalAlpha = weights[k];
      c.drawImage(parts[k].fold, 150, y - 11, 70, 22);
    }
    c.globalAlpha = 1;
    c.drawImage(out.canvas, 119, 170, 104, 120);
    c.restore();
  };
}
