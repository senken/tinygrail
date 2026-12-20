import { BufferAttribute, Vector3, MathUtils, Quaternion } from "three";
import { leafSurface } from "./hair-surface.js";
import { project } from "./curl-trace.js";
const { min, max, abs } = Math;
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

// Least-squares fit with a third-difference penalty. Keep both endpoints
// fixed and continue the incoming tangent/curvature from the coarse cage.
// The banded positive-definite system is shared by all three coordinates.
function fair(points, before, earlier, penalty) {
  const n = points.length - 1;
  const d = points[0].clone().sub(before),
    dd = d.clone().sub(before).add(earlier);
  const fixed = (i) => {
    if (i >= 0) return points[i];
    const u = i / rate;
    return points[0]
      .clone()
      .addScaledVector(d, u)
      .addScaledVector(dd, u * (u + 1) * 0.5);
  };
  const a = points.map(() => new Float64Array(n));
  for (let i = 1; i < n; i++) a[i][i] = 1;
  for (let k = 1; k <= n; k++) {
    const c = [-1, 3, -3, 1];
    for (let i = 0; i <= 3; i++) {
      const r = k - 3 + i;
      if (r <= 0 || r === n) continue;
      for (let j = 0; j <= 3; j++) {
        const col = k - 3 + j,
          weight = penalty * c[i] * c[j];
        if (col <= 0 || col === n) points[r].addScaledVector(fixed(col), -weight);
        else a[r][col] += weight;
      }
    }
  }
  for (let j = 1; j < n; j++) {
    for (let i = j + 1; i <= min(n - 1, j + 3); i++) {
      const f = a[i][j] / a[j][j];
      for (let k = j; k <= min(n - 1, j + 3); k++) a[i][k] -= f * a[j][k];
      points[i].addScaledVector(points[j], -f);
    }
  }
  for (let j = n - 1; j >= 1; j--) {
    for (let k = j + 1; k <= min(j + 3, n - 1); k++) points[j].addScaledVector(points[k], -a[j][k]);
    points[j].divideScalar(a[j][j]);
  }
}

// A sudden turn of the painted skeleton can mark a change of visible
// edge. Use it to place a broad twist lobe, never as a target curvature.
// Segment averages keep a single staircase pixel from deciding the centre.
export function twistCue(path) {
  let total = 0,
    focus = 0,
    previous;
  for (let i = 2; i < path.length - 2; i++) {
    const a = path[i - 2],
      b = path[i],
      c = path[i + 2];
    const angle = (p, q) => Math.atan2(q.y - p.y, q.x - p.x);
    const bend = angle(b, c) - angle(a, b);
    if (previous != null) {
      const signal =
        min(1, abs(Math.sin(bend - previous))) +
        min(0.5, abs(c.w - a.w) / max(4, a.w + c.w)) * 0.35;
      focus += (signal * (i - 0.5)) / (path.length - 1);
      total += signal;
    }
    previous = bend;
  }
  return total > 0 ? focus / total : 0.5;
}

export function reconstruct(
  lock,
  raw,
  {
    path,
    rear,
    weight,
    depth,
    reach = 0,
    width,
    roll,
    twist = 0,
    exitRoll = 0,
    focus = twistCue(path),
    hook = 1,
    align = 0,
  }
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
    spans = [];
  for (let j = 0; j <= n; j++) {
    const t = from + j / rate;
    const a = Math.floor(t),
      b = Math.ceil(t);
    const read = (k) => lerp(raw[a * stride + k], raw[b * stride + k], t - a);
    const v = (k) => new Vector3(read(k), read(k + 1), read(k + 2));
    const center = v(18),
      span = v(36).sub(v(0)).multiplyScalar(0.5);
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
    // A compact helix can run out of depth just as it turns back.
    // Delay part of its displacement to keep the exit tangent moving.
    const lift = rear ? lerp(ease(j / n, 0, 0.62), (j / n) ** 2, reach) : ease(u, 0, 0.74);
    center.z += ((rear ? -1 : 1) * depth * lift) / s.z;
    centers.push(center);
    spans.push(span);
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
  // Keep a broad centreline. A thin stroke in one view can be the
  // projected edge of a turning ribbon. Its painted skeleton is noisy.
  const incoming = (j, k) => new Vector3().fromArray(raw, (from - j) * stride + k);
  const past = (j) => incoming(j, 18);
  const prior = (j) => incoming(j, 36).sub(incoming(j, 0)).multiplyScalar(0.5);
  fair(centers, past(1), past(2), rear ? 3800 : 1450);
  const frame = spans[0].clone().normalize(),
    q = new Quaternion();
  let last = centers[1].clone().sub(centers[0]).normalize();
  const arc = [0];
  for (let j = 1; j <= n; j++) arc.push(arc[j - 1] + centers[j].distanceTo(centers[j - 1]));
  const peak = min(0.7, max(0.42, (start - from + (line.length - 1 - start) * focus) / rows));
  for (let j = 1; j <= n; j++) {
    const tangent = centers[min(n, j + 1)]
      .clone()
      .sub(centers[j - 1])
      .normalize();
    if (last.dot(tangent) < 0.83) return null;
    frame.applyQuaternion(q.setFromUnitVectors(last, tangent));
    frame.addScaledVector(tangent, -frame.dot(tangent)).normalize();
    const t = arc[j] / arc[n];
    const fade = ease(t, 0, 0.48);
    const span = spans[j],
      half = span.length();
    // Independent net roll and localized turn, both smooth in arc length.
    const wave = t < peak ? ease(t, 0.08, peak) : 1 - ease(t, peak, 1);
    const transported = frame
      .clone()
      .applyAxisAngle(
        tangent,
        roll * ease(t, 0.05, 0.94) + twist * wave + exitRoll * ease(t, 0.58, 0.94)
      );
    const axis = span.clone().normalize().lerp(transported, fade).normalize();
    const size = half * lerp(1, width, fade * (1 - ease(t, 0.84, 1)));
    span.copy(axis).multiplyScalar(size);
    last = tangent;
  }
  fair(spans, prior(1), prior(2), rear ? 2600 : 950);
  for (let j = 1; j <= n; j++) {
    if (spans[j].dot(spans[j - 1]) <= 0) return null;
    const axis = centers[j].clone().sub(centers[j - 1]);
    if (
      axis.lengthSq() < 0.01 ||
      abs(
        spans[j]
          .clone()
          .sub(spans[j - 1])
          .dot(axis)
      ) >
        0.92 * axis.lengthSq()
    )
      return null;
  }
  // Coils already wrap each cross-section around the helical axis.
  // Continue *both* sides of that curved profile, down to every UV rail.
  // Mirroring the right half about the centre creates a step on the left.
  for (let k = 0; k < 13; k++) {
    const u = k / 6 - 1;
    let offsets;
    if (rear && k !== 6) {
      const residual = (j) =>
        incoming(j, k * 3)
          .sub(past(j))
          .addScaledVector(prior(j), -u);
      const guide = Array.from({ length: rows + 1 }, (_, j) => residual(-j));
      offsets = centers.map((_, j) => {
        const f = j / rate;
        return guide[Math.floor(f)]
          .clone()
          .lerp(guide[Math.ceil(f)], f % 1)
          .multiplyScalar(1 - ease(j / n, 0.09, 0.78));
      });
      fair(offsets, residual(1), residual(2), 1100);
    }
    for (let j = 1; j <= n; j++) {
      const point = centers[j].clone().addScaledVector(spans[j], u);
      if (offsets) point.add(offsets[j]);
      point.toArray(p, (from + j) * stride + 3 * k);
    }
  }
  return p;
}
