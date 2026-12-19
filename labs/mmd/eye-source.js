import { vectorLash } from "./eye-hd.js";
// Native pixels around the two annotated eye centres. Keep image axes for asymmetric lighting.
const clamp = (x) => Math.max(0, Math.min(1, x));
const mix = (a, b, t) => a + (b - a) * t;
const rad = (a) => (a * Math.PI) / 180;
function buffer() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 48;
  return canvas.getContext("2d", { willReadFrequently: true });
}
function centroid(pixels, score) {
  let x = 0,
    y = 0,
    n = 0;
  for (const p of pixels) {
    const v = score(p);
    if (v > 0) {
      x += v * p.x;
      y += v * p.y;
      n += v;
    }
  }
  return n ? { x: x / n, y: y / n } : null;
}

// Fit the left/right outline on visible scanlines. Upper/lower occlusion is
// censored: neither lid supplies a point on the ellipse.
function ellipse(pixels) {
  const rows = [];
  for (let y = -7.5; y <= 11.5; y++) {
    const xs = pixels
      .filter((p) => p.y === y && Math.abs(p.x) < 13 && (p.b - p.r > 37 || p.g < 82))
      .map((p) => p.x);
    if (xs.length >= 6) rows.push([y, xs[0] - 0.5, xs.at(-1) + 0.5]);
  }
  if (rows.length < 10) return null;
  let best = Infinity,
    out;
  for (let cy = -2; cy <= 1; cy += 0.5)
    for (let ry = 14; ry <= 22; ry += 0.5) {
      const mid = rows.map(([y, l, r]) => (r + l) / 2).sort((a, b) => a - b)[
        Math.floor(rows.length / 2)
      ];
      const cuts = rows.map(([y, l, r]) => [
        Math.sqrt(Math.max(0, 1 - ((y - cy) / ry) ** 2)),
        l,
        r,
      ]);
      const rx =
        cuts.reduce((a, [k, l, r]) => a + (k * (r - l)) / 2, 0) /
        cuts.reduce((a, [k]) => a + k * k, 0);
      const loss = cuts.reduce(
        (a, [k, l, r]) =>
          a + Math.min(6, (mid - k * rx - l) ** 2) + Math.min(6, (mid + k * rx - r) ** 2),
        0
      );
      if (loss < best) {
        best = loss;
        out = { x: mid, y: cy, rx, ry };
      }
    }
  return out;
}
export function extractEye(image, i) {
  const side = i ? 1 : -1,
    ctx = buffer();
  ctx.drawImage(image, 301 + 30 * side - 24, 186, 48, 48, 0, 0, 48, 48);
  const raw = ctx.getImageData(0, 0, 48, 48).data;
  const pixels = Array.from({ length: 48 * 48 }, (_, j) => {
    const [r, g, b] = raw.subarray(j * 4, j * 4 + 3);
    return { j, x: (j % 48) - 23.5, y: Math.floor(j / 48) - 23.5, r, g, b };
  });
  const iris = ellipse(pixels);
  if (!iris) return null;
  const pupil = centroid(pixels, (p) =>
    Math.abs(p.x) < 5 && Math.abs(p.y) < 5 ? Math.max(0, 60 - p.g) ** 2 : 0
  );
  const light = centroid(pixels, (p) =>
    Math.abs(p.x) < 6 && p.y < -4 && p.y > -11 ? Math.max(0, p.g - 115) ** 2 : 0
  );
  if (!pupil || !light) return null;
  const glint = centroid(pixels, (p) =>
    p.x > light.x + 3 && p.x < 9 && Math.abs(p.y - light.y) < 3 ? Math.max(0, p.g - 81) ** 2 : 0
  ) || { x: 6, y: -7 };
  const spots = [pupil, light, glint];
  const spotAt = (p) =>
    spots.findIndex(
      ({ x, y }, j) => Math.hypot((p.x - x) / [3.4, 2.9, 2.3][j], (p.y - y) / [4, 2.9, 2][j]) < 1
    );
  const layers = Array.from({ length: 5 }, () => ctx.createImageData(48, 48));
  function put(layer, p, r, g, b, a = 1) {
    layers[layer].data.set([r, g, b, clamp(a) * 255], p.j * 4);
  }
  const edge = (p) => Math.hypot((p.x - iris.x) / iris.rx, (p.y - iris.y) / iris.ry);
  for (const p of pixels) {
    const { x, y, r, g, b } = p,
      u = x * side;
    // Dark strokes near the expected lid, excluding blue hair and iris.
    const arc = -15 + 0.019 * (u + 1) ** 2;
    const band = clamp(4.6 - Math.abs(y - arc) + Math.max(0, u - 10) * 0.32);
    const outline =
      clamp(23.5 - u - 1.25 * Math.abs(y + 6.8)) *
      clamp(y + 19.8 - Math.max(0, u - 11) * 0.86) *
      clamp(y + 19 - Math.max(0, -u - 5) * 0.77);
    const lash =
      outline *
      clamp((i ? 25 : 12) + u) *
      band *
      clamp((158 - g) / 92) *
      clamp((68 - (b - r)) / 34) *
      clamp(23 - Math.abs(u)) *
      clamp(u + 17);
    if (lash > 0) put(4, p, r, g, b, lash);
    const d = edge(p);
    if (d > 1.11) continue;
    const spot = spotAt(p);
    let rgb = [r, g, b];
    // Reconstruct the uncovered iris behind movable details using adjacent blue pixels.
    if (spot >= 0) {
      const row = pixels.filter((q) => q.y === y && spotAt(q) < 0 && edge(q) < 0.83);
      const left = row.filter((q) => q.x < x).at(-1),
        right = row.find((q) => q.x > x);
      if (left || right)
        rgb = ["r", "g", "b"].map((k) =>
          left && right
            ? mix(left[k], right[k], (x - left.x) / (right.x - left.x))
            : (left || right)[k]
        );
      const a = spot === 0 ? clamp((rgb[1] - g) / 30) : clamp((g - rgb[1]) / 35);
      put(spot + 1, p, r, g, b, a);
    }
    if (y < -11.5 || y > 12.5 || lash > 0.45) {
      const sample = pixels[35 * 48 + Math.round(23.5 + x * 0.65)];
      rgb = y < 0 ? [16, 25, 62] : [sample.r, sample.g, sample.b];
    }
    put(0, p, ...rgb, clamp((1.045 - d) * 12));
  }
  // Estimate crease slope from the faint warm stroke in the gap above the lash.
  const fold = pixels.filter(
    (p) => p.x * side >= -10 && p.x * side < 3 && p.y >= -22 && p.y < -19 && p.r > 145 && p.r > p.b
  );
  const weight = (p) => Math.max(0, 232 - p.g);
  const center = centroid(fold, weight);
  let slope = 0;
  if (center) {
    for (const p of fold) slope += weight(p) * (p.x - center.x) * (p.y - center.y);
    slope /= Math.max(
      1,
      fold.reduce((s, p) => s + weight(p) * (p.x - center.x) ** 2, 0)
    );
  }
  const foldAngle = (side * Math.atan(slope) * 180) / Math.PI;
  const maps = layers.map((data) => {
    const g = buffer();
    g.putImageData(data, 0, 0);
    return g.canvas;
  });
  return { maps, iris, spots, pixels, foldAngle, stroke: buffer() };
}

