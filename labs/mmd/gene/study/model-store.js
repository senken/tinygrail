import * as T from "three";
import { coverage } from "./coverage.js";

// Keep native vertex buffers, material groups, canvas pixels and custom
// shader attributes. A plain GLB round trip loses the eye and leaf data.
export function imageBlob(image) {
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth || image.width;
  canvas.height = image.naturalHeight || image.height;
  canvas.getContext("2d").drawImage(image, 0, 0);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error("贴图编码失败"))))
  );
}
export async function loadImage(url) {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}
export async function packModel(root) {
  root.updateWorldMatrix(true, true);
  const meshes = [],
    materials = [],
    maps = [],
    seen = new Map();
  function intern(source, table, create) {
    if (!source) return null;
    if (!seen.has(source)) {
      seen.set(source, table.length);
      table.push(create(source));
    }
    return seen.get(source);
  }
  const paint = (m) =>
    intern(m, materials, (m) => ({
      type: m.type,
      color: m.color.toArray(),
      vertexColors: m.vertexColors,
      side: m.side,
      alphaTest: m.alphaTest,
      transparent: m.transparent,
      opacity: m.opacity,
      depthWrite: m.depthWrite,
      map: intern(m.map, maps, async (t) => ({
        blob: await imageBlob(t.image),
        flipY: t.flipY,
        colorSpace: t.colorSpace,
        anisotropy: t.anisotropy,
        wrapS: t.wrapS,
        wrapT: t.wrapT,
      })),
    }));
  root.traverseVisible((m) => {
    if (!m.isMesh) return;
    const g = m.geometry;
    meshes.push({
      name: m.name,
      group: m.userData.section,
      matrix: m.matrixWorld.toArray(),
      attributes: Object.fromEntries(
        Object.entries(g.attributes).map(([key, a]) => [
          key,
          {
            array: a.array.slice(),
            itemSize: a.itemSize,
            normalized: a.normalized,
          },
        ])
      ),
      index: g.index?.array.slice(),
      groups: structuredClone(g.groups),
      paint: Array.isArray(m.material) ? m.material.map(paint) : paint(m.material),
    });
  });
  return { meshes, materials, maps: await Promise.all(maps) };
}
export async function unpackModel(model) {
  const root = new T.Group();
  const textures = await Promise.all(
    model.maps.map(async ({ blob, ...props }) => {
      const url = URL.createObjectURL(blob);
      try {
        const t = new T.Texture(await loadImage(url));
        Object.assign(t, props);
        t.needsUpdate = true;
        return t;
      } finally {
        URL.revokeObjectURL(url);
      }
    })
  );
  const materials = model.materials.map(({ type, color, map, ...props }) => {
    const Material = type === "MeshBasicMaterial" ? T.MeshBasicMaterial : T.MeshLambertMaterial;
    return new Material({ ...props, color: new T.Color(...color), map: textures[map] ?? null });
  });
  for (const { name, matrix, attributes, index, groups, paint, group } of model.meshes) {
    const g = new T.BufferGeometry();
    for (const [key, a] of Object.entries(attributes))
      g.setAttribute(key, new T.BufferAttribute(a.array.slice(), a.itemSize, a.normalized));
    if (index) g.setIndex(new T.BufferAttribute(index.slice(), 1));
    g.groups = structuredClone(groups);
    const m = new T.Mesh(
      g,
      Array.isArray(paint) ? paint.map((i) => materials[i]) : materials[paint]
    );
    m.name = name;
    m.userData.section = group;
    m.applyMatrix4(new T.Matrix4().fromArray(matrix));
    root.add(m);
  }
  return root;
}
export async function downloadModel(model, name, download) {
  const { GLTFExporter } = await import("three/addons/exporters/GLTFExporter.js");
  const root = await unpackModel(model);
  // Only mask the disposable export copy. Stored source buffers stay complete.
  coverage(root)();
  root.traverse((m) => {
    if (!m.isMesh) return;
    for (const key of Object.keys(m.geometry.attributes)) {
      if (!["position", "normal", "uv", "color"].includes(key)) m.geometry.deleteAttribute(key);
    }
  });
  const data = await new GLTFExporter().parseAsync(root, { binary: true });
  download(name + ".glb", new Blob([data], { type: "model/gltf-binary" }));
}
