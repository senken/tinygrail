// Geometry in calibrated view coordinates. Hair colour and atlas registration
// belong to this template. The strands and their ends come from the pixels.
import { hairCenters } from "./fringe-gpu.js";
const { hypot, abs, min, max, round } = Math;
export const distance = (a, b) => hypot(a.x - b.x, a.y - b.y);
export function resample(path, count) {
  let arc = [0];
  for (let i = 1; i < path.length; i++) arc.push(arc[i - 1] + distance(path[i], path[i - 1]));
  let j = 1;
  return Array.from({ length: count }, (_, i) => {
    const u = (arc.at(-1) * i) / (count - 1);
    while (j < path.length - 1 && arc[j] < u) j++;
    const blend = (k) =>
      path[j - 1][k] +
      ((path[j][k] - path[j - 1][k]) * (u - arc[j - 1])) / max(0.00001, arc[j] - arc[j - 1]);
    return { x: blend("x"), y: blend("y"), w: blend("w") };
  });
}
export function trace(canvas, rear) {
  const w = canvas.width,
    h = canvas.height;
  const data = canvas.getContext("2d").getImageData(0, 0, w, h).data;
  const y0 = rear ? 133 : 408,
    y1 = rear ? 214 : 488;
  const mask = new Uint8Array(w * h),
    dist = new Float32Array(w * h);
  const near = [-w, -w + 1, 1, w + 1, w, w - 1, -1, -w - 1];
  const points = [];
  for (let y = y0; y < y1; y++)
    for (let x = 1; x < w - 1; x++) {
      if (rear ? x < 30 || x > 370 : abs(x - hairCenters[0]) < 48 || abs(x - hairCenters[0]) > 124)
        continue;
      const k = y * w + x,
        r = data[k * 4],
        g = data[k * 4 + 1],
        b = data[k * 4 + 2];
      if (b > r + 45 && b > g + 25 && r < 168 && g > (rear ? 76 : 87) && b > (rear ? 130 : 153)) {
        mask[k] = 1;
        dist[k] = 99;
        points.push(k);
      }
    }
  // 8-connected chamfer radius and two-pass topology-preserving thinning.
  for (const k of points)
    dist[k] = min(
      dist[k - w] + 1,
      dist[k - 1] + 1,
      dist[k - w - 1] + 1.414,
      dist[k - w + 1] + 1.414
    );
  for (let i = points.length - 1; i >= 0; i--) {
    const k = points[i];
    dist[k] = min(
      dist[k],
      dist[k + w] + 1,
      dist[k + 1] + 1,
      dist[k + w + 1] + 1.414,
      dist[k + w - 1] + 1.414
    );
  }
  for (let iter = 0; iter < 50; iter++) {
    let changed = 0;
    for (let phase = 0; phase < 2; phase++) {
      const drop = [];
      for (const k of points)
        if (mask[k] && k >= (y0 + 1) * w) {
          let n = 0,
            edges = 0,
            prev = mask[k + near[7]];
          for (const d of near) {
            const bit = mask[k + d];
            n += bit;
            if (bit && !prev) edges++;
            prev = bit;
          }
          if (n < 2 || n > 6 || edges !== 1) continue;
          const a = mask[k - w],
            b = mask[k + 1],
            c = mask[k + w],
            d = mask[k - 1];
          if (phase ? a * d * (b + c) : b * c * (a + d)) continue;
          drop.push(k);
        }
      changed += drop.length;
      for (const k of drop) mask[k] = 0;
    }
    if (!changed) break;
  }
  // Backtrack a path to the scalp-facing boundary. Reject isolated specks,
  // short spurs and endpoints which cannot be traced into a visible lock.
  const parent = new Int32Array(w * h).fill(-1);
  const queue = points.filter((k) => k < (y0 + 1) * w);
  for (const k of queue) parent[k] = 0;
  for (let j = 0; j < queue.length; j++)
    for (const d of near) {
      const k = queue[j] + d;
      if (!mask[k] || parent[k] >= 0) continue;
      parent[k] = queue[j];
      queue.push(k);
    }
  const out = [];
  for (let tip of queue) {
    if (tip < w * (rear ? 171 : 451) || near.filter((d) => mask[tip + d]).length > 1) continue;
    let line = [];
    for (let k = tip; k; k = parent[k]) line.push({ x: k % w, y: Math.floor(k / w), w: dist[k] });
    if (line.length < 25) continue;
    const bottom = max(...line.map((p) => p.y));
    if (bottom < (rear ? 181 : 470) || (!rear && bottom - line[0].y < 3)) continue;
    // Follow the visible hook only. The upper path may merge into its neighbour.
    const stop = line.findIndex((p) => p.y < bottom - (rear ? 29 : 49));
    if (stop < 14) continue;
    line = line.slice(0, stop + 1).reverse();
    const smooth = line.map((p, i) => {
      const band = line.slice(max(0, i - 2), i + 3);
      if (!i || i === line.length - 1) return p;
      const avg = (k) => band.reduce((s, q) => s + q[k], 0) / band.length;
      return { x: avg("x"), y: avg("y"), w: avg("w") };
    });
    const path = resample(smooth, 21);
    const low = path.reduce((a, b) => (a.y > b.y ? a : b));
    const end = path.at(-1);
    // A tapered, nearly horizontal end is common on the back view.
    const shoulder = path[12];
    if (
      rear
        ? abs(shoulder.x - end.x) < 6 || end.w > 3 || max(...path.slice(0, 13).map((q) => q.w)) < 4
        : abs(low.x - end.x) < 10
    )
      continue;
    out.push({ path, low, end, rise: low.y - end.y });
  }
  return out;
}