export function sourceIris(c, e, src) {
  const { iris, spots } = src;
  const maps = src.hd || src.maps;
  c.save();
  c.scale(e.rx / iris.rx, e.ry / iris.ry);
  c.drawImage(maps[0], -24 - iris.x, -24 - iris.y, 48, 48);
  c.beginPath();
  c.ellipse(0, 0, iris.rx, iris.ry, 0, 0, 2 * Math.PI);
  c.clip();
  if (e.rim !== 1.3) {
    c.lineWidth = Math.abs(e.rim - 1.3) * 2;
    c.strokeStyle = e.rim > 1.3 ? "#162953bc" : "#c2dfffb0";
    c.stroke();
  }
  if (e.glow !== 0.85) {
    c.globalAlpha = Math.abs(e.glow - 0.85);
    const g = c.createRadialGradient(0, 10, 0, 0, 10, 9);
    g.addColorStop(0, e.glow > 0.85 ? "white" : "#2862b0");
    g.addColorStop(1, "#4674af00");
    c.fillStyle = g;
    c.fillRect(-10, 1, 20, 20);
    c.globalAlpha = 1;
  }
  c.restore();
  c.save();
  c.beginPath();
  c.ellipse(0, 0, e.rx, e.ry, 0, 0, Math.PI * 2);
  c.clip();
  for (const [j, [x, y, w, h, a]] of [
    [e.px, e.py, e.pw / 2, e.ph / 2.6, e.pupilAngle],
    [e.hx, e.hy, e.hr / 1.6, e.hr / 1.6, e.lightAngle],
    [e.sx, e.sy, e.sr / 0.9, e.sr / 0.9, e.lightAngle],
  ].entries()) {
    if (!w || !h) continue;
    c.save();
    c.translate(x, y);
    c.rotate(rad(a));
    c.scale(w, h);
    if (!j && e.shape) {
      const k = 4 - 1.9 * e.shape;
      c.beginPath();
      c.moveTo(0, -k * 1.4);
      c.lineTo(k, 0);
      c.lineTo(0, k * 1.4);
      c.lineTo(-k, 0);
      c.clip();
    }
    c.drawImage(maps[j + 1], -24 - spots[j].x, -24 - spots[j].y, 48, 48);
    c.restore();
  }
  c.restore();
}

