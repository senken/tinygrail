import { localShape, prepareRear } from "./rear-fit.js";
import { attach, ringlet, wind } from "./ringlet.js";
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
// The five fringe rails are registered to the inner silhouette on the
// brow. Their tips turn across the face as well as back towards the skin.
// [drop, forward depth, half width, roll in degrees, transverse X].
// Each pattern specifies the yaw of its undeformed cross section.
// prettier-ignore
const outer=[[-11,61,5,-2,8],[11,116,29,-13,30],[70,152,51,-28,77],[122,154,45,-26,101],[174,145,36,-20,109],[216,121,21,-17,122],[242,90,.35,-8,137]];
// prettier-ignore
const patterns=[
 [-27,[[-11,61,6,9,-9],[16,124,24,6,-29],[71,168,32,-4,-42],[134,184,27,-5,-43],[192,184,20,0,-37],[235,175,13,7,-29],[258,154,.35,13,-15]]],
 [-19,[[-14,62,5,-19,-5],[14,130,35,-14,-14],[69,177,52,-12,-15],[129,197,56,-10,-12],[186,202,48,-9,-8],[220,199,36,-8,-4],[245,196,23,-6,4],[263,186,11,-3,16],[271,172,.35,0,33]]],
 [27,[[-11,61,6,-9,10],[16,125,23,-6,28],[72,169,29,4,35],[146,190,25,5,31],[201,188,22,0,26],[237,181,16,-9,14],[259,166,9,-12,-6],[268,144,.35,-15,-22]]],
 [12,outer],
 [12,outer],
 null, null, // Folded temples use the crown guides in hair-layers.js.
 [24,[[185,40,3,3,169],[239,52,17,-5,161],[293,38,20,-14,152],[321,8,23,-16,146],[358,1,32,-19,127],[390,33,33,-8,110],[412,81,34,9,107],[430,119,32,17,113],[462,145,28,25,131],[493,151,17,26,138],[510,136,.35,25,115]]],
 [56,[[108,88,2,-4,135],[162,93,11,-11,150],[216,68,13,-14,157],[269,37,15,0,153],[312,14,12,6,140],[339,23,12,16,133],[365,46,14,26,134],[394,83,16,37,139],[420,113,17,48,143],[453,140,15,57,151],[479,143,10,43,151],[495,133,.35,24,135]]]
];

function front(lock, piece, settings, depth) {
  const { id, sign } = piece;
  const [deg, keys] = patterns[id];
  const a = (sign * deg * PI) / 180;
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
  const polygon = keys.map(([h, z, w, angle, x]) => {
    x *= sign;
    return [h, sin(a) * x + cos(a) * z, w, angle, cos(a) * x - sin(a) * z];
  });
  const at = reparametrize(polygon, (p, q) => hypot(p[0] - q[0], p[1] - q[1], p[4] - q[4]));
  const points = lock.frames.map(({ t }) => {
    const [h, radius, w, angle, across] = at(t);
    const f = ease(t, 0.04, 0.43);
    const fit = id < 5 ? offset + settings.gap - 5 : 0;
    const r = radius + f * (fit + (settings.bend - 1) * (24 - 52 * ease(t, 0.48, 1)));
    const spin = (sign * settings.twist * angle * PI) / 180;
    return { t, h, r, across, w, spin };
  });
  return {
    a,
    frontAtlas: true,
    transport: true,
    points,
    side: sign,
    title: (id > 4 ? (sign < 0 ? "左" : "右") : "") + names[id],
  };
}

