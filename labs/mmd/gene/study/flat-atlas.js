import * as T from "three";

// Measured centres, maximum half widths and taper of the six parallel
// strokes in locks-flat.png (1774 x 887). Leave ink inside the alpha edge.
const centers = [227, 487, 746.5, 1015.5, 1278, 1544.5];
const widths = [64, 64, 65, 67, 66, 67];
// prettier-ignore
const taper = [[25,.86],[55,.91],[95,.94],[180,.97],[300,.985],[420,.98],[530,.96],[600,.93],[675,.85],[710,.78],[750,.64],[790,.44],[820,.25],[845,.10]];
function span(y) {
  const i = taper.findIndex(([v]) => v >= y);
  const [a, wa] = taper[i - 1],
    [b, wb] = taper[i];
  return T.MathUtils.lerp(wa, wb, (y - a) / (b - a));
}
function coordinates({ mesh, id, name }) {
  const back = name === "waves" || name === "wisps",
    hook = name === "tuft",
    curl = !name && id >= 7;
  const slot = back ? 3 + ((id % 11) % 3) : curl ? (id === 7 ? 5 : 3) : id % 3;
  const count = mesh.geometry.attributes.uv.count,
    rows = count / 13;
  // Local coordinates for painted root shade, edge ink and under-layer
  // tint. They follow the ribbon even when the UV rails taper to a point.
  const role =
    name === "waves"
      ? id === 6
        ? 6
        : id % 11 < 6 || id === 17
          ? 4
          : 5
      : name === "wisps"
        ? 8
        : hook
          ? 0
          : curl
            ? 7
            : id < 3
              ? 1
              : id < 5
                ? 2
                : 3;
  const card = new T.BufferAttribute(new Float32Array(3 * count), 3);
  mesh.geometry.setAttribute("cardCoord", card);
  const uv = new T.BufferAttribute(new Float32Array(2 * count), 2);
  const start = hook || curl || name === "wisps" || (back && id % 11 < 6) ? 235 : 31;
  for (let j = 0; j < rows; j++) {
    const t = j / (rows - 1);
    // A monotonic remap puts the highlight lower on the shorter fringe.
    const v = start > 200 ? t : back ? t * (1.26 - 0.26 * t) : t * (0.13 + 0.87 * t);
    const y = T.MathUtils.lerp(start, hook ? 600 : 841, v);
    const half = widths[slot] * span(y);
    for (let i = 0; i < 13; i++) {
      card.setXYZ(j * 13 + i, i / 6 - 1, t, role);
      uv.setXY(j * 13 + i, (centers[slot] + half * (i / 6 - 1)) / 1774, y / 887);
    }
  }
  return uv;
}

export function flatAtlas(image) {
  const map = new T.Texture(image);
  map.flipY = false;
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  map.needsUpdate = true;
  const material = new T.MeshBasicMaterial({ map, side: T.DoubleSide, alphaTest: 0.35 });
  material.userData.flatAtlas = true;
  const uv = new WeakMap(),
    saved = [];
  function restore() {
    for (const [mesh, old, paint] of saved) {
      mesh.geometry.setAttribute("uv", old);
      mesh.userData.paint = paint;
    }
    saved.length = 0;
  }
  function apply(sources) {
    for (const source of sources) {
      const { mesh } = source;
      if (!uv.has(mesh)) uv.set(mesh, coordinates(source));
      saved.push([mesh, mesh.geometry.attributes.uv, mesh.userData.paint]);
      mesh.geometry.setAttribute("uv", uv.get(mesh));
      mesh.userData.paint = material;
    }
  }
  return { material, restore, apply };
}
