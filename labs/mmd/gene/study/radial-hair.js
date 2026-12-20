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
 [12,-5,94,[[-11,61,5,-2],[11,130,28,-6],[70,171,57,-24],[131,177,59,-24],[184,159,47,-20],[218,138,25,-13],[234,111,.35,3]]],
 [12,-5,94,[[-11,61,5,-2],[11,130,28,-6],[70,171,57,-24],[131,177,59,-24],[184,159,47,-20],[218,138,25,-13],[234,111,.35,3]]],
 [99,-121,-125,[[16,18,5,25],[42,88,45,26],[91,143,71,32],[150,154,68,39],[193,151,52,58],[243,145,34,77],[282,135,33,81],[311,110,21,71],[324,75,.35,55]]],
 [103,-50,-129,[[4,41,7,27],[34,109,41,30],[107,164,64,31],[185,166,63,31],[263,151,45,50],[310,130,43,40],[338,78,29,19],[352,49,.35,9]]],
 [101,-32,-189,[[185,136,3,9],[240,164,23,18],[307,145,35,26],[366,106,33,46],[406,80,32,69],[449,101,30,100],[480,112,24,139],[502,90,13,169],[505,54,.35,190]]],
 [94,-2,-146,[[201,150,3,0],[265,184,21,-14],[327,166,31,-30],[386,128,25,-53],[438,121,21,-102],[463,133,12,-147],[470,161,.35,-180]]]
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

// Two staggered fans. The inner layer provides continuous coverage. Longer
// wavelength, shared phase and gradual twist on the outer layer keep the
// locks ordered. No branch splitting or independent free-space splines.
function rear(lock, { length, bend, twist, turns }) {
  const fine = lock.kind === "wisps",
    id = lock.id;
  const sign = id < (fine ? 2 : 11) ? -1 : 1;
  const slot = id % (fine ? 2 : 11),
    inner = !fine && slot < 6,
    j = inner || fine ? slot : slot - 6;
  const angle = fine ? [85, 73][j] : inner ? 7.7 + j * 15.45 : 9 + j * 17.7;
  const a = PI - (sign * angle * PI) / 180;
  const end = fine
    ? [866, 753][j]
    : inner
      ? [952, 980, 945, 907, 911, 859][j]
      : [1017, 965, 991, 937, 907][j];
  const start = fine ? 107 + j * 70 : inner ? 42 : -16;
  const phase = (inner ? 0.7 : 0) + 0.53 * j + 0.09 * sign;
  const points = lock.frames.map(({ t }) => {
    const h = lerp(start, end, t),
      f = ease(h, 251, 813);
    const s = ease(h, 260, 520);
    const dome =
      (inner ? 199 : 198 + 7 * ease(h, -6, 52) + 16 * ease(h, 76, 189)) -
      16 * sin(a) ** 2 +
      (inner ? 14 : 12) * cos(a) ** 2 * ease(h, 83, 169) * (1 - ease(h, 183, 326)) -
      (fine ? 34 * (1 - ease(t, 0.02, 0.18)) : 0);
    const root = dome * Math.sqrt(max(0.015, 1 - ((min(h, 177) - 177) / 205) ** 2));
    const fan = (inner ? 97 : 124) + (fine ? 32 : 0) + sin(a) ** 2 * 32;
    const wave =
      (inner ? 15 : fine ? 45 : 27) * s * sin((tau * (h - 303)) / (fine ? 266 : 350) + phase);
    const hook = ease(t, inner ? 0.77 : 0.8, 1);
    const inward = (inner ? 27 : 58) * sin(hook * 2.29);
    const r =
      root +
      fan * f +
      (wave - inward) * bend +
      (fine && j === 0
        ? 17 * sin(tau * t * 2.5) * ease(t, 0, 0.16) * (1 - ease(t, 0.21, 0.38))
        : 0);
    const drop = h - (inner ? 18 : 36) * ease(t, 0.938, 1);
    const peak = fine ? 16 : inner ? 60 : 63;
    const w =
      0.32 +
      peak *
        (0.6 + 0.4 * s) *
        (0.07 + 0.93 * ease(t, 0, fine ? 0.24 : 0.18)) *
        (1 - ease(t, 0.724, 1) ** 1.25);
    const spin =
      sign *
      twist *
      (inner
        ? 0.31 * s * sin(tau * t + phase)
        : tau * turns * (fine ? 0.86 : 0.69) * ease(t, fine ? 0.16 : 0.4, 1) +
          0.23 * s * sin(10 * t + phase));
    const across = sign * (inner ? 34 : j === 0 ? -40 : 57) * ease(t, 0.84, 1);
    return { t, h: drop + (length - 1) * max(0, drop - 352), r, spin, across, w };
  });
  return {
    a,
    points,
    side: sign,
    title:
      (sign < 0 ? "左" : "右") + (fine ? "散发" : inner ? "后发内层" : "后发外层") + " " + (j + 1),
  };
}
function tuft(lock, settings) {
  const points = lock.frames.map(({ t }) => {
    const b = lerp(-0.35, PI * 0.97, t);
    return {
      t,
      across: 0,
      h: -23 - 85 * sin(b),
      r: 76 * cos(b) - 52,
      w: 0.32 + 10 * (1 - ease(t, 0.61, 1)),
      spin: settings.twist * (0.91 + 0.18 * sin(6 * t)),
    };
  });
  return { points, a: PI * 0.395, side: 1, z: 70, title: "呆毛" };
}

export function pattern(lock, source, settings, depth) {
  const short = lock.kind === "face",
    hook = lock.kind === "tuft";
  const rig = hook
    ? tuft(lock, settings)
    : short || lock.kind === "curl"
      ? front(lock, source, settings, depth)
      : rear(lock, settings);
  const range = short ? 6 : hook ? 13 : lock.kind === "curl" ? 10 : 22;
  const roll =
    (short ? (lock.id < 3 ? 0.18 : 0.13) : hook ? 0.2 : lock.kind === "curl" ? 0.21 : 0.39) *
    abs(settings.twist);
  for (const p of rig.points) {
    const f = ease(p.t, 0.06, 0.36) * (hook ? 1 : short ? ease(p.h, 57, 170) : ease(p.h, 124, 224));
    // Three overlapping low-frequency modes per channel. Zero at the root.
    p.basis = [0.31, 0.63, 0.97].map((v) => f * Math.exp(-0.5 * ((p.t - v) / 0.192) ** 2));
  }
  return { ...rig, range, roll };
}
export const zero = () => [0, 0, 0, 0, 0, 0];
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
  const s = sin(rig.a),
    c = cos(rig.a);
  const lean = rig.lean || 0,
    g = hypot(1, lean);
  let k = 0;
  for (let j = 0; j < rows.length; j++) {
    const { r, h, across, w, spin } = rows[j];
    const before = rows[max(0, j - 1)],
      after = rows[min(rows.length - 1, j + 1)];
    const dh = after.h - before.h,
      dr = after.r - before.r;
    const norm = hypot(dh * g, dr);
    const f = norm ? sin(spin) / norm : 0;
    const x = s * r + c * across,
      y = 226 - h,
      z = c * r - s * across + (rig.z || 0);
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