// Side view guides in local units [drop, lateral depth, posterior
// distance, half width, roll]. Keep the long coil below the shoulders.
// prettier-ignore
const sidePath=[
 [0,62,-36,5,0],[64,173,12,48,12],[138,191,47,46,17],[198,195,78,39,15],
 [259,200,92,40,12],[313,209,106,37,0],[370,224,133,31,-10],
 [409,240,165,28,-12],[458,259,211,29,-12],[506,273,238,34,-6],
 [568,312,192,42,2],[626,326,140,51,12]
];
const sideAt = reparametrize(sidePath, (p, q) => q[0] - p[0]);
// Beneath the central V, the two curtains move inwards then open towards
// the shoulders. Distinct phases keep adjacent helices from marching in step.
function rear(lock, settings) {
  const { length, bend, twist } = settings;
  const sign = lock.id < 11 ? -1 : 1,
    slot = lock.id % 11,
    inner = slot < 6;
  const j = inner ? slot : slot - 6,
    temple = inner && j === 5;
  const angle = inner ? [6, 19, 32, 46, 60, 83][j] : [0, 25, 43, 59, 74][j];
  const a = PI - (sign * angle * PI) / 180,
    back = cos(a) ** 2;
  const end = inner ? [984, 943, 966, 912, 948, 890][j] : [1086, 1070, 1035, 1013, 1005][j];
  const coil = inner ? null : ringlet(j, sign, a, end, settings);
  const outerSweep = !inner && j === 4;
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
      // Leave space underneath the fitted rear shield at the crown.
      (!inner && j < 2 ? 10 * ease(h, -16, 44) * (1 - ease(h, 92, 175)) : 0) -
      (1 - back) * (inner ? 16 : sign > 0 ? 12 : 13) * ease(h, 0, 62) * (1 - ease(h, 95, 203)) +
      // Spread the turn from the part over several sheets. The positive
      // oblique in the drawing is slightly fuller near the part.
      (outer ? (sign > 0 ? 6 : 1) * ease(h, -21, 3) * (1 - ease(h, 4, 104)) : 0) +
      (inner ? 66 : 98) * fan +
      (1 - back) * (54 * fan + 44 * shoulder) +
      (inner ? -9 : 0) * ease(h, 40, 230) -
      (j === 0 && !inner ? 13 : 0) * (1 - ease(h, 540, 721)) +
      (inner ? 17 : 10) * ease(h, 744, 927);
    const slide = (temple ? 0.27 : angle > 70 ? 0.16 : 0) * (h - 160);
    const curtain = outer
      ? (j === 1 ? 48 : j === 2 ? 28 : 15) * ease(h, 146, 438) * (1 - ease(h, 438, 676))
      : 0;
    const wave = inner ? 9 * bend * ease(h, 465, 675) : 0;
    const run = clamp((h - 478) / (end - 478), 0, 1);
    // Only the lining has a shallow wave. The outer sheets follow
    // their own cylindrical paths below the shoulders.
    const phi = phase + tau * 0.95 * run;
    const hem = (inner ? 16 : j === 0 ? 36 : 18) * ease(h, 797, 978);
    let r =
      radius -
      (inner ? 0 : angle < 48 ? 5 : 0) * ease(h, 243, 333) * (1 - ease(h, 378, 486)) +
      wave * cos(phi) +
      hem +
      (inner ? -18 : j === 0 ? 15 : 26) * ease(h, 470, 632) * (1 - ease(h, 700, 860));
    let across =
      sign * (slide + curtain + wave * sin(phi) + (inner && j === 0 ? 24 * ease(h, 420, 600) : 0));
    let w =
      0.35 +
      peak *
        (0.78 + 0.22 * ease(q, 0.22, 0.5)) *
        (0.08 + 0.92 * ease(q, 0, 0.095)) *
        (1 - (inner ? 0.08 : 0.34) * ease(q, 0.58, 0.84)) *
        (1 - ease(q, inner ? 0.83 : 0.865, 1) ** 1.3);
    if (coil) w *= 1 - (outerSweep ? 0.13 : 0.14) * ease(h, 434, 564);
    let spin = sign * twist * (inner ? 0.09 : 0.11) * sin(t * 9 + phase);
    if (outerSweep && h < 655) {
      const [, x, rearDepth, width, roll] = sideAt(clamp(h / sidePath.at(-1)[0], 0, 1));
      // The negative profile crosses behind the ear earlier and its
      // visible sweep passes farther behind the shoulder.
      const d = rearDepth + (sign < 0 ? 17 * ease(h, 285, 419) * (1 - ease(h, 479, 560)) : 0);
      const weight = ease(h, -15, 55) * (1 - ease(h, 498, 655));
      r = lerp(r, sin(a) * sign * x - cos(a) * d, weight);
      across = lerp(across, cos(a) * sign * x + sin(a) * d, weight);
      w = lerp(w, width, weight);
      spin = lerp(spin, (sign * twist * roll * PI) / 180, weight);
    }
    // The lining follows the neck. Avoid punching through the diagonal
    // curtain before its curl starts to return.
    if (temple) {
      r -= 29 * ease(h, 103, 229) * (1 - ease(h, 325, 580));
      // Keep the lining behind the returning fold over the shoulder.
      r -= 36 * ease(h, 396, 505) * (1 - ease(h, 600, 697));
      const drift = ease(h, 272, 486) * (1 - ease(h, 488, 691));
      across += sign * (5 * drift - 15 * ease(h, 150, 265) * (1 - ease(h, 285, 398)));
      w *= 1 - 0.21 * drift;
    }
    if (inner && j === 4) {
      const depth = ease(h, 180, 305) * (1 - ease(h, 445, 592));
      r -= 16 * depth;
      across += sign * 12 * depth;
    }
    if (outer && j === 3) {
      const pull = ease(h, 174, 410) * (1 - ease(h, 485, 630));
      r += 9 * ease(h, -4, 37) * (1 - ease(h, 81, 150)) - 9 * pull;
      spin += sign * twist * 0.23 * ease(h, -20, 60) * (1 - ease(h, 156, 265));
      across += sign * 41 * pull;
    }
    // Only turn upwards when there is enough lateral motion.
    const hook = coil ? ease(coil.R, 0, 30) * ease(abs(coil.turns), 0, 0.65) : 0;
    const drop = h - hook * 68 * (max(0, q - 0.91) / 0.09) ** 2;
    const p = { t, h: drop + (length - 1) * max(0, drop - 352), r, across, w, spin };
    if (coil) p.drop = h;
    return p;
  });
  return {
    a,
    side: sign,
    points,
    transport: true,
    sideSweep: outerSweep,
    coil,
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

export function pattern(lock, source, settings, depth, index) {
  const short = lock.kind === "face",
    hook = lock.kind === "tuft";
  const rig =
    specialLayer(lock, source, settings) ??
    (hook
      ? tuft(lock, settings)
      : short || lock.kind === "curl"
        ? front(lock, source, settings, depth)
        : rear(lock, settings));
  prepareRear(lock, rig, settings, index);
  if (rig.coil) attach(rig.coil, rig.points);
  const range = short
    ? 6
    : hook
      ? 10
      : lock.kind === "curl"
        ? lock.id === 7
          ? 9
          : 15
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
          : rig.coil
            ? 0.075
            : rig.layer === "arch"
              ? 0.15
              : 0.39) * abs(settings.twist);
  // The shoulder modes start below the occiput. Give the visible
  // posterior layers two independent radial bends above this point.
  const dome = rig.layer === "shield" || rig.layer === "curtain";
  for (const p of rig.points) {
    const anchor = dome ? ease(p.h, rig.points[0].h, 10) : 0;
    p.crown = anchor * (1 - ease(p.h, 5, 122)) * 0.63;
    p.occiput = anchor * ease(p.h, 5, 107) * (1 - ease(p.h, 129, 270));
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
            ? 4
            : 6
          : 1.5;
  const guides = rig.points;
  return {
    ...rig,
    kind: lock.kind,
    partId: lock.id,
    guides,
    points: rig.coil ? guides.map((p) => wind(rig.coil, p)) : guides,
    dome,
    range,
    roll,
    yaw: (rig.side * limit * PI * (settings.directions ?? 1)) / 180,
  };
}
export const zero = () => Array(21).fill(0);
export function meridian(rig, coeff) {
  return rig.a + rig.yaw * coeff[6];
}
export function sample(rig, coeff, detail) {
  return rig.guides.map((row) => {
    const guided = rig.coil
      ? wind(rig.coil, row, coeff[2], coeff[9], coeff[19], detail?.lead)
      : row;
    const p = rig.rear?.enabled ? localShape(rig, guided, coeff) : guided;
    const [u, v, w] = p.basis;
    // Translate the entire free axis, never individual turns.
    const shift = rig.coil
      ? u * coeff[0] * (1 - ease(row.drop, 310, rig.coil.start)) +
        coeff[1] * ease(row.drop, 268, rig.coil.start)
      : u * coeff[0] + v * coeff[1] + w * coeff[2];
    const point = {
      ...p,
      r: p.r + 14 * (p.crown * coeff[7] + p.occiput * coeff[8]) + rig.range * shift,
      spin: p.spin + rig.roll * (u * coeff[3] + v * coeff[4] + w * coeff[5]),
    };
    if (detail) {
      const a = meridian(rig, coeff);
      shapeEnd(rig, a, point, detail);
      if (detail.visual) visualShape(rig, a, point, detail.visual);
    }
    return point;
  });
}
// Additional low-frequency modes for residual fitting. Keep the scalp and
// the six-pass coefficients unchanged. All distances are in model units.
function shapeEnd(rig, a, p, { hook = 0, drop = 0, reach = 0, depth = 0, rise = 0, lift = 0 }) {
  const { t, h } = p;
  if (rig.coil) {
    const u = p.orbit?.t ?? 0;
    p.h += drop * ease(u, 0.36, 0.92) - rise * (max(0, u - 0.86) / 0.14) ** 2;
    p.w *= 1 + rise * 0.003 * ease(u, 0.76, 0.96) * (1 - ease(u, 0.965, 1));
    return;
  }
  const ear = rig.arc === "ear";
  const bend =
    ease(h, ear ? 82 : 159, ear ? 209 : 327) * (1 - ease(h, ear ? 260 : 352, ear ? 324 : 478));
  const end = ease(t, 0.876, 1);
  const dx = -rig.side * reach * end;
  const dz = depth * bend + lift * ease(t, 0.835, 0.965);
  p.r += dx * sin(a) + dz * cos(a);
  p.across += dx * cos(a) - dz * sin(a);
  p.h += drop * ease(t, 0.797, 0.944) - hook * 36 * (max(0, t - 0.92) / 0.08) ** 2;
  p.w *= 1 - hook * 0.46 * ease(t, 0.84, 0.947) * (1 - ease(t, 0.966, 1));
}

// Residual modes selected by the visual critic. All amplitudes are
// normalised, bounded in the caller, and zero at the scalp. The critic
// never writes vertex coordinates or overrides the transported frame.
function visualShape(rig, a, p, { width = 0, fan = 0, curl = 0, length = 0, spread = 0 }) {
  const { t, h } = p;
  if (rig.coil) {
    const u = p.orbit?.t ?? 0;
    const bottom = ease(u, 0.52, 0.95);
    p.w *= 1 + width * 0.16 * ease(u, 0, 0.44) * (1 - ease(u, 0.94, 1));
    p.h += bottom * (length * 19 + spread * 18 * (rig.partId % 2 ? 1 : -1));
    return;
  }
  const side = rig.side;
  const front = rig.kind === "face";
  const small = rig.kind === "curl" && rig.partId === 8;
  const arch = !!rig.arc;
  const mid = ease(t, 0.08, 0.46) * (1 - ease(t, 0.71, 1));
  const tail = ease(t, 0.28, 0.96);
  p.w *= 1 + width * (arch ? 0.52 : front ? 0.125 : 0.23) * mid;
  if (rig.kind === "tuft") {
    p.h += length * 16 * tail + curl * 14 * mid;
    p.r += fan * 24 * tail + curl * 20 * ease(t, 0.68, 1);
  } else if (rig.layer === "shield") {
    p.r += fan * 10 * ease(h, 0, 108) * (1 - ease(h, 180, 395));
  } else {
    p.h += length * (front ? 9 : small ? 44 : 12) * tail;
    let dx = side * (front ? 9 : arch ? 13 : 20) * fan * mid;
    let dz = fan * (front ? 3 : arch ? 23 : 6) * mid;
    if (rig.kind === "curl" && !small) {
      // Preserve the collar contact. Bend the loose portions on either
      // side of it, and ease back to the measured hook tip.
      const free = 1 - ease(t, 0.38, 0.56) + ease(t, 0.74, 0.84);
      dx *= free;
      dz *= free;
      const wave = ease(t, 0.68, 0.84) * (1 - ease(t, 0.84, 0.99));
      dx += side * curl * 16 * wave;
      dz += curl * 4 * wave;
      p.w *= 1 + abs(curl) * 0.16 * wave;
    } else if (small) {
      // A separate, shorter return behind the long lock.
      dx += side * curl * (39 * ease(t, 0.9, 1) - 22 * ease(t, 0.52, 0.93));
      p.h -= abs(curl) * (43 * ease(t, 0.5, 0.935) + 32 * (max(0, t - 0.916) / 0.084) ** 2);
      p.w *= 1 - 0.34 * abs(curl) * ease(t, 0.79, 0.94) * (1 - ease(t, 0.98, 1));
    } else if (front) {
      dx -= side * curl * 12 * ease(t, 0.67, 1);
      dz += curl * 5 * mid;
    } else {
      dx += side * curl * 19 * (ease(t, 0.21, 0.45) - 2 * ease(t, 0.45, 0.75) + ease(t, 0.75, 1));
      dz += curl * 12 * mid;
    }

    p.r += dx * sin(a) + dz * cos(a);
    p.across += dx * cos(a) - dz * sin(a);
  }
}

// Cut a tapered notch into a single leaf. Re-sample each longitudinal
// rail monotonically so the V is geometry in all views, including depth.
function splitTip(data, amount) {
  const stride = cols * 3,
    last = data.length / stride - 1;
  const span = Math.ceil(last * 0.4);
  for (let j = last; j > last - span; j--) {
    const v = (j - last + span) / span;
    for (let k = 0; k < cols; k++) {
      const cut = k <= 7 ? (k / 7) ** 1.7 : 1 - (k - 7) * 0.088;
      const q = j - amount * span * 0.51 * cut * v ** 1.36;
      const row = Math.floor(q);
      for (let d = k * 3; d < k * 3 + 3; d++) {
        const n = row * stride + d;
        if (row < j) data[j * stride + d] = lerp(data[n], data[n + stride], q - row);
      }
      // Shorter second tine lifts away from the cheek on the return.
      data[j * stride + k * 3 + 1] += amount * 21 * v ** 3 * ease(k, 7, 12);
    }
  }
}
// Transport width along the spatial guides. Only the tuft follows a fixed plane.
export function sweep(rig, coeff, detail) {
  const rows = sample(rig, coeff, detail),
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

  if (rig.transport) {
    sweepLayer(rig, rows, a, ox, oz, data);
    if (detail?.fork) splitTip(data, detail.fork);
    return data;
  }
  let k = 0;
  for (let j = 0; j < rows.length; j++) {
    const { r, h, across, w, spin } = rows[j];
    const before = rows[max(0, j - 1)],
      after = rows[min(rows.length - 1, j + 1)];
    const dh = after.h - before.h,
      dr = after.r - before.r;
    const norm = hypot(dh, dr);
    const f = norm ? sin(spin) / norm : 0;
    const x = s * r + c * across + ox,
      y = 226 - h,
      z = c * r - s * across + oz;
    const uAxis = norm ? cos(spin) : 1;
    const dx = c * uAxis + s * dh * f,
      dy = dr * f,
      dz = -s * uAxis + c * dh * f;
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
  if (rig.rear?.enabled && pair === 1 && (!rig.coil || round % 3 !== 1)) {
    const j = 10 + (round % 4);
    next[j] = clamp(next[j] + step, -1.25, 1.25);
    return next;
  }
  // Alternate pure bend, pure twist and coupled changes in each batch.
  const k = (pair + round) % 3;
  if (rig.coil && pair === 1 && k === 2) {
    next[9] = clamp(next[9] + step, -1.35, 1.35);
    return next;
  }
  if (pair === 3 && rig.dome && round % 3 !== 2) {
    const slot = 7 + (round % 3);
    next[slot] = clamp(next[slot] + step, -1.35, 1.35);
    return next;
  }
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
export function restraint(coeff, coil) {
  return (
    coeff.reduce((s, x) => s + 5 * x * x, 0) +
    (coil ? [3] : [0, 3]).reduce(
      (s, i) => s + 3 * (coeff[i] - 2 * coeff[i + 1] + coeff[i + 2]) ** 2,
      0
    )
  );
}
