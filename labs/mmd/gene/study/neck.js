import * as T from "three";

const { smoothstep, lerp } = T.MathUtils;
export const scale = 2.28;
export const height = (row) => 226 - (row - 87) * scale;

// Split the same VRoid primitive on both sides of the seam. Work in the
// garment's sheet coordinates until the final conversion to head space.
export const aboveCollar = (src, tri) => tri.every((id) => src.getY(id) > 1.32);
export function collar(x, y, z) {
  const t = smoothstep(y, 1328, 1350);
  return [x * lerp(0.41, 0.51, t), 271 - (y - 1320) * 0.4, (z + 12) * 0.52 - 3];
}
export function neckFactor(row, amount = 100) {
  return 1 + (amount - 100) * 0.01 * smoothstep(row, 237, 253) * (1 - smoothstep(row, 264, 288));
}

// Preserve a neutral copy in the head record. Editing the body after the
// head was saved must not multiply a previous neck adjustment a second time.
export function fitNeck(mesh, amount) {
  const g = mesh.geometry,
    p = g.attributes.position;
  if (!g.attributes.restNeck) g.setAttribute("restNeck", p.clone());
  const src = g.attributes.restNeck;
  for (let i = 0; i < p.count; i++) {
    const y = src.getY(i);
    const k = g.attributes.neckPin?.getX(i) ? 1 : neckFactor(87 + (226 - y) / scale, amount);
    p.setXYZ(i, src.getX(i) * k, y, src.getZ(i) * k);
  }
  p.needsUpdate = true;
  g.computeVertexNormals();
  g.computeBoundingSphere();
}

// A common tangent across the two meshes prevents a dark ring in clay
// mode. Match once in rest space, including the VRM's duplicate UV edges.
export function seamNormals(body, neck) {
  const joins = new Map();
  for (const m of [body, neck]) {
    const { normal, position, restNeck } = m.geometry.attributes;
    const p = restNeck ?? position;
    for (let i = 0; i < p.count; i++) {
      const v = new T.Vector3().fromBufferAttribute(p, i);
      if (m === body) {
        v.multiplyScalar(scale / 0.002);
        v.y += height(1094);
      }
      if (v.y < height(275)) continue;
      const key = v
        .toArray()
        .map((x) => Math.round(x * 100))
        .join();
      if (!joins.has(key)) joins.set(key, []);
      joins.get(key).push({ normal, i });
    }
  }
  const seams = [...joins.values()].filter((group) => group.length > 1);
  const sum = new T.Vector3(),
    v = new T.Vector3();
  return () => {
    for (const group of seams) {
      sum.set(0, 0, 0);
      for (const { normal, i } of group) sum.add(v.fromBufferAttribute(normal, i));
      sum.normalize();
      for (const { normal, i } of group) normal.setXYZ(i, sum.x, sum.y, sum.z);
    }
  };
}
