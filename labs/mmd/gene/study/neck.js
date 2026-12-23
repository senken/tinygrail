import * as T from "three";

export const scale = 2.28;
export const height = (row) => 226 - (row - 87) * scale;
const { smoothstep } = T.MathUtils;

// The VRM's full neck belongs to the body. The face and scalp have
// duplicate copies of its top edge. Record the original correspondence
// before fitting, using the same compact vertex order as contour.js.
export function jawLookup(base) {
  const points = [];
  base.traverse((m) => {
    if (!m.isMesh) return;
    const name = m.material.name,
      g = m.geometry;
    const scalp = name.includes("Body_00_SKIN") && g.index.count === 678;
    if (!scalp && !name.includes("Face_00_SKIN")) return;
    const ids = [...new Set(g.index.array)];
    if (!scalp && ids.length !== 588) return;
    ids.forEach((id, i) => {
      const v = new T.Vector3().fromBufferAttribute(g.attributes.position, id);
      if (v.y < 1.43) points.push({ v, key: (scalp ? -1 : 1) * (i + 1) });
    });
  });
  return (v) => points.find((p) => p.v.distanceToSquared(v) < 1e-11)?.key ?? 0;
}

// Only the small region between the upper neck and the fitted jaw needs
// registration. Spread rim displacements into the adjacent rings and
// let them vanish before the middle of the native neck.
export function joinHead(body, head) {
  const m = body.getObjectByName("VRoidBody");
  const g = m.geometry,
    { position: p, jaw, neckBlend } = g.attributes;
  const rim = [],
    samples = [];
  const toLocal = new T.Matrix4();
  body.updateWorldMatrix(true, true);
  head.updateWorldMatrix(true, true);
  toLocal.copy(m.matrixWorld).invert();
  for (let i = 0; i < p.count; i++) {
    const key = jaw.getX(i);
    if (!key && !neckBlend.getX(i)) continue;
    const v = new T.Vector3().fromBufferAttribute(p, i);
    if (key) {
      const src = head.getObjectByName(key > 0 ? "Face" : "Scalp");
      const delta = new T.Vector3()
        .fromBufferAttribute(src.geometry.attributes.position, Math.abs(key) - 1)
        .applyMatrix4(src.matrixWorld)
        .applyMatrix4(toLocal)
        .sub(v);
      rim.push({ v, delta });
      samples.push({ i, v, delta });
    } else samples.push({ i, v });
  }
  for (const { i, v, delta } of samples) {
    const d = new T.Vector3();
    if (delta) d.copy(delta);
    else {
      let sum = 0;
      for (const r of rim) {
        const w = 1 / (0.00012 + v.distanceToSquared(r.v)) ** 2;
        d.addScaledVector(r.delta, w);
        sum += w;
      }
      if (sum) d.multiplyScalar(neckBlend.getX(i) / sum);
    }
    p.setXYZ(i, v.x + d.x, v.y + d.y, v.z + d.z);
  }
  function refresh() {
    p.needsUpdate = true;
    skinNormals(g);
    g.computeBoundingSphere();
  }
  refresh();
  return () => {
    for (const { i, v } of samples) p.setXYZ(i, v.x, v.y, v.z);
    refresh();
  };
}

// Preserve the original VRM vertices, but share normals at duplicate
// texture boundaries (notably the two sides of the neck).
const seams = new WeakMap();
export function skinNormals(g) {
  g.computeVertexNormals();
  const { position: p, normal: n } = g.attributes;
  if (!seams.has(g)) {
    const groups = new Map();
    for (let i = 0; i < p.count; i++) {
      const v = new T.Vector3().fromBufferAttribute(p, i);
      const key = v
        .toArray()
        .map((x) => Math.round(x * 10000))
        .join();
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(i);
    }
    seams.set(
      g,
      [...groups.values()].filter((ids) => ids.length > 1)
    );
  }
  const v = new T.Vector3(),
    avg = new T.Vector3();
  for (const ids of seams.get(g)) {
    avg.set(0, 0, 0);
    for (const i of ids) avg.add(v.fromBufferAttribute(n, i));
    avg.normalize();
    for (const i of ids) n.setXYZ(i, avg.x, avg.y, avg.z);
  }
}

// Only explicit body edits affect these proportions. The neck radius
// fades into the shoulders and the native skull attachment independently.
export function proportions(x, y, z, p) {
  const shoulder = smoothstep(y, 269, 321);
  const neck =
    (1 - smoothstep(y, 285, 307)) *
    smoothstep(y, 248, 272) *
    (1 - smoothstep(Math.hypot(x, z), 26, 52)) *
    ((p.neck ?? 100) - 100) *
    0.01;
  return [
    x * (1 + neck + (p.width - 100) * 0.01 * shoulder),
    y +
      Math.max(0, y - 271) * (p.height - 100) * 0.01 +
      Math.max(0, y - 557) * (p.legs - 100) * 0.01,
    z * (1 + neck + (p.depth - 100) * 0.01 * shoulder),
  ];
}
