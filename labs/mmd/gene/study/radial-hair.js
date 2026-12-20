import { specialLayer, sweepLayer } from "./hair-layers.js";
import { reparametrize } from "./lock-pattern.js";
import { MathUtils } from "three";

const { sin, cos, PI, hypot, max, min, abs } = Math;
const { smoothstep: ease, lerp, clamp } = MathUtils;
const tau = 2 * PI;
const cols = 13;
const names = [
  "左内刘海",
  "中央刘海",
  "右内刘海",
  "左外刘海",
  "右外刘海",
  "鬓角内片",
  "鬓角外片",
  "长鬓发",
  "短鬓发",
];
// A straight, slightly inclined axis in the tangent plane fixes the parting.
// The only displacement away from this axis is along one constant radial
// vector per lock. The first three meridians fan out at the brow, then taper
// back together. All points and widths use the same smooth arc coordinate.
// Columns: meridian yaw (deg), start/end transverse offsets, control polygon
// [drop, forward depth (0-4) or radius (5-8), half width, twist in degrees].
// prettier-ignore
const patterns=[
 [-27,20,70,[[-11,61,6,9],[16,124,20,6],[71,168,24,-4],[147,180,25,-5],[201,179,19,2],[239,173,9,14],[253,168,.35,28]]],
 [-19,17,83,[[-14,62,5,-19],[14,130,35,-14],[69,177,48,-12],[129,192,44,-10],[192,196,41,-6],[230,185,29,-1],[254,177,12,3],[269,162,.35,10]]],
 [27,-23,-85,[[-11,61,6,-9],[16,125,20,-6],[72,168,25,4],[149,181,25,5],[212,180,20,-2],[248,174,13,-12],[264,167,.35,-21]]],
 [12,-5,94,[[-11,61,5,-2],[11,130,28,-6],[70,164,52,-20],[131,168,55,-21],[184,153,45,-20],[218,131,25,-13],[234,111,.35,3]]],
 [12,-5,94,[[-11,61,5,-2],[11,130,28,-6],[70,164,52,-20],[131,168,55,-21],[184,153,45,-20],[218,131,25,-13],[234,111,.35,3]]],
 null, null, // Folded temples use the crown guides in hair-layers.js.
 [36,135,4,[[185,105,3,3],[239,148,23,-5],[304,170,30,-10],[350,131,28,-9],[388,113,26,-6],[434,191,26,-4],[471,218,22,-5],[498,205,15,5],[503,178,.35,25]]],
 [154,-140,-192,[[201,65,3,110],[265,90,18,119],[328,71,22,123],[379,43,22,125],[414,4,17,122],[436,-6,10,112],[443,23,.35,102]]]
];

function front(lock, piece, settings, depth) {
  const { id, sign } = piece;
  const [deg, lo, hi, keys] = patterns[id];
  const a = (sign * deg * PI) / 180;
  const h0 = keys[0][0],
    h1 = keys[keys.length - 1][0];
  const lean = (sign * (hi - lo)) / (h1 - h0);
  const scale = (h) => sign * lo + lean * (h - h0);
  const { scale: size, position } = piece.mesh.parent;
  // Sample the fitted skull once. A global offset avoids copying local
  // triangles and brow features into the smooth fringe.
  let offset = 0;
  if (id < 5) {
    for (const [x, h, base] of [
      [0, 140, 168],
      [35, 160, 167],
      [35, 200, 166],
    ]) {
      const z = depth(x * size.x, (226 - h) * size.y + position.y) / size.z;
      if (Number.isFinite(z)) offset += clamp(z - base, -14, 14) / 3;
    }
  }
  const polygon = keys.map(([h, z, w, angle]) => {
    const radius = id < 5 ? z / cos(a) + scale(h) * Math.tan(a) : z;
    return [h, radius, w, angle];
  });
  const at = reparametrize(polygon, (p, q) => hypot((p[0] - q[0]) * hypot(1, lean), p[1] - q[1]));
  const points = lock.frames.map(({ t }) => {
    const [h, radius, w, angle] = at(t);
    const f = ease(t, 0.04, 0.43);
    const fit = id < 5 ? offset + settings.gap - 5 : 0;
    const r = radius + f * (fit + (settings.bend - 1) * (24 - 52 * ease(t, 0.48, 1)));
    const spin =
      ((sign * settings.twist * angle * PI) / 180) * (id >= 7 ? settings.turns / 1.2 : 1);
    return { t, h, r, across: scale(h), w, spin };
  });
  return {
    a,
    lean,
    points,
    side: sign,
    title: (id > 4 ? (sign < 0 ? "左" : "右") : "") + names[id],
  };
}

