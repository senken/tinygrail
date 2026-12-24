import { MathUtils } from "three";

// Pixel coordinates in the registered 396 px head. Fade in below the
// nose, fit through the last row shared by both profile references.
const low = 294,
  hi = 391,
  spacing = 6,
  columns = 3;
const dim = columns * (4 + Math.floor((396 - low) / spacing));
const smooth = MathUtils.smoothstep;

// Symmetric depth displacements. Each vertical cubic B-spline has C2
// continuity. Broad overlapping lobes let the lips move independently
// of the oblique cheek silhouette without making a sharp midline.
function basis(x, y, z) {
  const t = MathUtils.clamp((y - low) / spacing, 0, (396 - low) / spacing),
    k = Math.floor(t),
    u = t - k;
  const vertical = [
    (1 - u) ** 3,
    4 - 6 * u * u + 3 * u ** 3,
    1 + 3 * u + 3 * u * u - 3 * u ** 3,
    u ** 3,
  ];
  const fade = (smooth(y, low, 319) * smooth(z, 52, 110) * (1 - smooth(Math.abs(x), 98, 140))) / 6;
  const r = (x / 34) ** 2;
  const envelope = [
    Math.exp(-((x / 41) ** 2)),
    0.65 * r * Math.exp(1 - r),
    Math.exp(-(((Math.abs(x) - 80) / 31) ** 2)) * smooth(Math.abs(x), 0, 48),
  ];
  const a = new Float64Array(dim);
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < columns; j++) a[columns * (k + i) + j] = vertical[i] * envelope[j] * fade;
  return a;
}
function dot(a, b) {
  let s = 0;
  for (let i = 0; i < dim; i++) s += a[i] * b[i];
  return s;
}

// Small regularized least squares system, stored as a lower triangle.
// Rows include both the predicted edge motion and curvature residuals.
function leastSquares() {
  const A = Array.from({ length: dim }, () => new Float64Array(dim)),
    b = new Float64Array(dim);
  function add(a, res, w) {
    for (let i = 0; i < dim; i++)
      if (a[i]) {
        b[i] += a[i] * w * res;
        for (let j = 0; j <= i; j++) A[i][j] += w * a[i] * a[j];
      }
  }
  // Bound the amplitude and the bending energy of each vertical rail.
  for (let i = 0; i < dim; i++) A[i][i] = 0.1;
  for (let i = columns; i < dim - columns; i++) {
    const row = new Float64Array(dim);
    row[i] = -2;
    row[i - columns] = row[i + columns] = 1;
    add(row, 0, 4);
  }
  function solve() {
    // Cholesky and forward/back substitution. Positive diagonal prior
    // keeps unconstrained end knots well-defined.
    for (let i = 0; i < dim; i++) {
      for (let j = 0; j < i; j++) {
        for (let k = 0; k < j; k++) A[i][j] -= A[i][k] * A[j][k];
        A[i][j] /= A[j][j];
        b[i] -= A[i][j] * b[j];
        A[i][i] -= A[i][j] ** 2;
      }
      A[i][i] = Math.sqrt(A[i][i]);
      b[i] /= A[i][i];
    }
    for (let i = dim - 1; i >= 0; i--) {
      for (let j = i + 1; j < dim; j++) b[i] -= A[j][i] * b[j];
      b[i] /= A[i][i];
    }
    return b;
  }
  return { add, solve };
}

// Z-only deformation keeps the edge/scanline intersections fixed.
// Interpolate the basis on the actual mesh edges once per neutral fit.
function slice(vertices, index, offset) {
  const sections = Array.from({ length: hi + 1 }, () => []);
  const nodes = new Map();
  function point(i) {
    if (!nodes.has(i)) {
      const [x, y, z] = vertices[i];
      nodes.set(i, { x, y, z, a: basis(x, y, z) });
    }
    return nodes.get(i);
  }
  for (let k = 0; k < index.length; k++) {
    const i = offset + index[k],
      j = offset + index[k % 3 === 2 ? k - 2 : k + 1];
    if (i >= j) continue; // interior edges occur in both directions
    if (
      Math.max(vertices[i][1], vertices[j][1]) < low ||
      Math.max(vertices[i][2], vertices[j][2]) < 35
    )
      continue;
    let p = point(i),
      q = point(j);
    if (p.y > q.y) [p, q] = [q, p];
    for (let y = Math.max(low, Math.ceil(p.y)); y < q.y && y <= hi; y++) {
      const t = (y - p.y) / (q.y - p.y);
      const a = new Float64Array(dim);
      for (let h = 0; h < dim; h++) a[h] = p.a[h] + (q.a[h] - p.a[h]) * t;
      sections[y].push({ x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t, a });
    }
  }
  return { nodes, sections };
}

// Third differences penalize changes in the local second difference
// of the resulting surface's visible contour, not just of its offsets.
function fairContour(curve, add, weight) {
  const step = 5;
  for (let y = low + step * 3; y <= hi; y++) {
    const a = curve[y],
      b = curve[y - step],
      c = curve[y - 2 * step],
      d = curve[y - 3 * step];
    if (!a || !b || !c || !d) continue;
    add(
      a.a.map((v, i) => v - 3 * b.a[i] + 3 * c.a[i] - d.a[i]),
      -(a.z - 3 * b.z + 3 * c.z - d.z),
      weight
    );
  }
}

