import { MathUtils } from "three";
import { isRear } from "./rear-cuts.js";
const { smoothstep: ease, clamp } = MathUtils;

// Four controls on the straight pattern. Clamped cubic B-splines keep
// changes local and preserve the root and the needle tip.
function basis(t) {
  const x = clamp((t - 0.18) * 4, 0, 3),
    k = Math.min(2, Math.floor(x)),
    v = x - k;
  const b = [0, 0, 0, 0],
    scale = ease(t, 0, 0.14) * (1 - ease(t, 0.93, 1));
  const w = [(1 - v) ** 3, 4 - 6 * v * v + 3 * v ** 3, 1 + 3 * v + 3 * v * v - 3 * v ** 3, v ** 3];
  for (let i = 0; i < 4; i++) b[clamp(k + i - 1, 0, 3)] += (scale * w[i]) / 6;
  return b;
}
export function prepareRear(lock, rig, settings, index) {
  if (!isRear(rig)) return;
  const slot = lock.id % 11;
  // At the nape, the undercoat sits beneath the curtains. Alternate
  // the neighbouring lanes instead of stacking all the roots on one shell.
  const inner = rig.layer === "lining",
    outer = rig.layer === "curtain";
  const rank = inner
    ? slot % 2
      ? 0
      : 1
    : rig.layer === "shield"
      ? 7
      : rig.layer === "core"
        ? 4
        : outer
          ? [6, 5, 3, 4][slot - 7]
          : 2;
  rig.rear = { rank, slot, inner, outer, arch: rig.layer === "arch", enabled: settings.joint };
  const widths = settings.widths?.get(index);
  for (const p of rig.points) {
    p.lobes = basis(p.t);
    if (!settings.joint) continue;
    if (widths) p.w *= 1 + p.lobes.reduce((s, v, k) => s + (v * (widths[k] - 100)) / 100, 0);
    const h = p.h;
    const blend = ease(h, 0, 135);
    if (inner) {
      const release = ease(h, 395, 600);
      p.r -=
        blend *
        ((slot % 2 ? 31 : 7) + 7 * ease(h, 235, 492) - release * [0, 0, 0, 24, 10, 0][slot]);
      p.w *= 1 - blend * (0.13 - 0.04 * ease(h, 525, 812)) * (1 - ease(p.t, 0.9, 1));
    }
    if (outer) {
      const bias = [3, 0, -9, 6][slot - 7];
      p.r += bias * blend * (1 - ease(h, 280, 400));
    }
  }
}

// Slots 10..13 adjust width, 14..17 the local meridian depth,
// 18 the lateral axis drift, 19 the radius taper (in wind), and 20
// the posterior offset shared by the shoulder and the entire tail.
export function localShape(rig, p, c) {
  const { lobes: b, t } = p;
  const dot = (k) => b[0] * c[k] + b[1] * c[k + 1] + b[2] * c[k + 2] + b[3] * c[k + 3];
  const scale = 1 + 0.19 * dot(10);
  // A smooth depth offset changes the whole meridian. The tail
  // coefficients move the axis; they do not depend on winding angle.
  const depth = rig.coil
    ? 24 * (b[0] * c[14] + b[1] * c[15]) + 32 * (b[2] * c[16] + b[3] * c[17])
    : 22 * dot(14);
  const z = 36 * c[20] * ease(p.drop ?? p.h, 300, 600);
  const bend = -Math.cos(rig.a) * z + depth + (rig.coil ? 32 * ease(t, 0.93, 1) * c[17] : 0);
  const shift =
    Math.sin(rig.a) * z + (rig.coil ? -rig.side * 32 * c[18] * ease(p.orbit?.t || 0, 0, 1) : 0);
  if (p.orbit) {
    p.orbit.bend = bend;
    p.orbit.shift = shift;
  }
  return { ...p, r: p.r + bend, across: p.across + shift, w: p.w * scale };
}

// Unwrap each leaf into horizontal rays around the head. Rasterize both
// faces into near/far radial depths, including the actual leaf thickness.
// Projection overlap is free if the leaves have enough depth clearance.
const cols = 160,
  rows = 100;
