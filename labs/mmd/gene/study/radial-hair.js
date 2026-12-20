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
  const temple = inner && j === 5;
  const angle = fine ? [74, 16][j] : temple ? 87 : inner ? 6.3 + j * 13.5 : 7 + j * 17.35;
  const a = PI - (sign * angle * PI) / 180;
  const end = fine
    ? [866, 753][j]
    : inner
      ? [952, 980, 945, 907, 911, 859][j]
      : [1017, 965, 991, 937, 907][j];
  const start = fine ? 106 + j * 55 : temple ? 0 : inner ? 33 : -22;
  // Incline the temple and outermost sheets towards the back. Their
  // roots meet the side fringe and their tips clear the sleeve.
  const drift = temple ? 0.29 : !fine && angle > 70 ? 0.16 : 0;
  const phase = (inner ? 0.7 : 0) + 0.65 * j + 0.09 * sign;
  const points = lock.frames.map(({ t }) => {
    const h = lerp(start, end, t),
      f = ease(h, 251, 813);
    const s = ease(h, 260, 520);
    // A rounded occiput and a separate, fine loop traced in profile.
    // Keep the slower outer waves behind the shoulder rather than fanning
    // out over the sleeve. Blend the root cap into the fall before twisting.
    const back = cos(a) ** 2;
    const dome = (temple ? 192 : inner ? 181 : 195) + (inner ? 50 : 48) * back;
    const root =
      dome * Math.sqrt(max(0.01, 1 - ((min(h, 169) - 169) / 196) ** 2)) -
      10 * (1 - ease(h, 4, 81)) -
      (temple ? 29 * (1 - ease(h, 55, 161)) : 0);
    const fan = (inner ? 80 : 101) + 54 * (1 - back) + (fine ? 35 : 0);
    const wave =
      (inner ? 13 : fine ? 27 : 21) * s * sin((tau * (h - 306)) / (fine ? 285 : 395) + phase);
    const hook = ease(t, inner ? 0.77 : 0.8, 1);
    const inward = (inner ? 27 : 58) * sin(hook * 2.29);
    const r =
      root +
      fan * f -
      (fine ? 0 : 14) * back * ease(h, 235, 355) * (1 - ease(h, 389, 510)) +
      (fine ? 61 : inner ? 49 : 77) *
        ease(h, 238, 444) *
        (1 - ease(h, 466, 669)) *
        (1 - back) ** 1.6 +
      (wave - inward) * bend +
      (fine
        ? (j === 0 ? 48 : 59) *
            sin((tau * (h - (j === 0 ? 246 : 298))) / 333) *
            ease(h, 255, 328) *
            (1 - ease(h, 406, 534)) -
          25 * (1 - ease(t, 0, 0.17))
        : 0);
    // Leave a positive descent rate even for the shortest wisp.
    const drop = h - (inner ? 18 : fine ? 21 : 34) * ease(t, 0.885, 1);
    const peak = fine ? 13 : temple ? 67 : inner ? 60 : 64;
    const w =
      0.32 +
      peak *
        (0.74 + 0.26 * s) *
        (0.08 + 0.92 * ease(t, 0, fine ? 0.24 : 0.073)) *
        (1 - ease(t, 0.724, 1) ** 1.25);
    const spin =
      sign *
      twist *
      (inner
        ? 0.31 * s * sin(tau * t + phase)
        : tau * turns * (fine ? 0.59 : 0.5) * ease(t, fine ? 0.37 : 0.43, 1) +
          (fine ? 0.08 : 0.23) * s * sin(10 * t + phase) +
          (fine ? 0.72 : 0));
    const across =
      sign *
      (drift * (h - 165) + (temple ? 0 : inner ? 18 : j === 0 ? -23 : 31) * ease(t, 0.82, 1));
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
  const rig = hook
    ? tuft(lock, settings)
    : short || lock.kind === "curl"
      ? front(lock, source, settings, depth)
      : rear(lock, settings);
  const range = short ? 6 : hook ? 10 : lock.kind === "curl" ? 15 : 22;
  const roll =
    (short ? (lock.id < 3 ? 0.18 : 0.13) : hook ? 0.2 : lock.kind === "curl" ? 0.21 : 0.39) *
    abs(settings.twist);
  for (const p of rig.points) {
    const f = ease(p.t, 0.06, 0.36) * (hook ? 1 : short ? ease(p.h, 57, 170) : ease(p.h, 124, 224));
    // Three overlapping low-frequency modes per channel. Zero at the root.
    p.basis = [0.31, 0.63, 0.97].map((v) => f * Math.exp(-0.5 * ((p.t - v) / 0.192) ** 2));
  }
  const yaw = short
    ? 0
    : hook
      ? 2
      : lock.kind === "curl"
        ? lock.id === 7
          ? 9
          : 6
        : lock.kind === "wisps"
          ? 11
          : 5;
  return { ...rig, range, roll, yaw: (rig.side * yaw * PI * (settings.directions ?? 1)) / 180 };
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
