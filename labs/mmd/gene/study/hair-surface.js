import * as T from "three";

// The solver owns a 13-column control net. Keep it intact for fitting,
// changing UV maps, and inspecting the original bend and twist separately.
const cols = 13,
  stride = cols * 3;
const { smoothstep } = T.MathUtils;
// Centered differences along each painted column make the specular
// direction continuous across triangles, including the inside of a curl.
export function updateFlow(geometry, last, inner) {
  const p = geometry.attributes.position;
  if (!geometry.hasAttribute("hairFlow"))
    geometry.setAttribute("hairFlow", new T.BufferAttribute(new Float32Array(p.count * 3), 3));
  const flow = geometry.attributes.hairFlow;
  const v = new T.Vector3(),
    previous = new T.Vector3();
  const write = (a, i, b) => {
    v.fromBufferAttribute(p, b).sub(previous.fromBufferAttribute(p, a)).normalize();
    flow.setXYZ(i, v.x, v.y, v.z);
  };
  for (let j = 0; j <= last; j++) {
    const before = Math.max(0, j - 1),
      after = Math.min(last, j + 1);
    for (let k = 0; k < cols; k++) {
      write(before * cols + k, j * cols + k, after * cols + k);
      if (inner && j && j < last && k && k < cols - 1)
        write(inner(before, k, true), inner(j, k, true), inner(after, k, true));
    }
  }
  flow.needsUpdate = true;
}
export function leafSurface(lock, rig, { thickness, subdivide }) {
  if (!thickness && !subdivide) return null;
  const steps = subdivide ? 2 : 1,
    last = (lock.rows - 1) * steps;
  const front = (last + 1) * cols;
  const count = front + (thickness ? (last - 1) * (cols - 2) : 0);
  const geometry = new T.BufferGeometry(),
    indices = [];
  const attr = (key, size) => {
    const a = new T.BufferAttribute(new Float32Array(count * size), size);
    geometry.setAttribute(key, a);
    return a;
  };
  const position = attr("position", 3),
    shade = attr("leafShade", 1);
  const inner = (j, k) => front + (j - 1) * (cols - 2) + k - 1;
  const point = (j, k, back) => (back && j && j < last && k && k < 12 ? inner(j, k) : j * cols + k);
  // Use the same two surfaces at a reduced stride for GPU proposals.
  function coarse() {
    const ids = [],
      index = [];
    for (const back of thickness ? [false, true] : [false]) {
      for (let j = 0; j < last + 3 * steps; j += 3 * steps) {
        for (let k = 0; k <= 12; k += 3) {
          const n = ids.length;
          ids.push(point(Math.min(j, last), k, back) * 3);
          if (j && k) index.push(n - 6, n - 1, n, n - 6, n, n - 5);
        }
        if (j >= last) break;
      }
    }
    return { ids, index };
  }
  // Share the whole perimeter. At a corner use the diagonal through
  // the interior vertex, otherwise the two faces share a triangle.
  for (const back of thickness ? [false, true] : [false]) {
    const index = (j, k) => point(j, k, back);
    const tri = (a, b, c) =>
      rig.side < 0 !== back ? indices.push(a, c, b) : indices.push(a, b, c);
    for (let j = 0; j < last; j++)
      for (let k = 0; k < 12; k++) {
        const a = index(j, k),
          b = index(j, k + 1),
          c = index(j + 1, k),
          d = index(j + 1, k + 1);
        if ((!j && k === 11) || (j === last - 1 && !k)) {
          tri(a, c, b);
          tri(b, c, d);
        } else {
          tri(a, c, d);
          tri(a, d, b);
        }
      }
  }
  geometry.setIndex(indices);
  const axis = new T.Vector3(),
    width = new T.Vector3(),
    tmp = new T.Vector3();
  // Cubic interpolating subdivision only along the flow. Preserve all
  // control rows and extrapolate the missing neighbour at either end.
  function update(p, q = position.array) {
    for (let j = 0; j <= last; j++) {
      const i = Math.floor(j / steps) * stride;
      if (j % steps === 0) q.set(p.subarray(i, i + stride), j * stride);
      else {
        // The first refined interval can be one third as long as its
        // predecessor. Evaluate the Hermite tangents in original UV time.
        const knot = (d) => lock.sourceT((j + d) / last);
        const width = lock.sourceT ? knot(1) - knot(-1) : 1;
        const prev = lock.sourceT && i ? (knot(-1) - knot(-3)) / width : 1;
        const next = lock.sourceT && j < last - 1 ? (knot(3) - knot(1)) / width : 1;
        for (let k = i; k < i + stride; k++) {
          const a = p[k],
            b = p[k + stride],
            lo = i ? p[k - stride] : 2 * a - b;
          const hi = j === last - 1 ? 2 * b - a : p[k + 2 * stride];
          if (Math.abs(prev - 1) + Math.abs(next - 1) < 1e-6)
            q[j * stride + k - i] = (9 * (a + b) - lo - hi) / 16;
          else {
            const ma = ((a - lo) / prev + prev * (b - a)) / (1 + prev);
            const mb = ((hi - b) / next + next * (b - a)) / (1 + next);
            q[j * stride + k - i] = (a + b) / 2 + (ma - mb) / 8;
          }
        }
      }
    }
    // A split temple tip spans two tines. Its end-to-end chord includes
    // the gap, so it cannot be used as the thickness of either tine.
    const tip = p.length - stride;
    const split =
      rig.layer === "temple" &&
      rig.partId === 6 &&
      Math.hypot(p[tip] - p[tip + 36], p[tip + 1] - p[tip + 37], p[tip + 2] - p[tip + 38]) > 8;
    if (thickness)
      for (let j = 1; j < last; j++) {
        const i = j * stride,
          t = lock.sourceT ? lock.sourceT(j / last) : j / last;
        axis.fromArray(q, i + stride + 18).sub(tmp.fromArray(q, i - stride + 18));
        width.fromArray(q, i + 36).sub(tmp.fromArray(q, i));
        // The transported frame, not the camera or world Z, chooses the
        // inside. No sign changes when a helix turns through 90 degrees.
        const half = width.length() / 2;
        const depth =
          thickness *
          half *
          (split ? 1 - 0.985 * smoothstep(t, 0.46, 0.91) : 1) *
          smoothstep(t, 0, 0.15) *
          (1 - 0.94 * smoothstep(t, 0.83, 1));
        axis
          .cross(width)
          .normalize()
          .multiplyScalar(-rig.side * depth);
        for (let k = 1; k < 12; k++) {
          const f = 1 - (k / 6 - 1) ** 2,
            id = inner(j, k);
          tmp
            .fromArray(q, i + 3 * k)
            .addScaledVector(axis, f)
            .toArray(q, id * 3);
          if (q === position.array) shade.setX(id, Math.min(1, thickness * 3) * Math.sqrt(f));
        }
      }
    return q;
  }
  // Candidate poses are immutable. Reuse one temporary array for the
  // two consumers (garment clearance and mask projection). Never put
  // trial vertices in the currently displayed BufferGeometry.
  let scratch, previous;
  function trial(p) {
    if (previous !== p) {
      scratch ??= new Float32Array(position.array.length);
      update(p, scratch);
      previous = p;
    }
    return scratch;
  }
  const mapped = new Map();
  function render() {
    // UVs use linear midpoints so no texel can overshoot an atlas rail.
    const source = lock.mesh.geometry;
    for (const key of ["uv", "cardCoord", "color"]) {
      const a = source.attributes[key];
      if (!a || mapped.get(key) === a) continue;
      mapped.set(key, a);
      const n = a.itemSize,
        dst = geometry.attributes[key] || attr(key, n);
      for (let j = 0; j <= last; j++)
        for (let k = 0; k < cols; k++)
          for (let d = 0; d < n; d++) {
            const i = (Math.floor(j / steps) * cols + k) * n + d;
            const v = j % steps ? (a.array[i] + a.array[i + n * cols]) / 2 : a.array[i];
            dst.array[(j * cols + k) * n + d] = v;
            if (thickness && j && j < last && k && k < 12) dst.array[inner(j, k) * n + d] = v;
          }
      dst.needsUpdate = true;
    }
    if (dirty) {
      update(source.attributes.position.array);
      position.needsUpdate = true;
      geometry.computeVertexNormals();
      updateFlow(geometry, last, thickness ? point : null);
      geometry.computeBoundingSphere();
      dirty = false;
    }
    return geometry;
  }
  let dirty = true;
  return {
    geometry,
    front,
    point: (j, k, back) => point(j, k, back && thickness),
    coarse,
    trial,
    render,
    invalidate() {
      dirty = true;
    },
  };
}
