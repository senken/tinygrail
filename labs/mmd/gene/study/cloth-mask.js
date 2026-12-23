import * as T from "three";

export const garments = [
  ["Bodice", "衣身", 1, 0x4960c7],
  ["Sleeves", "衣袖", 2, 0xe88651],
  ["Skirt", "裙子", 4, 0x249f95],
  ["ShoesAndSocks", "鞋袜", 8, 0x9659b9],
];

// Work in the common, unposed pattern frame. Sample eight supporting
// planes of the actual triangles at each 2 mm station along the garment.
const axes = Array.from({ length: 8 }, (_, i) => [
  Math.cos((i * Math.PI) / 4),
  Math.sin((i * Math.PI) / 4),
]);
function envelope(g, side, sleeve) {
  const p = g.attributes.position,
    indices = g.index.array;
  const points = [];
  let top = Infinity,
    bottom = -Infinity;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) * 500;
    if (side && x * side < 0) continue;
    const y = -p.getY(i) * 500;
    points[i] = [x, y, p.getZ(i) * 500];
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  // Use the sleeve's own lengthwise axis. A slanted cuff should leave
  // the same safety margin on both sides of the arm.
  let angle = 0;
  if (sleeve) {
    const center = (lo, hi) => {
      let sx = 0,
        sy = 0,
        n = 0;
      points.forEach(([x, y]) => {
        const t = (y - top) / (bottom - top);
        if (t >= lo && t <= hi) {
          sx += x;
          sy += y;
          n++;
        }
      });
      return [sx / n, sy / n];
    };
    const a = center(0, 0.24),
      b = center(0.76, 1);
    angle = Math.atan2(b[0] - a[0], b[1] - a[1]);
  }
  const s = Math.sin(angle),
    c = Math.cos(angle);
  let first = Infinity,
    last = -Infinity;
  points.forEach((v) => {
    const [x, y] = v;
    v[0] = x * c - y * s;
    v[1] = x * s + y * c;
    first = Math.min(first, v[1]);
    last = Math.max(last, v[1]);
  });
  const origin = Math.floor(first),
    count = Math.ceil(last) - origin + 1;
  const support = new Float32Array(count * 8).fill(-Infinity);
  function edge(a, b) {
    if (a[1] > b[1]) [a, b] = [b, a];
    const h = b[1] - a[1];
    for (let y = Math.ceil(a[1]); y <= b[1]; y++) {
      const t = h ? (y - a[1]) / h : 0;
      const x = a[0] + t * (b[0] - a[0]),
        z = a[2] + t * (b[2] - a[2]);
      const row = (y - origin) * 8;
      for (let d = 0; d < 8; d++) {
        const v = x * axes[d][0] + z * axes[d][1];
        if (v > support[row + d]) support[row + d] = v;
      }
    }
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = points[indices[i]],
      b = points[indices[i + 1]],
      d = points[indices[i + 2]];
    if (!a || !b || !d) continue;
    edge(a, b);
    edge(b, d);
    edge(d, a);
  }
  return (x, y, z, margin, start, end) => {
    const h = Math.round(x * s + y * c);
    if (h < first + start || h > last - end) return false;
    const row = (h - origin) * 8,
      u = x * c - y * s;
    for (let d = 0; d < 8; d++) {
      if (u * axes[d][0] + z * axes[d][1] > support[row + d] + margin) return false;
    }
    return true;
  };
}

// The old lining closed the opening with a disk through both knees.
// Fold the three existing rings up inside the moving hem instead. This
// also fixes older packed outfits without changing their indices or UVs.
export function lineHem(root) {
  const skirt = root.getObjectByName("Skirt")?.geometry.attributes.position;
  const g = root.getObjectByName("Lining")?.geometry;
  if (skirt?.count !== 181 * 41 || g?.attributes.position.count !== 181 * 3) return;
  const pos = g.attributes.position;
  for (let j = 0; j < 3; j++)
    for (let i = 0; i <= 180; i++) {
      const k = (40 - j) * 181 + i,
        a = (i * Math.PI) / 90;
      const inset = 0.002 * (1 + j * 0.5);
      pos.setXYZ(
        j * 181 + i,
        skirt.getX(k) - inset * Math.sin(a),
        skirt.getY(k) + 0.002,
        skirt.getZ(k) - inset * Math.cos(a)
      );
    }
  pos.needsUpdate = true;
  g.computeVertexNormals();
  g.computeBoundingSphere();
}

// Keep leg geometry above the shortest part of the hem. The front and
// back can hang well below the side openings, which rise further in wind.
export function skirtOpening(mesh) {
  const p = mesh.geometry.attributes.position;
  let top = -Infinity;
  for (let i = p.count - 181; i < p.count; i++) top = Math.max(top, p.getY(i) * 500);
  return top + 42;
}

// Registration tolerances and opening insets, in pattern units. None of
// the boundaries depend on a body row or on a specific outfit's length.
function region(mesh) {
  const g = mesh.geometry;
  if (mesh.name === "Sleeves" || mesh.name === "ShoesAndSocks") {
    const arm = mesh.name === "Sleeves";
    const left = envelope(g, -1, arm),
      right = envelope(g, 1, arm);
    return (x, y, z, w) =>
      arm
        ? w > 0.28 && (x < 0 ? left : right)(x, y, z, 13, 0, 10)
        : (x < 0 ? left : right)(x, y, z, 17, 5, 0);
  }
  const hit = envelope(g, 0, false);
  const opening = mesh.name === "Skirt" ? skirtOpening(mesh) : 0;
  return mesh.name === "Bodice"
    ? (x, y, z, w) => w <= 0.5 && hit(x, y, z, 27, 3, 0)
    : (x, y, z, w) => w <= 0.28 && -y > opening && hit(x, y, z, 14, 0, 14);
}

export function fitCoverage(root) {
  const skin = root.getObjectByName("VRoidBody").geometry;
  const feet = root.getObjectByName("VRoidFeet").geometry;
  const cache = new Map();
  return (key) => {
    for (const [name, , flag] of garments) {
      const mesh = root.getObjectByName(name);
      const version = key(name);
      if (cache.has(name) && cache.get(name) === version) continue;
      if (flag === 4) lineHem(root);
      const inside = region(mesh);
      for (const g of flag === 8 ? [skin, feet] : [skin]) {
        const { position: p, armWeight } = g.attributes;
        if (!g.attributes.clothMask)
          g.setAttribute("clothMask", new T.Uint8BufferAttribute(new Uint8Array(p.count), 1));
        const attr = g.attributes.clothMask;
        for (let i = 0; i < p.count; i++) {
          const covered = inside(
            p.getX(i) * 500,
            -p.getY(i) * 500,
            p.getZ(i) * 500,
            armWeight?.getX(i) ?? 0
          );
          attr.array[i] = (attr.array[i] & ~flag) | (covered ? flag : 0);
        }
        attr.needsUpdate = true;
      }
      cache.set(name, version);
    }
  };
}