// Warp the source stroke in outward coordinates. The outer third has
// independent width, thickness and tip slope while sharing the same seam.
export function sourceLash(c, e, src, side, w, y, l, r) {
  c.save();
  c.translate(w * 0.48, y);
  c.rotate(rad(e.lashAngle));
  c.scale(w / 35, 1);
  if (src.vector) {
    // Preserve a soft ink edge at the viewing resolution of the sheet.
    c.filter = "blur(" + 0.29 * Math.abs(c.getTransform().d) + "px)";
    vectorLash(c, src.vector, e, y, l, r);
    c.restore();
    return;
  }
  const g = src.stroke;
  // Warp native columns into an integer grid before filtering the full stroke.
  // This avoids antialiased seams on scaled, mirrored and rotated eyes.
  g.clearRect(0, 0, 48, 48);
  for (let j = 0; j < 48; j++) {
    const v = j - 21;
    const u = v < 14 ? v : 14 + ((v - 14) * 8) / (4 + e.wing);
    if (u >= 23) continue;
    const t = clamp((u - 10) / 10),
      outer = clamp((u - 14) / 7);
    const dy = (l - y - 4.5) * clamp(-u / 16) + (r - y - 6.2) * t + outer * e.sweep;
    const h = Math.max(
      0.1,
      (e.lash / 5.8) * (1 + t * (e.join - 1)) +
        (e.tip - 2.6) * 0.12 * clamp(1 - Math.abs(u - 10) / 5)
    );
    g.drawImage(
      src.maps[4],
      side > 0 ? u + 24 : 23 - u,
      0,
      1,
      48,
      j,
      16 + dy - 12 * h + (1 - h) * (-3 + 0.017 * u * u),
      1,
      48 * h
    );
  }
  // Complete the fine tips obscured by hair in the sheet.
  const tip = 21 + e.wing - 4;
  const corner = 6 + r - y - 6.2 + e.sweep;
  c.fillStyle = "#391623";
  c.beginPath();
  c.moveTo(17, corner - 3 * e.join);
  c.quadraticCurveTo(tip - 1, corner, tip + 2, corner);
  c.quadraticCurveTo(18, corner + 3, 16 - e.taper, corner + 5 * e.join + e.tail);
  c.quadraticCurveTo(17, corner + 4, 16, corner);
  c.fill();
  c.beginPath();
  c.moveTo(9, -2);
  c.lineTo(11 + e.tip * 0.65, -3 - 1.45 * e.tip);
  c.lineTo(12, -1);
  c.fill();
  c.drawImage(g.canvas, -21, -16);
  c.restore();
}