function envelope(lock, p) {
  const { mesh, surface } = lock,
    q = surface ? surface.trial(p) : p;
  const { scale, position } = mesh.parent;
  const tri = (surface?.geometry || mesh.geometry).index.array;
  const data = new Float32Array(q.length);
  for (let j = 0; j < q.length; j += 3) {
    const x = q[j] * scale.x + position.x,
      z = -q[j + 2] * scale.z - position.z;
    data[j] = 80 + Math.atan2(x, z) * 36;
    data[j + 1] = (226 - position.y - q[j + 1] * scale.y - 64) / 12;
    data[j + 2] = Math.sqrt(x * x + z * z);
  }
  const low = new Float32Array(rows * cols).fill(Infinity),
    high = new Float32Array(rows * cols);
  const left = new Int16Array(rows).fill(cols),
    right = new Int16Array(rows).fill(-1);
  for (let j = 0; j < tri.length; j += 3) {
    const a = 3 * tri[j],
      b = 3 * tri[j + 1],
      c = 3 * tri[j + 2];
    const x = data[a],
      y = data[a + 1],
      z = data[a + 2];
    const u = data[b] - x,
      v = data[b + 1] - y,
      r = data[c] - x,
      s = data[c + 1] - y;
    const det = u * s - v * r;
    if (Math.abs(det) < 1e-6) continue;
    const ymin = Math.max(0, Math.ceil(y + Math.min(0, v, s))),
      ymax = Math.min(rows - 1, y + Math.max(0, v, s));
    const xmin = Math.max(0, Math.ceil(x + Math.min(0, u, r))),
      xmax = Math.min(cols - 1, x + Math.max(0, u, r));
    for (let h = ymin; h <= ymax; h++) {
      for (let k = xmin; k <= xmax; k++) {
        const f = ((k - x) * s - (h - y) * r) / det,
          g = ((h - y) * u - (k - x) * v) / det;
        if (f < 0 || g < 0 || f + g > 1) continue;
        const depth = z + f * (data[b + 2] - z) + g * (data[c + 2] - z);
        const at = h * cols + k;
        low[at] = Math.min(low[at], depth);
        high[at] = Math.max(high[at], depth);
        left[h] = Math.min(left[h], k);
        right[h] = Math.max(right[h], k);
      }
    }
  }
  return { low, high, left, right };
}
function separation(a, b, ra, rb) {
  const lining = ra.inner && rb.inner,
    arch = ra.arch || rb.arch;
  let cost = 0,
    peak = 0,
    band = 0;
  for (let h = 0; h < rows; h++) {
    const l = Math.max(a.left[h], b.left[h]),
      r = Math.min(a.right[h], b.right[h]);
    if (l > r) continue;
    // Preserve the V, the curtains over the lining, and the
    // overlapping flanks above the coils. Below that, allow the
    // winding to change sides through a gap.
    const fixed =
      !arch &&
      (h < 34 ||
        (ra.inner !== rb.inner && h < 55) ||
        (ra.outer && rb.outer && Math.min(ra.slot, rb.slot) === 7 && h < 63));
    let forward = 0,
      reverse = 0,
      shared = 0;
    for (let k = l; k <= r; k++) {
      const n = h * cols + k;
      if (!a.high[n] || !b.high[n]) continue;
      const d = b.high[n] - a.low[n],
        e = a.high[n] - b.low[n];
      forward += Math.min(48, Math.max(0, 4 + d));
      reverse += Math.min(48, Math.max(0, 4 + e));
      shared++;
    }
    if (!shared) continue;
    const error =
      fixed && ra.rank !== rb.rank
        ? ra.rank > rb.rank
          ? forward
          : reverse
        : Math.min(forward, reverse);
    cost += error;
    if (error > peak) {
      peak = error;
      band = h;
    }
  }
  return { loss: cost * (lining ? 0.055 : arch ? 0.16 : 0.34), band };
}