// Beneath the central V, the two curtains move inwards then open towards
// the shoulders. Distinct phases keep adjacent helices from marching in step.
function rear(lock, { length, bend, twist, turns }) {
  const sign = lock.id < 11 ? -1 : 1,
    slot = lock.id % 11,
    inner = slot < 6;
  const j = inner ? slot : slot - 6,
    temple = inner && j === 5;
  const angle = inner ? [6, 19, 32, 46, 60, 83][j] : [0, 25, 43, 59, 74][j];
  const a = PI - (sign * angle * PI) / 180,
    back = cos(a) ** 2;
  const end = inner ? [984, 943, 966, 912, 948, 890][j] : [1030, 1040, 1020, 990, 967][j];
  const start = inner ? (temple ? 4 : 24) : -21;
  const phase = [0, 1.6, 3.8, 5.35, 2.3, 4.7][j] + (inner ? 1.2 : 0) + 0.17 * sign;
  const peak = inner ? 66 : j === 0 ? 56 : j === 1 ? 73 : 62;
  const points = lock.frames.map(({ t }) => {
    // Spend more of the available rows around the returned tip.
    const q = inner ? t : t + 0.085 * (t - t ** 7);
    const h = lerp(start, end, q);
    const dome = (temple ? 185 : inner ? 177 : 194) + (inner ? 36 : 46) * back;
    const root =
      dome * Math.sqrt(max(0.01, 1 - ((min(h, 169) - 169) / 196) ** 2)) - 12 * (1 - ease(h, 6, 84));
    const shoulder = ease(h, 239, 490) * (1 - ease(h, 499, 669));
    const fan = ease(h, 285, 750);
    const outer = !inner && j !== 0;
    const radius =
      root -
      (1 - back) * (sign > 0 ? 20 : 13) * ease(h, 0, 45) * (1 - ease(h, 100, 183)) +
      (inner ? 66 : 98) * fan +
      (1 - back) * (54 * fan + 44 * shoulder) +
      (inner ? -9 : 0) * ease(h, 40, 230) -
      (j === 0 && !inner ? 13 : 0) * (1 - ease(h, 540, 721)) +
      (inner ? 17 : 10) * ease(h, 744, 927);
    const slide = (temple ? 0.27 : angle > 70 ? 0.16 : 0) * (h - 160);
    const curtain = outer
      ? (j === 1 ? 48 : j === 2 ? 28 : 15) * ease(h, 146, 438) * (1 - ease(h, 438, 676))
      : 0;
    const wave = bend * ease(h, 465, 675);
    const run = clamp((h - 478) / (end - 478), 0, 1);
    const tip = inner ? 0 : ease(q, 0.822, 1);
    // Phase drives a helix in the transverse/radial plane. Material
    // spin is a separate rotation about the resulting tangent.
    const phi = phase + tau * turns * ((inner ? 0.79 : 1.12) * run + tip * 0.24);
    const coil = wave * (inner ? 9 : j === 0 ? 27 : 36) * (1 + 0.12 * ease(h, 775, 918));
    const hem = (inner ? 16 : j === 0 ? 36 : 18) * ease(h, 797, 978);
    const r =
      radius -
      (inner ? 0 : angle < 48 ? 5 : 0) * ease(h, 243, 333) * (1 - ease(h, 378, 486)) +
      coil * cos(phi) +
      hem +
      (inner ? -18 : j === 0 ? 15 : 26) * ease(h, 470, 632) * (1 - ease(h, 700, 860));
    const across =
      sign * (slide + curtain + coil * sin(phi) + (inner && j === 0 ? 24 * ease(h, 420, 600) : 0));
    const w =
      0.35 +
      peak *
        (0.78 + 0.22 * ease(q, 0.22, 0.5)) *
        (0.08 + 0.92 * ease(q, 0, 0.095)) *
        (1 - (inner ? 0.08 : 0.34) * ease(q, 0.58, 0.84)) *
        (1 - ease(q, inner ? 0.83 : 0.865, 1) ** 1.3);
    const spin =
      sign *
      twist *
      ((inner ? 0.09 : 0.11) * sin(t * 9 + phase) +
        tau * turns * (inner ? 0.05 : 0.69) * ease(q, 0.48, 1));
    // Only turn upwards when there is enough lateral motion.
    const hook = inner ? 0 : ease(abs(turns) * bend, 0, 0.9);
    const drop = h - hook * 75 * (max(0, q - 0.92) / 0.08) ** 2;
    return { t, h: drop + (length - 1) * max(0, drop - 352), r, across, w, spin };
  });
  return {
    a,
    side: sign,
    points,
    transport: true,
    layer: inner ? "lining" : j ? "curtain" : "core",
    title:
      !inner && j === 0
        ? "后发中缝长卷"
        : (sign < 0 ? "左" : "右") + (inner ? "后发内层 " + (j + 1) : "后发外层 " + j),
  };
}
function tuft(lock, settings) {
  // A negative X displacement towards the tip must also move forward
  // (+Z). Leave the plane oblique to the -45 degree inspection camera.
  const a = PI * 0.697;
  const points = lock.frames.map(({ t }) => {
    const b = lerp(-0.35, PI * 0.97, t);
    return {
      t,
      across: 0,
      h: -23 - 85 * sin(b),
      r: (83 * cos(b) - 61) / sin(a),
      w: 0.32 + 12 * (1 - ease(t, 0.61, 1)),
      spin: settings.twist * (1.52 + 0.12 * sin(t * 6)),
    };
  });
  return { points, a, side: 1, z: 48, title: "呆毛" };
}

