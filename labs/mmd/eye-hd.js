// Cache only the texture baked from this exact sheet.
export async function readAtlas() {
  try {
    let url = "eye-atlas.png";
    if (crypto.subtle) {
      const sheet = await fetch("sheet.jpg");
      if (!sheet.ok) return null;
      const digest = await crypto.subtle.digest("SHA-256", await sheet.arrayBuffer());
      const key = Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, "0")).join(
        ""
      );
      url = "eyes-" + key + ".png";
    }
    const response = await fetch(url);
    if (!response.ok) return null;
    const bitmap = await createImageBitmap(await response.blob());
    if (bitmap.width === 768 && bitmap.height === 384) return bitmap;
    bitmap.close();
  } catch {
    /* Optional local enhancement. */
  }
  return null;
}
const clamp = (x) => Math.max(0, Math.min(1, x));
function tile() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 192;
  return canvas.getContext("2d");
}
// Keep original colour variation and soft edges, including the two eyes' different lighting.
export function reconstruct(src, atlas, i) {
  const maps = src.maps.slice(0, 4).map((map, j) => {
    const g = tile();
    g.drawImage(map, 0, 0, 192, 192);
    const native = g.getImageData(0, 0, 192, 192);
    g.clearRect(0, 0, 192, 192);
    g.drawImage(atlas, 192 * j, 192 * i, 192, 192, 0, 0, 192, 192);
    const hd = g.getImageData(0, 0, 192, 192);
    const d = hd.data,
      a = native.data;
    for (let t = 0; t < d.length; t += 4) {
      const x = (((t / 4) % 192) + 0.5) / 4 - 24,
        y = (Math.floor(t / 768) + 0.5) / 4 - 24;
      if (!j) {
        const ring = Math.hypot((x - src.iris.x) / src.iris.rx, (y - src.iris.y) / src.iris.ry);
        const blend = 0.67;
        for (let k = 0; k < 3; k++) d[t + k] = a[t + k] * (1 - blend) + d[t + k] * blend;
        // Constrain the outer contour where JPEG ringing bleeds into the sclera.
        const rim = clamp((ring - 0.87) * 8) * clamp((9 - y) / 4) * 0.65;
        for (let k = 0; k < 3; k++) d[t + k] = d[t + k] * (1 - rim) + [21, 32, 74][k] * rim;
        d[t + 3] = 255 * clamp((1.004 - ring) * 65);
      } else {
        const center = src.spots[j - 1];
        const radius = Math.hypot(
          (x - center.x) / [0, 2.05, 1.58, 1.3][j],
          (y - center.y) / [0, 2.65, 1.52, 0.98][j]
        );
        const shape = clamp((1.18 - radius) * 2.6);
        const alpha = d[t + 3] / 255;
        const source = a[t + 3] / 255;
        for (let k = 0; k < 3; k++) {
          const tone = alpha > 0.02 ? d[t + k] : a[t + k];
          const center = j === 1 ? [4, 16, 47] : j === 2 ? [247, 253, 255] : [156, 178, 246];
          const intensity = j === 1 ? 0.62 : j === 2 ? 0.85 : 0.28;
          d[t + k] = tone * (1 - intensity) + center[k] * intensity;
        }
        const coverage = 0.14 * alpha + 0.26 * source + 0.6 * shape;
        d[t + 3] = 255 * clamp(coverage * (j === 1 ? 1.14 : j === 2 ? 0.98 : 0.85));
      }
    }
    if (!j) {
      // Restore low-frequency colour from the source, keeping the model's sharp edges.
      const blur = (image) => {
        const small = tile();
        small.imageSmoothingQuality = "high";
        g.putImageData(image, 0, 0);
        small.drawImage(g.canvas, 0, 0, 24, 24);
        small.drawImage(small.canvas, 0, 0, 24, 24, 0, 0, 192, 192);
        return small.getImageData(0, 0, 192, 192).data;
      };
      const ref = blur(native),
        pred = blur(hd);
      for (let t = 0; t < d.length; t += 4)
        for (let k = 0; k < 3; k++)
          d[t + k] += (0.84 * (ref[t + k] - pred[t + k]) * Math.min(ref[t + 3], pred[t + 3])) / 255;
    }
    g.putImageData(hd, 0, 0);
    return g.canvas;
  });
  return maps;
}