export function rearSolver(locks, rigs, pose) {
  const ids = rigs.flatMap((r, i) => (r.rear ? [i] : []));
  const maps = new WeakMap();
  function get(i, p) {
    if (!maps.has(p)) maps.set(p, envelope(locks[i], p));
    return maps.get(p);
  }
  const byLeaf = locks.map(() => []),
    edges = [];
  for (const i of ids)
    for (const j of ids) {
      if (i >= j) continue;
      const ra = rigs[i].rear,
        rb = rigs[j].rear;
      const edge = { i, j, ra, rb };
      byLeaf[i].push(edge);
      byLeaf[j].push(edge);
      edges.push(edge);
    }
  function value(edge) {
    const { i, j, ra, rb } = edge;
    const a = get(i, pose[i]),
      b = get(j, pose[j]);
    if (edge.a !== a || edge.b !== b) {
      edge.a = a;
      edge.b = b;
      edge.val = separation(a, b, ra, rb);
    }
    return edge.val;
  }
  function cost(i, j) {
    let loss = 0;
    for (const e of i == null ? edges : byLeaf[i]) loss += value(e).loss;
    if (j != null) for (const e of byLeaf[j]) if (e.i !== i && e.j !== i) loss += value(e).loss;
    return loss;
  }
  function pairs(report, pass) {
    const groups = new Map();
    for (const [i, j, x, h] of report?.visible || []) {
      const id = i * locks.length + j;
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(h);
    }
    const list = edges
      .map((edge) => {
        const measured = value(edge),
          heights = groups.get(edge.i * locks.length + edge.j);
        if (!heights) return { ...edge, ...measured, loss: pass ? 0 : measured.loss };
        return {
          ...edge,
          loss: measured.loss + heights.length * 125,
          band: (heights[heights.length >> 1] - 64) / 12,
        };
      })
      .sort((a, b) => b.loss - a.loss);
    const used = new Set(),
      result = [];
    // Give distinct panels a turn before taking a second neighbour
    // for an already active panel. Prioritize visible contacts.
    for (const e of list) {
      if (!e.loss || used.has(e.i) || used.has(e.j)) continue;
      used.add(e.i);
      used.add(e.j);
      result.push(e);
    }
    for (const e of list) {
      if (result.length >= 16) break;
      if (e.loss && !result.includes(e)) result.push(e);
    }
    return result;
  }
  return { cost, pairs };
}

// Eight paired proposals. Break a tie in favour of preserving the base
// pattern. The neighbouring panel either yields depth, shares a width
// transfer or moves its coil with respect to the first.
export function jointSteps({ i, j, band }, rigs, coeffs, round, scale) {
  const h = 64 + 12 * band;
  const steps = [];
  function knot(rig) {
    const row = rig.points.reduce((a, b) => (Math.abs(a.h - h) < Math.abs(b.h - h) ? a : b));
    return clamp(Math.round((row.t - 0.18) * 4), 0, 3);
  }
  const x = knot(rigs[i]),
    y = knot(rigs[j]);
  function add(k, l, f, g) {
    const a = coeffs[i].slice(),
      b = coeffs[j].slice();
    a[k] = clamp(a[k] + f * scale, -1.25, 1.25);
    b[l] = clamp(b[l] + g * scale, -1.25, 1.25);
    steps.push([a, b]);
  }
  const zone = 10 + x,
    spread = 14 + x,
    other = 10 + y,
    move = 14 + y;
  const target = 10;
  for (const sign of [-1, 1]) {
    if (round >= 6) {
      const first = rigs[i].coil,
        second = rigs[j].coil;
      const d = h > 435 ? 20 : 14;
      add(d, d, sign, -sign);
      add(first ? 9 : spread, second ? 9 : move, sign, -sign);
      add(spread, move, sign * 0.22, -sign * 1.32);
      add(spread, move, sign * 1.32, -sign * 0.22);
      continue;
    }
    add(spread, move, sign, -sign);
    add(zone, other, sign, -sign);
    if (round === 0) add(target, target, sign, sign);
    else add(zone, move, sign, -sign);
    const k = round % 2 ? 18 : 19;
    if (h < 420 && round >= 2) add(spread, other, sign, -sign);
    else add(rigs[i].coil ? k : spread, rigs[j].coil ? k : move, sign, -sign);
  }
  return steps;
}
