import { MathUtils, Vector3 } from "three";

const { smoothstep: ease, clamp } = MathUtils;
const { sin, cos, PI, abs, min, max } = Math;
const tau = 2 * PI;

// Shoulder exit [drop, outward X, posterior depth], cylinder radius,
// starting azimuth, handedness in mirrored coordinates. The two sides
// have opposite world handedness. No texture or roll angle enters here.
// prettier-ignore
const exits=[
 [595,0,321,48,-1.31,1],
 [538,109,284,56,-1.80,1],
 [529,191,250,56,-1.22,1],
 [540,273,193,49,-2.00,1],
 [515,287,242,53,2.68,-1],
];
export function ringlet(slot, side, a, end, { length, turns, radius = 1 }) {
  const [start, x, z, size, phase, direction] = exits[slot];
  const s = sin(a) * side,
    c = -cos(a);
  const height = end - start;
  const scale = turns > 0 ? radius : 0;
  const angle = phase + side * 0.08;
  const R = size * scale;
  const h = height * length;
  return {
    start,
    side,
    s,
    c,
    x,
    z: z + (slot === 4 && side < 0 ? 15 : 0),
    angle,
    R,
    height,
    turns: turns * direction,
    pitch: turns ? h / turns : 0,
    join: slot === 4 ? 321 : 330,
  };
}

// Use the last scalp row and its tangent as fixed boundary conditions.
export function attach(coil, rows) {
  const k = rows.findIndex((p) => p.drop >= coil.join);
  const a = rows[k - 1],
    b = rows[k];
  coil.join = a.drop;
  coil.entry = {
    r: a.r,
    across: a.across,
    dr: (b.r - a.r) / (b.drop - a.drop),
    da: (b.across - a.across) / (b.drop - a.drop),
  };
}

// Interpolate a tangent-matched shoulder bend into the free coil. The
// cylinder axis stays fixed for the full descent. Shorten just the last
// pitch to give the very narrow tips a small return.
export function wind(coil, p, dr = 0, phase = 0, taper = 0, leadOut = 0) {
  const { start, side, s, c, x, z, angle, height, turns, join } = coil;
  const h = p.drop;
  if (h <= join) return p;
  const b = angle + 0.28 * phase;
  const initial = coil.R * (1 + 0.18 * dr);
  const t = clamp((h - start) / height, 0, 1);
  // Limit the slope at the shoulder. For dense curls ease into the
  // regular pitch, recovering the full angle before the midpoint.
  const radius = initial * (1 + 0.18 * taper * ease(t, 0, 1));
  const nominal = (tau * turns * initial) / height;
  const lead = 1.1 / max(1.1, abs(nominal));
  const progress = t * (1 - (1 - lead) * max(0, 1 - t / 0.45) ** 3);
  const phi = b + tau * turns * progress + Math.sign(turns) * leadOut * ease(t, 0.68, 1);
  const f = ease(h, join, start);
  // Keep the exit in place when varying phase or radius. Begin the
  // turn below the ear, with a bounded tangent at high turn counts.
  const speed = nominal * lead;
  const u = clamp((h - join) / (start - join), 0, 1);
  const v =
    (min(h - start, 0) * speed * u * u) / Math.sqrt(1 + ((speed * max(0, start - h)) / 136) ** 2);
  const X = x + (radius * cos(phi) - initial * cos(b)) - v * sin(b);
  const D = z + (radius * sin(phi) - initial * sin(b)) + v * cos(b);
  const { r: r0, across: a0, dr: vr, da: va } = coil.entry;
  const m = (h - join) * (1 - u) ** 2;
  const r = r0 * (1 - f) + vr * m + f * (s * x + c * z) + s * (X - x) + c * (D - z);
  const across = a0 * (1 - f) + va * m + side * (f * (s * z - c * x) + s * (D - z) - c * (X - x));
  const nr = s * cos(phi) + c * sin(phi),
    na = side * (s * sin(phi) - c * cos(phi));
  return {
    ...p,
    r,
    across,
    orbit: {
      nr,
      na,
      radius,
      initial,
      t,
      progress,
      blend: radius ? ease(h, start - 158, start) : 0,
      wrap: radius ? ease(h, start - 65, start + 68) : 0,
    },
  };
}

// Given a straight strip tangent T, its transverse direction on a
// cylinder is perpendicular to T and the cylinder normal. Fit only a
// small residual roll about T. The unrolled strip has no lateral bend.
export function coilFrames(rows, axis, cross, s, c) {
  const first = rows.findIndex((p) => p.orbit?.t > 0);
  if (first < 0) return;
  const radial = ({ nr, na }) => new Vector3(s * nr + c * na, 0, c * nr - s * na);
  const anchor = max(0, first - 1);
  const at = radial(rows[anchor].orbit).cross(axis[anchor]).normalize();
  const sign = at.dot(cross[anchor]) < 0 ? -1 : 1;
  for (let i = 0; i < rows.length; i++) {
    const o = rows[i].orbit;
    if (!o?.blend) continue;
    const normal = radial(o);
    const B = normal.clone().cross(axis[i]).normalize().multiplyScalar(sign);
    const u = cross[i];
    let trim = rows[i].spin;
    if (o.blend === 1) u.copy(B);
    else {
      const angle = Math.atan2(axis[i].dot(u.clone().cross(B)), u.dot(B));
      u.applyAxisAngle(axis[i], o.blend * angle);
      trim -= (1 - o.blend) * angle;
    }
    if (!o.wrap) continue;
    // The width direction has a vertical part and a circumferential
    // part. Wrap the latter by arc length instead of cutting a flat
    // tangent across the cylinder. Rotate the frame as a unit for trim.
    const tangent = new Vector3(-normal.z, 0, normal.x);
    const arc = tangent.dot(B);
    o.curve = {
      normal: normal.applyAxisAngle(axis[i], trim),
      tangent: tangent.applyAxisAngle(axis[i], trim),
      arc,
    };
  }
}