// Sample top/bottom contours in outward-facing coordinates, then low-pass each
// boundary along the stroke. End points obscured by hair are extrapolated.
export function traceLash(map, side) {
  const data = map.getContext("2d").getImageData(0, 0, 48, 48).data;
  const columns = [];
  for (let x = -16; x <= 19; x++) {
    const ys = [];
    for (let y = 0; y < 48; y++) {
      const alpha = data[4 * (y * 48 + (side > 0 ? 24 + x : 23 - x)) + 3] / 255;
      if (alpha > 0.4) ys.push(y - 12 + 0.5);
    }
    if (ys.length) columns.push([x + 0.5, ys[0] - 0.5, ys.at(-1) + 0.5]);
  }
  if (columns.length < 8) return null;
  return [-12, -8, -4, 0, 4, 8, 12, 15, 17].map((x) => {
    const near = columns.map(([u, a, b]) => [Math.exp(-((u - x) ** 2) / 10), a, b]);
    const avg = (k) =>
      near.reduce((s, p) => s + p[0] * p[k], 0) / near.reduce((s, p) => s + p[0], 0);
    const colors = [0, 0, 0];
    let total = 0;
    for (const [u, top, bottom] of columns) {
      if (Math.abs(u - x) > 3) continue;
      for (let y = top + 12; y < bottom + 12; y++) {
        const idx = 4 * (y * 48 + Math.floor(24 + side * u));
        const weight = (data[idx + 3] / 255) ** 3;
        for (let k = 0; k < 3; k++) colors[k] += data[idx + k] * weight;
        total += weight;
      }
    }
    return [x, avg(1), avg(2), total ? colors.map((v) => Math.round(v / total)) : null];
  });
}
function spline(points) {
  let path = "";
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[Math.max(0, i - 1)],
      b = points[i],
      c = points[i + 1],
      d = points[Math.min(points.length - 1, i + 2)];
    const control = (v, p, q) => v.map((z, k) => z + (p[k] - q[k]) / 6).join(" ");
    path += " C" + control(b, c, a) + " " + control(c, b, d) + " " + c.join(" ");
  }
  return path;
}
export function lashPath(trace, e, y, l, r) {
  const high = [],
    low = [];
  for (const [x, a, b] of trace) {
    const t = clamp((x - 9) / 8),
      u = clamp(-x / 16);
    const mid =
      (a + b) / 2 -
      e.crest * Math.max(0, 1 - (x / 13) ** 2) +
      (l - y - 4.5) * u +
      (r - y - 6.2 + e.sweep) * t;
    const half =
      ((Math.max(0.1, (b - a) / 2) * e.lash) / 5.8) *
      (1 + t * (e.join - 1)) *
      (0.85 - e.taper * 0.68 * t);
    high.push([x, mid - half * (1 - u * e.innerThin)]);
    low.push([x, mid + half * (1 - u * e.innerThin)]);
  }
  const start = [-16, l - y];
  high[0][1] = 0.65 * high[0][1] + 0.35 * start[1];
  low[0][1] = 0.68 * low[0][1] + 0.32 * start[1];
  high.unshift(start);
  low.unshift(start);
  const tip = high.at(-1)[1],
    end = low.at(-1)[1];
  const corner = end + e.tail;
  const outer = 19 + e.wing;
  const turn = 17 + Math.min((outer - 17) * 0.6, 1.6 + 1.15 * e.join);
  return (
    "M" +
    start.join(" ") +
    spline(high) +
    " Q19 " +
    (tip + 2) +
    " " +
    outer +
    " " +
    (tip + 2.2) +
    ` C${turn} ${tip + 3.1} ${turn + 0.4} ${end + e.tail * 0.22} ${17 - e.taper * 1.4} ${corner} Q${17.35 + e.join * 0.28} ${end + 0.8}` +
    " 17 " +
    end +
    spline(low.reverse()) +
    " Z" +
    " M8 " +
    (high[6][1] + 1.4) +
    " Q11 " +
    (high[6][1] + 0.5) +
    " " +
    (10 + 0.82 * e.tip) +
    " " +
    (high[6][1] - 0.8 * e.tip) +
    " L11 " +
    (high[7][1] + 1.5) +
    "Z"
  );
}
export function vectorLash(c, trace, e, y, l, r) {
  const ink = c.createLinearGradient(-16, 0, 21, 0);
  for (const [t, color] of [
    [0, "#724944"],
    [1, "#451720"],
  ])
    ink.addColorStop(t, color);
  for (const [x, , , rgb] of trace)
    if (rgb) ink.addColorStop((x + 16) / 37, "rgb(" + rgb.join(",") + ")");
  c.fillStyle = ink;
  c.fill(new Path2D(lashPath(trace, e, y, l, r)));
}
