import { Matrix4, Vector3 } from "three";

// Two contact surfaces in the trial model's local XY plane. Project the
// visible bind-pose triangles once, even if the user later hides the outfit.
// A front curl stays in front of the nearest layer, a rear lock behind
// the farthest. This also handles open hems where parity tests would fail.
export function outfitDepth(model) {
  const step = 2,
    width = 600,
    height = 800;
  const front = new Float32Array(width * height).fill(-Infinity);
  const back = new Float32Array(width * height).fill(Infinity);
  model.updateWorldMatrix(true, true);
  const inverse = model.parent.matrixWorld.clone().invert();
  model.traverseVisible((mesh) => {
    if (!mesh.isMesh) return;
    const transform = new Matrix4().multiplyMatrices(inverse, mesh.matrixWorld);
    const { attributes, index } = mesh.geometry;
    const points = Array.from({ length: attributes.position.count }, (_, i) => {
      const v = new Vector3().fromBufferAttribute(attributes.position, i).applyMatrix4(transform);
      v.x = v.x / step + width / 2;
      v.y = (226 - v.y) / step;
      return v;
    });
    const count = index ? index.count : points.length;
    const vertex = (i) => points[index ? index.getX(i) : i];
    for (let i = 0; i < count; i += 3) {
      const a = vertex(i),
        b = vertex(i + 1),
        c = vertex(i + 2);
      const x0 = Math.max(0, Math.ceil(Math.min(a.x, b.x, c.x))),
        x1 = Math.min(width - 1, Math.floor(Math.max(a.x, b.x, c.x)));
      const y0 = Math.max(0, Math.ceil(Math.min(a.y, b.y, c.y))),
        y1 = Math.min(height - 1, Math.floor(Math.max(a.y, b.y, c.y)));
      const dx = b.x - a.x,
        dy = b.y - a.y,
        ex = c.x - a.x,
        ey = c.y - a.y;
      const det = dx * ey - dy * ex;
      if (Math.abs(det) < 1e-8) continue;
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const u = ((x - a.x) * ey - (y - a.y) * ex) / det;
          const v = ((y - a.y) * dx - (x - a.x) * dy) / det;
          if (u < 0 || v < 0 || u + v > 1) continue;
          const z = a.z + (b.z - a.z) * u + (c.z - a.z) * v,
            k = y * width + x;
          front[k] = Math.max(front[k], z);
          back[k] = Math.min(back[k], z);
        }
    }
  });
  return (x, y, z, forward) => {
    const row = Math.round((226 - y) / step),
      col = Math.round(x / step) + width / 2;
    if (row < 0 || row >= height || col < 0 || col >= width) return -Infinity;
    const k = row * width + col;
    return forward ? front[k] - z : z - back[k];
  };
}

export function intrusion(lock, p, field) {
  if (!field || lock.kind === "face" || lock.kind === "tuft") return -Infinity;
  const { scale, position } = lock.mesh.parent;
  const forward = lock.kind === "curl";
  let worst = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    const y = p[i + 1] * scale.y + position.y;
    if (y > -150) continue;
    worst = Math.max(worst, field(p[i] * scale.x, y, p[i + 2] * scale.z, forward));
  }
  return worst;
}
