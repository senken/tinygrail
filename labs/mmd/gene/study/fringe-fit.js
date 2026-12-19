// Visible fringe edges traced on whale-hair-six.png, registered by eye line
// and nose. Head-height units. Each row: y, front limits, two profile
// reaches, then outer edge of the central fringe in the two 45° views.
// Only the visible edges constrain the model. The rear view has no bangs.
// Columns 4 and 5 store the first blue pixel in each profile scan,
// in original sheet coordinates. Register to the profile nose anchors.
const edges = [
  [90, -58, 46, 1143, 908, 167, 157],
  [110, -61, 49, 1135, 916, 165, 160],
  [130, -63, 51, 1128, 922, 164, 161],
  [150, -63, 52, 1123, 927, 163, 163],
  [170, -62, 52, 1118, 931, 161, 163],
  [185, -61, 50, 1116, 933, 158, 162],
  [200, -57, 46, 1115, 935, 155, 158],
  [215, -51, 40, 1115, 934, 150, 153],
  [230, -43, 33, 1116, 933, 144, 147],
  [242, -34, 25, 1119, 931, 136, 141],
  [251, -25, 20, 1123, 927, 128, 136],
  [259, -14, 23, 1130, 923, 116, 134],
  [265, -18, 29, 1144, 909, 106, 130],
  [269, 23, 33, 1147, 905, 98, 123],
].map(([y, a, b, left, right, l, r]) => [
  y,
  a,
  b,
  (1280 - left) * 1.35,
  (right - 769) * 1.35,
  l,
  r,
]);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
// Broad, overlapping control functions. Preserve the root and vary the
// tip independently. Shifts, width and forward bend share this basis.
const centers = [105, 164, 208, 241, 269],
  spread = [35, 32, 25, 17, 12];
