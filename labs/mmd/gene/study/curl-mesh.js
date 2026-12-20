import { BufferAttribute, Vector3, MathUtils, Quaternion } from "three";
import { leafSurface } from "./hair-surface.js";
import { project } from "./curl-trace.js";
const { min, max, abs, hypot } = Math;
const { lerp, smoothstep: ease } = MathUtils;
const rate = 3,
  stride = 39;
export const tipSegments = (r) => (r ? 14 : 11);

// Triple longitudinal sampling at the free end. Both leaf sides share
// their boundary and the UV rails span the original atlas interval.
export function expandedTip(lock, rig, settings) {
  const rows = tipSegments(rig.coil),
    extra = rows * (rate - 1),
    cut = lock.rows - 1 - rows;
  const attributes = {};
  const total = lock.rows + extra;
  const source = lock.mesh.geometry.attributes;
  for (const key of ["position", "uv", "color", "cardCoord"]) {
    const a = source[key];
    if (!a) continue;
    const n = a.itemSize * 13;
    const dst = new Float32Array(total * n);
    for (let j = 0; j < total; j++) {
      const t = j <= cut ? j : cut + (j - cut) / rate;
      const lo = Math.floor(t),
        hi = Math.ceil(t);
      for (let i = 0; i < n; i++)
        dst[j * n + i] = lerp(a.array[lo * n + i], a.array[hi * n + i], t - lo);
    }
    attributes[key] = new BufferAttribute(dst, a.itemSize);
  }
  const surface = leafSurface(
    {
      rows: total,
      sourceT: (t) => {
        const j = t * (total - 1);
        return (j <= cut ? j : cut + (j - cut) / rate) / (lock.rows - 1);
      },
      mesh: { geometry: { attributes } },
    },
    rig,
    settings.subdivide || settings.thickness ? settings : { ...settings, subdivide: true }
  );
  return {
    surface,
    set(p, small) {
      attributes.position.array.set(p);
      small.set(p.subarray(0, cut * stride));
      for (let i = 0; i <= rows; i++) {
        const k = (cut + i * rate) * stride;
        small.set(p.subarray(k, k + stride), (cut + i) * stride);
      }
    },
  };
}

function alignment(line, path, rows) {
  const from = line.length - rows - 1;
  let start = from;
  for (let i = from + 1; i < line.length - 3; i++) {
    if (line[i - 1].y <= path[0].y && line[i].y >= path[0].y) {
      start = i - 1 + (path[0].y - line[i - 1].y) / max(0.01, line[i].y - line[i - 1].y);
      break;
    }
  }
  return { from, start };
}