export function fitJaw(vertices, index, offset, views) {
  const { nodes, sections } = slice(vertices, index, offset);
  const poses = views
    .filter((v) => [45, 90].includes(Math.abs(v.angle)))
    .map((v) => ({
      s: Math.abs(v.s),
      c: v.s > 0 ? v.c : -v.c,
      oblique: Math.abs(v.angle) === 45,
      target: v.ref.map((row) => (v.s > 0 ? row[1] : -row[0])),
    }));
  const side = poses.filter((p) => !p.oblique),
    oblique = poses.filter((p) => p.oblique);
  if (side.length !== 2 || oblique.length !== 2) return new Map();
  // In between the measured views the silhouette switches from cheek
  // to chin near 55 degrees. Penalize abrupt turns only, with no target
  // positions or invented reference images at the intermediate angles.
  for (const [angle, weight] of [
    [50, 2],
    [55, 5],
    [60, 1],
    [65, 1],
    [70, 1],
  ])
    for (const sign of [-1, 1]) {
      const r = (angle * Math.PI) / 180;
      poses.push({ s: Math.sin(r), c: sign * Math.cos(r), weight });
    }
  const params = new Float64Array(dim);
  for (let iter = 0; iter < 8; iter++) {
    const { add, solve } = leastSquares();
    for (const view of poses) view.curve = [];
    for (let y = low; y <= hi; y++) {
      const pts = sections[y];
      if (!pts.length) continue;
      for (const p of pts) p.depth = p.z + dot(params, p.a);
      // The centreline projects to z/sqrt(2) in an oblique view. When
      // even that exceeds the reference, downweight the conflicting
      // profile and retain the neutral tip rather than forcing a ridge.
      const gap =
        (side[0].target[y] + side[1].target[y]) / 2 -
        (oblique[0].target[y] + oblique[1].target[y]) / Math.SQRT2;
      const conflict = Number.isFinite(gap) ? smooth(gap, -6, 6) : 0;
      for (const view of poses) {
        const { s, c, oblique, target, curve } = view;
        if (target && !Number.isFinite(target[y])) continue;
        const best = pts.reduce((a, p) => (s * (p.depth - a.depth) + c * (p.x - a.x) > 0 ? p : a));
        const base = best.z + (best.x * c) / s;
        curve[y] = { z: base, a: best.a };
        if (!target) continue;
        if (!oblique) add(best.a, 0, 2 * smooth(y, 372, 391));
        add(best.a, target[y] / s - base, (oblique ? 1.5 : 1 - 0.9 * conflict) * 0.5 * s * s);
      }
    }
    for (const { curve, oblique, weight } of poses)
      fairContour(curve, add, weight ?? (oblique ? 36 : 9));
    // Damping prevents oscillation when neighboring edges exchange visibility.
    const solution = solve();
    for (let i = 0; i < dim; i++) params[i] += 0.7 * (solution[i] - params[i]);
  }
  const offsets = new Map();
  for (const [i, p] of nodes) offsets.set(i, dot(params, p.a));
  relax(vertices, index, offset, offsets);
  return offsets;
}
// Mean value coordinates in the frontal projection preserve planes on
// irregular triangles. Only relax complete, front-facing one-rings.
function relax(vertices, index, offset, correction) {
  const rings = new Map();
  for (const [i, dz] of correction) {
    const [x, y, z] = vertices[i];
    const w =
      smooth(y, 302, 317) *
      (1 - smooth(y, 337, 361)) *
      smooth(z, 100, 142) *
      (1 - smooth(Math.abs(x), 20, 42));
    if (w > 0) rings.set(i, { z: z + dz, w, links: [], mass: 0 });
  }
  for (let j = 0; j < index.length; j += 3) {
    for (let k = 0; k < 3; k++) {
      const i = offset + index[j + k],
        ring = rings.get(i);
      if (!ring) continue;
      const a = offset + index[j + ((k + 1) % 3)],
        b = offset + index[j + ((k + 2) % 3)];
      const [x, y] = vertices[i];
      const u = vertices[a][0] - x,
        v = vertices[a][1] - y,
        p = vertices[b][0] - x,
        q = vertices[b][1] - y;
      const d = Math.hypot(u, v),
        e = Math.hypot(p, q),
        cross = v * p - u * q;
      if (cross < 1e-6) {
        rings.delete(i);
        continue;
      }
      const tan = cross / (d * e + u * p + v * q);
      if (!Number.isFinite(tan)) {
        rings.delete(i);
        continue;
      }
      ring.links.push([a, tan / d], [b, tan / e]);
      ring.mass += tan / d + tan / e;
    }
  }
  for (const [i, r] of rings)
    if (!r.mass || new Set(r.links.map(([id]) => id)).size * 2 !== r.links.length) rings.delete(i);
  for (let step = 0; step < 5; step++) {
    for (const [i, r] of rings) {
      let avg = 0;
      for (const [j, w] of r.links) avg += w * (vertices[j][2] + (correction.get(j) || 0));
      const z = vertices[i][2] + correction.get(i);
      r.next = z + 0.5 * (r.w * (avg / r.mass - z) + 0.15 * (r.z - z));
    }
    for (const [i, r] of rings) correction.set(i, r.next - vertices[i][2]);
  }
}