export function pattern(lock, source, settings, depth) {
  const short = lock.kind === "face",
    hook = lock.kind === "tuft";
  const rig =
    specialLayer(lock, source, settings) ??
    (hook
      ? tuft(lock, settings)
      : short || lock.kind === "curl"
        ? front(lock, source, settings, depth)
        : rear(lock, settings));
  const range = short
    ? 6
    : hook
      ? 10
      : lock.kind === "curl"
        ? 15
        : rig.layer === "shield"
          ? 6
          : rig.layer === "arch"
            ? 11
            : 16;
  const roll =
    (short
      ? lock.id < 3
        ? 0.18
        : 0.13
      : hook
        ? 0.2
        : lock.kind === "curl"
          ? 0.21
          : rig.layer === "arch"
            ? 0.15
            : 0.39) * abs(settings.twist);
  for (const p of rig.points) {
    const f = ease(p.t, 0.06, 0.36) * (hook ? 1 : short ? ease(p.h, 57, 170) : ease(p.h, 124, 224));
    // Three overlapping low-frequency modes per channel. Zero at the root.
    p.basis = [0.31, 0.63, 0.97].map((v) => f * Math.exp(-0.5 * ((p.t - v) / 0.192) ** 2));
  }
  // Large yaw changes on the back destroy the small projected gaps.
  const limit =
    short || rig.layer === "shield"
      ? 0
      : hook
        ? 2
        : lock.kind === "curl"
          ? lock.id === 7
            ? 9
            : 6
          : 1.5;
  return { ...rig, range, roll, yaw: (rig.side * limit * PI * (settings.directions ?? 1)) / 180 };
}
export const zero = () => [0, 0, 0, 0, 0, 0, 0];
export function meridian(rig, coeff) {
  return rig.a + rig.yaw * coeff[6];
}
export function sample(rig, coeff) {
  return rig.points.map((p) => {
    const [u, v, w] = p.basis;
    return {
      ...p,
      r: p.r + rig.range * (u * coeff[0] + v * coeff[1] + w * coeff[2]),
      spin: p.spin + rig.roll * (u * coeff[3] + v * coeff[4] + w * coeff[5]),
    };
  });
}
// D = radial, U = transverse. In the inclined meridian the descent
// vector is (lean U - Y) / g and the unrolled width is (U + lean Y) / g.
// Rotate the latter about the true tangent; no sideways shear or arch.
export function sweep(rig, coeff) {
  const rows = sample(rig, coeff),
    data = new Float32Array(rows.length * cols * 3);
  // Pivot the complete bend plane around its root, preserving section
  // length and orthogonality at every row, including the first one.
  const a = meridian(rig, coeff),
    s = sin(a),
    c = cos(a);
  const root = rows[0],
    ds = sin(rig.a) - s,
    dc = cos(rig.a) - c;
  const ox = ds * root.r + dc * root.across;
  const oz = dc * root.r - ds * root.across + (rig.z || 0);

  if (rig.transport) return sweepLayer(rig, rows, a, ox, oz, data);
  let k = 0;
  for (let j = 0; j < rows.length; j++) {
    const { r, h, across, w, spin } = rows[j];
    const before = rows[max(0, j - 1)],
      after = rows[min(rows.length - 1, j + 1)];
    const dh = after.h - before.h,
      dr = after.r - before.r;
    const lean = rig.lean ?? (dh ? (after.across - before.across) / dh : 0);
    const g = hypot(1, lean);
    const norm = hypot(dh * g, dr);
    const f = norm ? sin(spin) / norm : 0;
    const x = s * r + c * across + ox,
      y = 226 - h,
      z = c * r - s * across + oz;
    const transverse = norm ? cos(spin) : 1;
    const uAxis = (transverse - lean * dr * f) / g;
    const dx = c * uAxis + s * dh * g * f,
      dy = (lean * transverse + dr * f) / g,
      dz = -s * uAxis + c * dh * g * f;
    for (let col = 0; col < cols; col++) {
      const u = (col / 6 - 1) * w * rig.side;
      data[k++] = x + dx * u;
      data[k++] = y + dy * u;
      data[k++] = z + dz * u;
    }
  }
  return data;
}
export function propose(rig, coeff, round, pair, step) {
  const next = coeff.slice();
  // Alternate pure bend, pure twist and coupled changes in each batch.
  const k = (pair + round) % 3;
  if (pair === 3 && rig.yaw) {
    next[6] = clamp(next[6] + step, -1.35, 1.35);
    return next;
  }
  if (!rig.roll) {
    if (pair < 3) next[k] = clamp(next[k] + step, -1.35, 1.35);
    else for (let j = 0; j < 3; j++) next[j] = clamp(next[j] + 0.5 * step, -1.35, 1.35);
    return next;
  }
  if (pair !== 1) next[k] = clamp(next[k] + step, -1.35, 1.35);
  if (pair !== 0) next[k + 3] = clamp(next[k + 3] + (pair === 3 ? -step : step), -1.35, 1.35);
  return next;
}
export function restraint(coeff) {
  return (
    coeff.reduce((s, x) => s + 5 * x * x, 0) +
    [0, 3].reduce((s, i) => s + 3 * (coeff[i] - 2 * coeff[i + 1] + coeff[i + 2]) ** 2, 0)
  );
}