export function reconstruct(
  lock,
  raw,
  { path, rear, weight, depth, width, roll, hook = 1, align = 0 }
) {
  const rows = tipSegments(rear),
    extra = rows * (rate - 1),
    p = new Float32Array(raw.length + extra * stride);
  const line = project(lock, raw, rear);
  const { scale: s } = lock.mesh.parent;
  const { from, start } = alignment(line, path, rows);
  p.set(raw.subarray(0, (from + 1) * stride));
  const pitch = rear ? 2.36 : 1.35,
    n = rate * rows;
  const centers = [],
    spans = [],
    radii = [];
  for (let j = 0; j <= n; j++) {
    const t = from + j / rate;
    const a = Math.floor(t),
      b = Math.ceil(t);
    const read = (k) => lerp(raw[a * stride + k], raw[b * stride + k], t - a);
    const v = (k) => new Vector3(read(k), read(k + 1), read(k + 2));
    const center = v(18),
      span = v(36).sub(center);
    const u = max(0, (t - start) / (line.length - 1 - start));
    const z = u * (path.length - 1),
      l = path[Math.floor(z)],
      h = path[Math.ceil(z)];
    const get = (k) => lerp(l[k], h[k], z % 1);
    const fade = ease(j / n, 0, rear ? 0.76 : 0.58);
    const diff = (key) => {
      const k = max(t, start),
        l = Math.floor(k),
        h = Math.ceil(k);
      const delta = get(key) - lerp(line[l][key], line[h][key], k - l);
      // When the trace merged into a neighbour, its entrance may lie
      // across the part. Absorb the offset gradually before the return.
      const entry =
        path[0][key] - lerp(line[Math.floor(start)][key], line[Math.ceil(start)][key], start % 1);
      const bias = rear ? ease(abs(entry), 6, 25) * entry * align * (1 - ease(u, 0.03, 0.84)) : 0;
      return delta - bias;
    };
    center.x += (fade * weight * diff("x") * pitch * (rear ? -1 : 1)) / s.x;
    center.y -= (fade * weight * diff("y") * pitch) / s.y;
    // Retain the axial depth of the source helix. A bounded residual
    // lifts the return clear of the descending section and the collar.
    center.z += ((rear ? -1 : 1) * depth * (rear ? ease(j / n, 0, 0.62) : ease(u, 0, 0.74))) / s.z;
    centers.push(center);
    spans.push(span);
    radii.push(get("w") * pitch * width);
  }
  // Smooth the 3-D path before transporting the frame. Skeleton junctions
  // and pixel staircases otherwise make the two rails reverse at the splice.
  for (let k = 0; k < (rear ? 16 : 10); k++) {
    const prev = centers.map((v) => v.clone()),
      old = radii.slice();
    for (let j = 1; j < n; j++) {
      centers[j]
        .multiplyScalar(0.5)
        .addScaledVector(prev[j - 1], 0.25)
        .addScaledVector(prev[j + 1], 0.25);
      radii[j] = 0.5 * old[j] + 0.25 * (old[j - 1] + old[j + 1]);
    }
  }
  // The visible skeleton stops inside the tapered paint. Preserve a
  // positive terminal tangent and a rounded bottom in 3-D even when
  // the silhouette ends early under a neighbouring strand.
  const end = centers[n],
    apex = centers[n - 7];
  if (rear) {
    const target =
      hook * max(4, min(10, max(...line.slice(-rows).map((q) => q.y)) - line.at(-1).y));
    const dy = max(0, (target * pitch) / s.y - (end.y - apex.y));
    for (let j = 0; j <= n; j++) {
      const f = (j - n + 7) / 7;
      centers[j].y += dy * (0.62 * max(0, f) ** 2 - 0.38 * ease(f, -2, 0) * (1 - ease(f, 0, 1)));
    }
  } else {
    const oldBottom = max(...line.slice(-rows).map((p) => p.y));
    const low = min(...centers.map((p) => p.y));
    const drop = max(0, min(7, oldBottom - line.at(-1).y - ((end.y - low) * s.y) / pitch));
    for (let j = 0; j <= n; j++)
      centers[j].y -=
        ((hook * drop * pitch) / s.y) * ease(j / n, 0.38, 0.75) * (1 - ease(j / n, 0.77, 1));
  }
  const frame = spans[0].clone().normalize(),
    q = new Quaternion();
  let last = centers[1].clone().sub(centers[0]).normalize();
  for (let j = 1; j <= n; j++) {
    const tangent = centers[min(n, j + 1)]
      .clone()
      .sub(centers[j - 1])
      .normalize();
    if (last.dot(tangent) < 0.42) return null;
    frame.applyQuaternion(q.setFromUnitVectors(last, tangent));
    frame.addScaledVector(tangent, -frame.dot(tangent)).normalize();
    const t = j / n;
    const fade = ease(t, 0, 0.49);
    const span = spans[j],
      half = span.length();
    const axis = span.clone().normalize();
    const transported = frame.clone().applyAxisAngle(tangent, roll * fade);
    axis.lerp(transported, fade);
    axis.addScaledVector(tangent, -axis.dot(tangent)).normalize();
    const projected = max(0.42, hypot(axis.x * s.x, axis.y * s.y));
    const target =
      min(radii[j] / projected, half * 2.75 + 2.5) * (rear ? 1 : 1 + 0.16 * ease(t, 0.39, 0.73));
    let size = lerp(half, target, 0.78 * fade * (1 - ease(t, 0.93, 1)));

    const offset = abs(tangent.clone().sub(last).dot(axis));
    if (offset > 0.015 && j > 2)
      size = min(size, (0.89 * centers[j].distanceTo(centers[j - 1])) / offset);
    if (t < 0.38 && size < half * 0.48) return null;
    span.copy(axis).multiplyScalar(max(0.08, size));
    last = tangent;
  }
  // Limit abrupt width transitions near a tightly curled terminal.
  for (let k = 0; k < 6; k++) {
    const lens = spans.map((v) => v.length());
    for (let j = 1; j < n; j++)
      spans[j].setLength(0.5 * lens[j] + 0.25 * (lens[j - 1] + lens[j + 1]));
  }
  for (let j = 1; j <= n; j++) {
    if (spans[j].dot(spans[j - 1]) <= 0) return null;
    const axis = centers[j]
      .clone()
      .sub(centers[j - 1])
      .normalize();
    const move = spans[j].clone().sub(spans[j - 1]);
    if (abs(move.dot(axis)) > centers[j].distanceTo(centers[j - 1]) * 1.12) return null;
  }
  for (let j = 1; j <= n; j++)
    for (let k = 0; k < 13; k++) {
      const b = (from + j) * stride + 3 * k;
      centers[j]
        .clone()
        .addScaledVector(spans[j], k / 6 - 1)
        .toArray(p, b);
    }
  return p;
}