export function project(lock, p, rear) {
  const { scale: s, position: o } = lock.mesh.parent;
  const pitch = rear ? 2.36 : 1.35;
  const line = [];
  for (let k = 18; k < p.length; k += 39)
    line.push({
      x: rear ? 200 - (p[k] * s.x) / pitch : hairCenters[0] + (p[k] * s.x) / pitch,
      y: (rear ? -230 : 388) + ((rear ? 256 : -170) - p[k + 1] * s.y - o.y) / pitch,
      z: p[k + 2] * s.z,
      w: hypot((p[k + 18] - p[k]) * s.x, (p[k + 19] - p[k + 1]) * s.y) / pitch,
    });
  // Apparent half-width is measured perpendicular to the projected
  // tangent. A rotating ribbon can become narrow without losing area.
  for (let j = 0; j < line.length; j++) {
    const a = line[max(0, j - 1)],
      b = line[min(line.length - 1, j + 1)];
    const dx = b.x - a.x,
      dy = b.y - a.y,
      len = hypot(dx, dy);
    if (len < 0.01) continue;
    const index = j * 39 + 18;
    let radius = 0;
    for (let k = -18; k <= 18; k += 3) {
      const x = (p[index + k] - p[index]) * s.x * (rear ? -1 : 1);
      const y = -(p[index + k + 1] - p[index + 1]) * s.y;
      radius = max(radius, abs(x * dy - y * dx) / (len * pitch));
    }
    line[j].w = radius;
  }
  return line;
}

// Match once before the search. Crossing ends cannot borrow an easier
// neighbouring trace halfway through a pass.
export function pairTraces(model, pose, views) {
  const pairs = [],
    selected = [];
  for (const rear of [false, true]) {
    const traces = trace(views.find((v) => v.i === (rear ? 6 : 0)).ref, rear);
    model.rigs.forEach((r, i) => {
      if (rear ? !r.coil || r.coil.R < 12 : r.kind !== "curl" || r.partId !== 7) return;
      const line = project(model.locks[i], pose[i], rear),
        foot = line.reduce((a, b) => (a.y > b.y ? a : b));
      for (const tr of traces) {
        const p = tr.path[0],
          origin = line.slice(-14).reduce((a, b) => (abs(a.y - p.y) < abs(b.y - p.y) ? a : b));
        const gap = distance(origin, p),
          tail = distance(line.at(-1), tr.end);
        const cost = gap * 0.65 + tail * 0.55 + distance(foot, tr.low) * 0.65;
        if (cost < (rear ? 44 : 32) && tail < (rear ? 32 : 26))
          pairs.push({ ...tr, i, rear, cost });
      }
    });
  }
  for (const t of pairs.sort((a, b) => a.cost - b.cost)) {
    if (selected.some((s) => s.i === t.i || (s.rear === t.rear && distance(s.end, t.end) < 9)))
      continue;
    const error = deviation(model.locks[t.i], pose[t.i], t);
    if (error.center < 2.1 && error.width < 2) continue;
    selected.push({ ...t, before: error });
  }
  return selected;
}
export function deviation(lock, p, { path, rear }) {
  const line = project(lock, p, rear);
  let from = line.length - 2;
  for (let k = line.length - 2; k >= 0; k--) {
    from = k;
    if (line[k].y <= path[0].y) break;
  }
  const ratio = (path[0].y - line[from].y) / max(0.1, line[from + 1].y - line[from].y);
  const start = {};
  for (const k of ["x", "y", "w"])
    start[k] = line[from][k] + min(1, max(0, ratio)) * (line[from + 1][k] - line[from][k]);
  const arr = resample([start, ...line.slice(from + 1)], path.length);
  const mean = (fn) => arr.reduce((s, v, i) => s + fn(v, path[i]), 0) / arr.length;
  const center = mean(distance),
    width = mean((v, t) => abs(v.w - t.w));
  // One narrow sample may be a natural edge-on turn. A long, nearly
  // invisible return is suspect if the painting still has width there.
  // Ignore the sharp endpoint and cap the influence of merged strokes.
  const hook = arr.slice(-7, -1);
  const thin =
    hook.reduce((sum, p, j) => sum + max(0, min(1.5, path[path.length - 7 + j].w) - p.w), 0) /
    hook.length;
  return { center, width, thin, tip: distance(arr.at(-1), path.at(-1)) };
}
