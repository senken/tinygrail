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
// Every strip lives in one fixed meridian. Its two ink edges are measured
// along the transverse axis. Neither edge is a search variable.
function front(lock, piece, settings, depth) {
  const { id, sign, vertices, profile, layer } = piece;
  const a = (sign * [0, 0, 0, 26, 26, 49, 66, 42, 66][id] * PI) / 180;
  const { scale, position } = lock.mesh.parent;
  const points = lock.frames.map(({ t }, j) => {
    const i = (j * cols + 6) * 3;
    const x = vertices[i],
      h = 226 - vertices[i + 1],
      z = vertices[i + 2];
    const across = x * cos(a) - z * sin(a);
    const half = hypot(vertices[i - 18] - x, vertices[i - 16] - z);
    return { t, h, across, half, ink: profile(t).width, r: x * sin(a) + z * cos(a) };
  });
  const peak = max(...points.map((p) => p.half)),
    ink = max(...points.map((p) => p.ink));
  for (const p of points) {
    const { t, h } = p;
    if (id === 5 || id === 6)
      p.across += sign * (id === 5 ? 8 : 12) * ease(h, 115, 220) * (1 - ease(t, 0.76, 1));
    const across = p.across;
    // Retain the fine taper of the drawing. Blend in the part-specific
    // paper pattern near roots and forks where the alpha run is ambiguous.
    const weight = (id === 5 || id === 6 ? 0.26 : 0.5) * ease(t, 0, 0.23) * (1 - ease(t, 0.72, 1));
    p.w =
      max(0.25, lerp(p.half, (peak * p.ink) / ink, weight)) *
      (id === 5 || id === 7 ? 1.12 : id < 5 ? 0.96 : 1);
    const f = ease(t, 0.07, 0.38);
    if (id < 7) {
      const x = sin(a) * p.r + cos(a) * across;
      const dome = 202 * Math.sqrt(max(0, 1 - (x / 185) ** 2 - ((177 - h) / 205) ** 2));
      const outer = sin(a) * x + cos(a) * dome;
      const clearance = (settings.gap + layer + 6) * (1 - 0.31 * ease(h, 170, 260));
      const skin =
        id < 5 ? depth(x * scale.x, (226 - h) * scale.y + position.y) / scale.z : -Infinity;
      p.r = lerp(p.r, outer + lerp(-5, layer + 3, ease(h, 3, 65)), 1 - ease(h, 58, 149));
      if (Number.isFinite(skin))
        p.r = lerp(
          p.r,
          sin(a) * x + cos(a) * (skin + clearance),
          ease(h, 60, 144) * (id < 3 ? 1 : 0.6)
        );
      p.r +=
        (settings.bend - 1) * f * (24 - 56 * ease(t, 0.52, 1)) +
        (id === 1 ? 5 : id === 5 ? 10 : id === 6 ? 11 : 2) * f;
      p.spin =
        settings.twist *
        (id < 3 ? [0.18, -0.13, 0.15][id] : sign * 0.12) *
        sin(4.8 * ease(t, 0.1, 1));
    } else {
      const long = id === 7;
      const fall = ease(t, 0.23, 0.73);
      p.r += fall * (long ? -6 : 20) + settings.bend * 13 * sin(tau * t) * f;
      p.across -= sign * fall * (long ? 3 : 40);
      if (long) p.h -= 10 * ease(t, 0.8, 1) + 15 * ease(t, 0.94, 1);
      p.spin =
        sign * settings.twist * (long ? 1 : -1) * tau * 0.38 * settings.turns * ease(t, 0.25, 1);
    }
  }
  // Round transitions in the rest bend, never translate individual vertices.
  for (let n = 0; n < 7; n++) {
    const old = points.map((p) => p.r);
    for (let j = 1; j < points.length - 1; j++)
      points[j].r = (old[j - 1] + old[j] * 2 + old[j + 1]) / 4;
  }
  return { a, points, side: sign, title: (id > 4 ? (sign < 0 ? "左" : "右") : "") + names[id] };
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
    : source.profile
      ? front(lock, source, settings, depth)
      : rear(lock, settings);
  const range = short ? 7 : hook ? 13 : lock.kind === "curl" ? 14 : 22;
  const roll = (short ? 0.115 : hook ? 0.2 : 0.39) * abs(settings.twist);
  for (const p of rig.points) {
    const f = ease(p.t, 0.06, 0.36) * (hook ? 1 : short ? ease(p.h, 84, 173) : ease(p.h, 124, 224));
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
// For D=(sin a,0,cos a) and U=(cos a,0,-sin a), the spine tangent
// is dr D - dh Y. Rotating U about this tangent gives a unit chord.
// The fixed left/right distances therefore survive even a full turn.
export function sweep(rig, coeff) {
  const rows = sample(rig, coeff),
    data = new Float32Array(rows.length * cols * 3);
  const s = sin(rig.a),
    c = cos(rig.a);
  let k = 0;
  for (let j = 0; j < rows.length; j++) {
    const { r, h, across, w, spin } = rows[j];
    const before = rows[max(0, j - 1)],
      after = rows[min(rows.length - 1, j + 1)];
    const dh = after.h - before.h,
      dr = after.r - before.r;
    const norm = hypot(dh, dr);
    const f = norm ? sin(spin) / norm : 0;
    const x = s * r + c * across,
      y = 226 - h,
      z = c * r - s * across + (rig.z || 0);
    const transverse = norm ? cos(spin) : 1;
    const dx = c * transverse + s * dh * f,
      dy = dr * f,
      dz = -s * transverse + c * dh * f;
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
