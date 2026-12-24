import { MathUtils } from "three";
const { smoothstep: smooth, clamp, lerp } = MathUtils;

// The mouth ink occupies the same registered front UV window as frontPaint.
// Locate the seam independently of the side sheet, whose mouth is lower.
// Fit a symmetric arc to the central stroke and corners, ignoring skin pixels.
function lipLine(front, top) {
  const pixels = front.getContext("2d").getImageData(236, top + 330, 42, 20).data;
  let mass = 0,
    u = 0,
    v = 0,
    uu = 0,
    uv = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const x = ((i / 4) % 42) - 19.5,
      y = 330.5 + Math.floor(i / 168);
    const t = Math.min(1, (x / 10) ** 2),
      w = Math.max(0, 180 - pixels[i + 1]);
    mass += w;
    u += w * t;
    v += w * y;
    uu += w * t * t;
    uv += w * t * y;
  }
  const det = mass * uu - u * u;
  if (mass < 150 || det < 0.01 * mass * mass) return { center: 339, bend: 0 };
  const bend = clamp((mass * uv - u * v) / det, -2, 2);
  return { center: (v - bend * u) / mass, bend };
}

// Take the lip relief from the centre of the fitted face BEFORE roundJaw.
// The two smoothing scales discard tessellation noise and the global jaw
// slope respectively. Never copy the sharp fold of the unsealed VRM slit.
function reliefProfile(face, slit) {
  const line = face
    .filter(([x, y, z]) => Math.abs(x) < 0.01 && y > 285 && y < 395 && z > 95)
    .sort((a, b) => a[1] - b[1]);
  const rim = Array.from(new Set(slit), (i) => face[i]).filter(([x]) => Math.abs(x) < 0.01);
  if (rim.length !== 2 || line.length < 8) return null;
  const center = (rim[0][1] + rim[1][1]) / 2;
  const depth = (y) => {
    const i = line.findIndex((p) => p[1] > y);
    if (i < 1) return i < 0 ? line.at(-1)[2] : line[0][2];
    const a = line[i - 1],
      b = line[i];
    return lerp(a[2], b[2], (y - a[1]) / (b[1] - a[1]));
  };
  function filter(y, sigma) {
    let sum = 0,
      w = 0;
    for (let i = -Math.ceil(6 * sigma); i <= Math.ceil(6 * sigma); i++) {
      const k = Math.exp(-0.5 * (i / 2 / sigma) ** 2);
      sum += k * depth(y + i / 2);
      w += k;
    }
    return sum / w;
  }
  const band = (t) => filter(center + t, 1.8) - filter(center + t, 6);
  // Register the trough, rather than the midpoint of the two seam vertices.
  let trough = 0;
  for (let i = -2; i <= 2; i += 0.25) if (band(i) < band(trough)) trough = i;
  // A shallow lower roll and the groove below it can disappear on a steep
  // jaw slope. Scale both by the relief actually present in the source.
  const amplitude = clamp(-band(trough) / 2, 0, 1);
  const profile = Array.from({ length: 161 }, (_, i) => {
    const t = i / 4 - 20;
    const lower = 1.25 * Math.exp(-0.5 * ((t - 5) / 2.8) ** 2);
    const groove = 1.1 * Math.exp(-0.5 * ((t - 13) / 3.1) ** 2);
    return (
      (clamp(band(t + trough), -2.5, 2.5) + amplitude * (lower - groove)) *
      (1 - smooth(Math.abs(t), 11, 19))
    );
  });
  return (t) => {
    const j = (t + 20) * 4,
      i = Math.floor(j);
    return lerp(profile[i], profile[i + 1], j - i);
  };
}

