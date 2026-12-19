import { evaluator } from "./fringe-gpu.js";
const cols = 13,
  rows = 53,
  stride = cols * 3,
  size = stride * rows;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
function elasticModel({ locks, depth, gap }, splitTips) {
  const rest = new Float32Array(3 * size),
    triangles = [];
  locks.forEach(({ mesh }, l) => {
    rest.set(mesh.geometry.attributes.position.array, l * size);
    for (const v of mesh.geometry.index.array) triangles.push(v + (l * size) / 3);
  });
  const { scale, position } = locks[0].mesh.parent;
  // Rows keep their height. Cache brow depth at one-unit intervals.
  const floor = new Float32Array(3 * rows * 201).fill(-Infinity);
  for (let r = 0; r < 3 * rows; r++) {
    const y = rest[r * stride + 1] * scale.y + position.y;
    for (let x = -100; x <= 100; x++)
      floor[r * 201 + x + 100] = (depth(x * scale.x, y) + gap) / scale.z;
  }
  const lengths = new Float32Array(rest.length);
  function distance(p, i, j) {
    const x = p[i] - p[j],
      y = p[i + 1] - p[j + 1],
      z = p[i + 2] - p[j + 2];
    return Math.sqrt(x * x + y * y + z * z);
  }
  for (let i = 0; i < rest.length; i += 3) {
    if (i % stride) lengths[i] = distance(rest, i, i - 3);
    if (i % size >= stride) lengths[i + 1] = distance(rest, i, i - stride);
  }
  // Position-based stretch springs, with the vertical coordinate constrained.
  function spring(p, i, j, len) {
    const factor = 0.24 * (1 - len / Math.max(0.01, distance(p, i, j)));
    for (let k = 0; k <= 2; k += 2) {
      const d = (p[i + k] - p[j + k]) * factor;
      p[i + k] -= d;
      if (j % size >= 10 * stride) p[j + k] += d;
    }
  }
  function relax(p, l) {
    const start = l * size + 10 * stride,
      end = (l + 1) * size;
    for (let pass = 0; pass < 3; pass++) {
      for (let i = start; i < end; i += 3) {
        if (i % stride) spring(p, i, i - 3, lengths[i]);
        spring(p, i, i - stride, lengths[i + 1]);
      }
      const old = p.slice(start - stride, end);
      for (let i = start; i < end; i += 3) {
        const j = i - start + stride;
        for (let k = 0; k <= 2; k += 2) {
          if (i + stride < end)
            p[i + k] += 0.19 * (old[j + k - stride] + old[j + k + stride] - 2 * old[j + k]);
          if (i % stride && (i + 3) % stride)
            p[i + k] += 0.12 * (old[j + k - 3] + old[j + k + 3] - 2 * old[j + k]);
          p[i + k] = clamp(p[i + k], rest[i + k] - 26, rest[i + k] + (k === 2 ? 55 : 26));
        }
        const x = p[i] + 100,
          a = Math.floor(x),
          h = Math.floor(i / stride) * 201 + a;
        const f = floor[h],
          g = floor[h + 1];
        if (isFinite(f) && isFinite(g)) p[i + 2] = Math.max(p[i + 2], f + (g - f) * (x - a));
      }
    }
  }
  function energy(p) {
    let stretch = 0,
      bend = 0,
      anchor = 0;
    for (let i = 0; i < p.length; i += 3) {
      if (i % stride) stretch += (distance(p, i, i - 3) - lengths[i]) ** 2;
      if (i % size >= stride) stretch += (distance(p, i, i - stride) - lengths[i + 1]) ** 2;
      for (let k = i; k <= i + 2; k += 2) {
        anchor += (p[k] - rest[k]) ** 2;
        if (i % size >= stride && i % size < size - stride)
          bend += (p[k - stride] + p[k + stride] - 2 * p[k]) ** 2;
      }
    }
    // The shorter outer wisp ends in front of the two crossing tips.
    // Trace its visible profile separately; the union hides identity.
    let tips = 0;
    for (const [row, z] of [
      [25, 210],
      [31, 216],
      [37, 216],
      [41, 214],
      [45, 210],
      [49, 203],
      [52, 192],
    ]) {
      const i = row * stride + 18;
      tips += (p[i + 2] - z) ** 2;
    }
    return stretch * 0.36 + bend * 0.28 + anchor * 0.002 + (splitTips ? tips * 3 : 0);
  }
  let seed = 7103;
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  function propose(best, step, rotate) {
    const l = Math.floor(random() * 3),
      center = 16 + random() * 38,
      width = 4 + random() * 9;
    const depthOnly = random() < 0.55;
    const dx = depthOnly ? 0 : random() * 2 - 1,
      dz = random() * 2 - 1,
      twist = random() * 2 - 1,
      expand = depthOnly ? 0 : random() * 2 - 1,
      arch = random() * 2 - 1;
    return [-1, 1].map((sign) => {
      const p = best.slice();
      for (let r = 10; r < rows; r++) {
        const f =
          step * sign * Math.min(1, (r - 9) / 8) * Math.exp(-0.5 * ((r - center) / width) ** 2);
        // Explicit angular proposals keep row widths unchanged until
        // the elastic relaxation. Horizontal rows preserve the depth LUT.
        const mid = l * size + r * stride + 18;
        const angle = rotate ? f * 0.033 : 0,
          cos = Math.cos(angle),
          sin = Math.sin(angle);
        for (let k = 0; k < cols; k++) {
          const i = l * size + r * stride + 3 * k,
            u = (k / 6 - 1) * Math.min(1, (52 - r) / 10);
          if (rotate) {
            const x = best[i] - best[mid],
              z = best[i + 2] - best[mid + 2];
            p[i] = best[mid] + x * cos - z * sin;
            p[i + 2] = best[mid + 2] + x * sin + z * cos;
            continue;
          }
          p[i] += f * (dx + expand * u * 0.7);
          p[i + 2] += f * (dz + twist * u + arch * u * u);
        }
      }
      relax(p, l);
      return p;
    });
  }
  const start = rest.slice();
  for (let r = 15; r < rows; r++) {
    const w = clamp((r - 15) / 13, 0, 1);
    const z = 216 - 0.07 * (r - 34) ** 2;
    const delta = (z - rest[r * stride + 20]) * w * w * (3 - 2 * w);
    for (let k = 0; k < cols; k++) start[r * stride + 3 * k + 2] += delta;
  }
  relax(start, 0);
  return { rest, start, energy, propose, index: new Uint16Array(triangles) };
}
export async function solve(session, canvas, progress, active, splitTips) {
  const { rest, start, energy, propose, index } = elasticModel(session, splitTips);
  const { evaluate, device } = evaluator(index);
  const measure = (list, show) =>
    evaluate(list, show).map((v, i) => ({ ...v, p: list[i], cost: v.loss + energy(list[i]) }));
  let best = measure([rest], canvas)[0];
  progress(0, best, device);
  const seeded = measure([start])[0];
  if (splitTips && seeded.cost < best.cost) best = seeded;
  for (let round = 1; round <= 3; round++) {
    for (let iter = 0; iter < 48; iter++) {
      if (!active()) return;
      const list = [];
      // Introduce roll only for final detail refinement; its early use masks the tip split.
      for (let j = 0; j < (round === 3 ? 7 : 6); j++)
        list.push(...propose(best.p, [7, 3, 1.2][round - 1] * (1 - (0.45 * iter) / 48), j === 6));
      for (const v of measure(list)) if (v.cost < best.cost) best = v;
      if (iter % 3 === 2) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    if (!active()) return;
    // Final exact skin projection at every vertex of each accepted mesh.
    for (let l = 0; l < 3; l++) {
      const { scale, position } = session.locks[l].mesh.parent;
      for (let i = l * size + 10 * stride; i < (l + 1) * size; i += 3) {
        const z = session.depth(best.p[i] * scale.x, best.p[i + 1] * scale.y + position.y);
        best.p[i + 2] = Math.max(best.p[i + 2], (z + session.gap) / scale.z);
      }
    }
    best = measure([best.p], canvas)[0];
    progress(round, best, device);
  }
}
