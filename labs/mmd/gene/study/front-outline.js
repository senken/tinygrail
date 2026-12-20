import { visibleLocks } from "./visible-locks.js";
import { hairCenters } from "./fringe-gpu.js";
import { profileBand, sweepLabels } from "./profile-guides.js";

// Rasterize the full-resolution triangle mesh in
// reference coordinates. This inspection is independent of the 192 px
// search mask, the turntable camera and the editor's visibility toggles.
export function traceFront(
  canvas,
  image,
  model,
  showArcs,
  view = 0,
  showBrow = true,
  showSweep = true,
  tag = 0
) {
  const g = canvas.getContext("2d");
  g.setTransform(canvas.width / 512, 0, 0, canvas.height / 512, 0, 0);
  const angle = ([0, 45, 90, -45, -90, 180][view] * Math.PI) / 180;
  const c = Math.cos(angle),
    s = Math.sin(angle),
    cx = hairCenters[view];
  const drawCell = (ctx) =>
    ctx.drawImage(image, (view % 3) * 512, view >= 3 ? 512 : 0, 512, 512, 0, 0, 512, 512);
  drawCell(g);
  const sweep = showSweep && model.rigs && sweepLabels[view];
  const face = showBrow && view !== 5;
  const piece = tag && visibleLocks(image).find((p) => p.view === view && p.tag === tag);
  const visible = new Uint8Array(512 * 512);
  const depth = new Float32Array(visible.length).fill(-Infinity);
  const posterior = view >= 1 && view <= 4;
  const from = posterior && view >= 3 ? 84 : 96;
  const left = new Float32Array(486).fill(Infinity);
  const right = new Float32Array(486).fill(-Infinity);
  function scan({ mesh, surface, label, tag: part }, arc) {
    const { scale, position } = mesh.parent;
    const geo = surface?.render() ?? mesh.geometry,
      p = geo.attributes.position;
    const x = (i) => cx + (p.getX(i) * scale.x * c - p.getZ(i) * scale.z * s) / 1.35;
    const z = (i) => p.getX(i) * scale.x * s + p.getZ(i) * scale.z * c;
    const y = (i) => 388 - (view >= 3 ? 12 : 0) - (170 + position.y + p.getY(i) * scale.y) / 1.35;
    const edges = geo.index.array;
    // Depth-test each triangle against the fitted head. Drawing only the
    // front ribbons would also trace the hidden fringe on the far cheek.
    if (face || sweep || piece)
      for (let k = 0; k < edges.length; k += 3) {
        const a = edges[k],
          b = edges[k + 1],
          d = edges[k + 2];
        const ya = y(a),
          yb = y(b),
          yd = y(d);
        const top = Math.max(piece ? 0 : 142, Math.ceil(Math.min(ya, yb, yd) - 0.5)),
          // The GPU clips the skin at world Y = -239. Skip the untrimmed
          // shoulder triangles when extending the side trace past the chin.
          limit = label ? 488 : Math.ceil(388 - (view >= 3 ? 12 : 0) + 69 / 1.35 - 0.5),
          bottom = Math.min(sweep || piece ? limit : 345, Math.ceil(Math.max(ya, yb, yd) - 0.5));
        if (top >= bottom) continue;
        const xa = x(a),
          xb = x(b),
          xd = x(d),
          za = z(a),
          zb = z(b),
          zd = z(d);
        const lo = Math.max(0, Math.ceil(Math.min(xa, xb, xd) - 0.5)),
          hi = Math.min(512, Math.ceil(Math.max(xa, xb, xd) - 0.5));
        const det = (xb - xa) * (yd - ya) - (yb - ya) * (xd - xa);
        if (Math.abs(det) < 1e-8) continue;
        for (let h = top; h < bottom; h++)
          for (let u = lo; u < hi; u++) {
            const dx = u + 0.5 - xa,
              dy = h + 0.5 - ya;
            const v = (dx * (yd - ya) - dy * (xd - xa)) / det,
              w = (dy * (xb - xa) - dx * (yb - ya)) / det;
            if (v < 0 || w < 0 || v + w > 1) continue;
            const index = h * 512 + u,
              t = za + v * (zb - za) + w * (zd - za);
            if (t > depth[index]) {
              depth[index] = t;
              visible[index] = piece
                ? part === tag
                  ? 3
                  : label
                    ? 2
                    : 1
                : label === sweep
                  ? 3
                  : label
                    ? 2
                    : 1;
            }
          }
      }
    if (!label) return;
    for (let k = 0; k < edges.length; k++) {
      const a = edges[k],
        b = edges[k % 3 === 2 ? k - 2 : k + 1];
      const ya = y(a),
        yb = y(b);
      const lo = Math.max(from, Math.ceil(Math.min(ya, yb) - 0.5)),
        hi = Math.min(486, Math.ceil(Math.max(ya, yb) - 0.5));
      if (lo >= hi) continue;
      const xa = x(a),
        slope = (x(b) - xa) / (yb - ya);
      for (let h = lo; h < hi; h++) {
        const u = xa + slope * (h + 0.5 - ya);
        left[h] = Math.min(left[h], u);
        right[h] = Math.max(right[h], u);
      }
    }
    const colour = {
      ear: "#00c5d5",
      shoulder: "#cc33be",
      outer: "#1fbd6f",
      back: "#9e66fc",
      trail: "#126cff",
    }[arc];
    if (showArcs && colour) {
      g.beginPath();
      for (let i = 6; i < (surface?.front ?? p.count); i += 13) g.lineTo(x(i), y(i));
      g.lineWidth = 2.4;
      g.strokeStyle = colour;
      g.stroke();
    }
  }
  for (const part of model.fixed) scan(part);
  model.locks.forEach((part, i) => scan(part, model.rigs?.[i].arc));
  // Check the native cell as well. Raster quantization in the search
  // mask can make shifts below 2.67 reference pixels invisible.
  const reference = document.createElement("canvas");
  reference.width = reference.height = 512;
  const ctx = reference.getContext("2d");
  drawCell(ctx);
  const pixels = ctx.getImageData(0, 0, 512, 512).data;
  let total = 0,
    count = 0;
  let rear = 0,
    rearCount = 0;
  for (let h = from; h < left.length; h++) {
    if (!Number.isFinite(left[h])) continue;
    let lo = 512,
      hi = 0;
    for (let x = 0; x < 512; x++) {
      const k = 4 * (512 * h + x),
        r = pixels[k],
        g = pixels[k + 1],
        b = pixels[k + 2];
      if (b > r + 23 && b > g + 15 && r < 181 && b > 62) {
        lo = Math.min(x, lo);
        hi = x + 1;
      }
    }
    if (lo >= hi) continue;
    if (posterior && h < from + 220) {
      rear += Math.abs(view < 3 ? right[h] - hi : left[h] - lo);
      rearCount++;
    }
    if (h < 96) continue;
    total += Math.abs(left[h] - lo) + Math.abs(right[h] - hi);
    count += 2;
  }
  for (const edge of [left, right]) {
    g.beginPath();
    for (let h = from; h < edge.length; h++)
      if (Number.isFinite(edge[h])) g.lineTo(edge[h], h + 0.5);
    g.strokeStyle = "#ff692b";
    g.lineWidth = 1.75;
    g.stroke();
  }
  if (face) {
    g.fillStyle = "#ff2968";
    for (let h = 143; h < 344; h++)
      for (let x = 1; x < 511; x++) {
        const i = h * 512 + x;
        if (visible[i] < 2) continue;
        if (
          visible[i - 1] === 1 ||
          visible[i + 1] === 1 ||
          visible[i - 512] === 1 ||
          visible[i + 512] === 1
        )
          g.fillRect(x - 0.35, h - 0.35, 1.7, 1.7);
      }
  }
  if (sweep || piece) {
    const edges = [new Path2D(), new Path2D()];
    const from = piece ? piece.rows[0][0] : 142;
    const to = piece ? piece.rows.at(-1)[0] : 486;
    for (let y = from; y <= to; y++) {
      const band = piece ? piece.rows[y - from].slice(1) : profileBand(view, y + 0.5);
      if (!band) continue;
      band.forEach((x, i) => edges[i].lineTo(x, y + 0.5));
      for (let x = 1; x < 511; x++) {
        const i = 512 * y + x;
        if (visible[i] !== 3) continue;
        const edge =
          visible[i - 1] !== 3 ||
          visible[i + 1] !== 3 ||
          visible[i - 512] !== 3 ||
          visible[i + 512] !== 3;
        g.fillStyle = edge ? "#38f9ff" : "#38f9ff32";
        if (edge) g.fillRect(x - 0.45, y - 0.45, 1.9, 1.9);
        else g.fillRect(x, y, 1, 1);
      }
    }
    g.strokeStyle = "#ffd35f";
    g.lineWidth = 2;
    g.setLineDash([6, 4]);
    edges.forEach((line) => g.stroke(line));
    g.setLineDash([]);
  }
  return { count, rearMae: rearCount ? rear / rearCount : null, mae: count ? total / count : NaN };
}
