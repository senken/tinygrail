import * as T from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";

// Export the complete selected checkpoint, even in solo, zone or clay
// view. The lab's custom lighting and face framebuffer stay in the viewer.
export async function exportHair(model) {
  const group = new T.Group(),
    materials = new Map();
  function add(mesh, name, source) {
    const geometry = new T.BufferGeometry();
    for (const key of ["position", "normal", "uv"]) {
      const attr = source.getAttribute(key);
      if (attr) geometry.setAttribute(key, attr.clone());
    }
    geometry.setIndex(source.index.clone());
    mesh.updateWorldMatrix(true, false);
    geometry.applyMatrix4(mesh.matrixWorld);
    const paint = mesh.userData.paint;
    if (!materials.has(paint)) {
      materials.set(
        paint,
        new T.MeshBasicMaterial({
          map: paint?.map ?? null,
          color: paint?.color ?? 0x475b9c,
          side: T.DoubleSide,
          alphaTest: paint?.alphaTest || 0,
        })
      );
    }
    const part = new T.Mesh(geometry, materials.get(paint));
    part.name = name;
    group.add(part);
  }
  const crown = model.fixed.find((p) => p.label === 3).mesh;
  add(crown, "发帽", crown.geometry);
  model.locks.forEach(({ mesh, surface }, i) =>
    add(mesh, model.rigs[i].title, surface?.render() ?? mesh.geometry)
  );
  return new GLTFExporter().parseAsync(group, { binary: true });
}