function basis(y) {
  const b = centers.map((c, i) => Math.exp(-0.5 * ((y - c) / spread[i]) ** 2));
  const s = b.reduce((a, v) => a + v, 0) || 1;
  const t = clamp((y - 45) / 55, 0, 1);
  return b.map((v) => (v * t * t * (3 - 2 * t)) / s);
}
function value(coeff, k, b) {
  let a = 0;
  for (let i = 0; i < 5; i++) a += coeff[k + i] * b[i];
  return a;
}
// Intersect longitudinal ribbon edges with a horizontal plane. Project
// the resulting points orthographically, without WebGL readback per trial.
function section(p, y, id) {
  const hits = [];
  for (let j = 13; j < p.count; j += 13) {
    const a = 226 - p.getY(j - 13),
      b = 226 - p.getY(j);
    if (y < a || y >= b) continue;
    const t = (y - a) / (b - a);
    for (let k = 0; k < 13; k++) {
      const i = j + k;
      hits.push([
        p.getX(i - 13) * (1 - t) + p.getX(i) * t,
        p.getZ(i - 13) * (1 - t) + p.getZ(i) * t,
        lift(id, y, k),
      ]);
    }
  }
  return hits;
}
// Crown-to-tip taper and lateral twist. One edge curls back to the
// neighbouring leaf so a good silhouette cannot open a large slot.
function lift(id, y, k) {
  const u = k / 6 - 1;
  if (id !== 1) return 1 - 0.52 * u * u * clamp((267 - y) / 13, 0, 1);
  const taper = clamp((y - 229) / 41, 0, 1);
  const overlap = 0.5 + 0.5 * Math.cos((u + 0.18) * Math.PI * 0.88);
  return (1 - taper * taper) * overlap + taper * taper * 0.6;
}
function score(rows, c, stats) {
  let loss = 0,
    mae = 0;
  for (const { target, b, parts } of rows) {
    let inner = -Infinity,
      outer = Infinity,
      lo = Infinity,
      hi = -Infinity,
      zmax = 0,
      l = 0,
      r = 0;
    for (const { id, hits } of parts) {
      if (!hits.length) continue;
      const off = id * 15,
        shift = value(c, off, b),
        width = 1 + value(c, off + 5, b) * 0.01,
        arch = value(c, off + 10, b);
      const mid = hits[6][0];
      // Track each leaf through the crossing rather than allowing the
      // opposite tip to explain its silhouette.
      if (target[0] >= 215) {
        const t = (target[0] - 215) / 55;
        const direction = [-38 + 36 * t, -9 + 41 * t ** 2, 26 - 46 * t ** 1.6][id];
        loss += 1.5 * (mid + shift - direction) ** 2;
      }
      for (let j = 0; j < hits.length; j++) {
        const pt = hits[j],
          x = mid + (pt[0] - mid) * width + shift;
        const z = pt[1] + arch * pt[2];
        if (id === 1) outer = Math.min(outer, z);
        else inner = Math.max(inner, z);
        lo = Math.min(lo, x);
        hi = Math.max(hi, x);
        zmax = Math.max(zmax, z);
        l = Math.max(l, (z - x) * Math.SQRT1_2);
        r = Math.max(r, (z + x) * Math.SQRT1_2);
      }
    }
    if (Number.isFinite(inner)) loss += 3 * Math.max(0, outer - inner + 2) ** 2;
    const residual = [lo, hi, zmax, zmax, l, r];
    for (let k = 0; k < 6; k++) {
      const e = residual[k] - target[k + 1];
      loss += e * e * [1, 1, 0.53, 0.53, 0.28, 0.28][k];
      mae += Math.abs(e);
    }
  }
  if (stats) return mae / (6 * rows.length);
  for (let k = 0; k < c.length; k++) {
    const w = k % 15 < 5 ? 0.12 : k % 15 < 10 ? 0.021 : 0.045;
    loss += w * c[k] ** 2;
    if (k % 5 > 0) loss += w * 1.7 * (c[k] - c[k - 1]) ** 2;
  }
  return loss;
}
export function fitFringe(pieces, depth, bend, gap) {
  const locks = pieces
    .filter((p) => p.id < 3)
    .map(({ mesh, id }) => ({ id, p: mesh.geometry.attributes.position, mesh }));
  const rows = edges.map((target) => ({
    target,
    b: basis(target[0]),
    parts: locks.map(({ id, p }) => ({ id, hits: section(p, target[0], id) })),
  }));
  const c = new Float64Array(45);
  const initial = score(rows, c, true);
  let best = score(rows, c),
    trials = 0;
  for (const step of [16, 8, 4, 2, 1, 0.5]) {
    for (let pass = 0; pass < 3; pass++)
      for (let i = 0; i < c.length; i++) {
        const base = c[i];
        let pick = base;
        const span = i % 15 < 5 ? 18 : i % 15 < 10 ? 26 : i >= 25 && i < 30 ? 38 : 9;
        for (const s of [-2, -1, 1, 2]) {
          c[i] = clamp(base + s * step, i % 15 >= 10 ? 0 : -span, span);
          const loss = score(rows, c);
          trials++;
          if (loss < best) {
            best = loss;
            pick = c[i];
          }
        }
        c[i] = pick;
      }
  }
  for (const { id, p, mesh } of locks) {
    const off = id * 15,
      { scale, position } = mesh.parent;
    for (let j = 0; j < p.count; j += 13) {
      const y = 226 - p.getY(j),
        b = basis(y);
      const shift = value(c, off, b),
        width = 1 + value(c, off + 5, b) * 0.01;
      const arch = value(c, off + 10, b) * bend;
      const mid = p.getX(j + 6);
      for (let k = 0; k <= 12; k++) {
        const i = j + k,
          x = mid + (p.getX(i) - mid) * width + shift;
        const skin = depth(x * scale.x, p.getY(i) * scale.y + position.y);
        const z = p.getZ(i) + arch * lift(id, y, k);
        p.setXYZ(i, x, p.getY(i), Math.max(z, (skin + gap) / scale.z));
      }
    }
  }
  // Relax stencil-scale bends, but keep the directional anchors at the tips.
  for (const { p, mesh } of locks) {
    const { scale, position } = mesh.parent;
    for (let pass = 0; pass < 10; pass++) {
      const copy = p.array.slice();
      for (let i = 13; i < p.count - 13; i++) {
        const mid = (k) =>
          (2 * copy[3 * i + k] + copy[3 * (i - 13) + k] + copy[3 * (i + 13) + k]) * 0.25;
        p.setX(i, mid(0));
        p.setZ(i, mid(2));
      }
    }
    for (let i = 0; i < p.count; i++) {
      const skin = depth(p.getX(i) * scale.x, p.getY(i) * scale.y + position.y);
      if (Number.isFinite(skin)) p.setZ(i, Math.max(p.getZ(i), (skin + gap) / scale.z));
    }
  }
  const after = edges.map((target) => ({
    target,
    parts: locks.map(({ id, p }) => ({ id, hits: section(p, target[0], id) })),
    b: basis(target[0]),
  }));
  return { before: initial, after: score(after, new Float64Array(45), true), trials };
}