// Constrain only the added displacement. For each shared edge, the
// normal derivatives of the two linear height patches should agree
// up to a small tolerance. Leave gentle curvature and the chin alone.
function limitFolds(face, tri, dz) {
  const pairs = new Map(),
    constraints = [];
  for (let j = 0; j < tri.length; j += 3) {
    const ids = tri.subarray(j, j + 3);
    if (
      !ids.every(
        (i) => Math.abs(face[i][0]) < 29 && face[i][1] > 310 && face[i][1] < 370 && face[i][2] > 115
      )
    )
      continue;
    for (let k = 0; k < 3; k++) {
      const a = ids[k],
        b = ids[(k + 1) % 3],
        c = ids[(k + 2) % 3],
        d = pairs.get(b * face.length + a);
      if (d === undefined) {
        pairs.set(a * face.length + b, c);
        continue;
      }
      const [x, y] = face[a],
        u = face[b][0] - x,
        v = face[b][1] - y,
        len = Math.hypot(u, v);
      if (len < 0.002) continue;
      function project(i) {
        const p = face[i][0] - x,
          q = face[i][1] - y;
        return [(p * u + q * v) / (len * len), (p * v - q * u) / len];
      }
      const [t, h] = project(c),
        [s, g] = project(d);
      if (h < 0.002 || g > -0.002) continue;
      const w = [(t - 1) / h - (s - 1) / g, s / g - t / h, 1 / h, -1 / g];
      constraints.push({ a, b, c, d, w, den: w.reduce((sum, x) => sum + x * x, 0) });
    }
  }
  for (let pass = 0; pass < 25; pass++) {
    for (const { a, b, c, d, w, den } of constraints) {
      const slope = w[0] * dz[a] + w[1] * dz[b] + w[2] * dz[c] + w[3] * dz[d];
      const shift = (slope - clamp(slope, -0.23, 0.23)) / den;
      if (!shift) continue;
      dz[a] -= w[0] * shift;
      dz[b] -= w[1] * shift;
      dz[c] -= w[2] * shift;
      dz[d] -= w[3] * shift;
    }
  }
}

export function lipRelief(face, index, skinCount, front, top) {
  const { center, bend } = lipLine(front, top);
  const sample = reliefProfile(face, index.subarray(skinCount));
  const dz = new Float64Array(face.length);
  if (!sample) return dz;
  for (const [i, [x, y, z]] of face.entries()) {
    const t = y - center - bend * Math.min(1, (x / 10) ** 2);
    if (Math.abs(x) > 20 || Math.abs(t) >= 19 || z < 120) continue;
    dz[i] = sample(t) * (1 - smooth(Math.abs(x), 2.4, 19.2));
  }
  limitFolds(face, index, dz);
  return dz;
}

// The compact VRM lip ring has very unequal triangle areas. Average
// normal directions mostly along the lip so the specular band does
// not alternate with the triangulation. No position or UV changes.
export function lipNormals(geometry, origin, strength) {
  const { position, normal } = geometry.attributes,
    region = [];
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      y = origin - position.getY(i);
    if (Math.abs(x) < 23 && y > 316 && y < 363 && position.getZ(i) > 110)
      region.push({ i, x, y, nx: normal.getX(i), ny: normal.getY(i), nz: normal.getZ(i) });
  }
  for (const p of region) {
    const mix =
      strength * (1 - smooth(Math.abs(p.x), 10, 20)) * (1 - smooth(Math.abs(p.y - 339), 10, 19));
    if (!mix) continue;
    let x = 0,
      y = 0,
      z = 0;
    for (const q of region) {
      const d = ((q.x - p.x) / 2.4) ** 2 + ((q.y - p.y) / 1.1) ** 2;
      if (d > 9) continue;
      const w = Math.exp(-0.5 * d);
      x += q.nx * w;
      y += q.ny * w;
      z += q.nz * w;
    }
    const scale = mix / Math.hypot(x, y, z);
    x = x * scale + p.nx * (1 - mix);
    y = y * scale + p.ny * (1 - mix);
    z = z * scale + p.nz * (1 - mix);
    const len = Math.hypot(x, y, z);
    normal.setXYZ(p.i, x / len, y / len, z / len);
  }
}
