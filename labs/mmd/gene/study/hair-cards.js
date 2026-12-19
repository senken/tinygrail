import * as T from "three";

// Registered six-view pixels. A pair of rails specifies each section:
// front image x coordinates relative to the part, image y, and depths
// estimated from the profiles in normalized head units.
function fringeMap(image) {
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  const ctx = c.getContext("2d");
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, 512, 512);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const x = (i / 4) % 512,
      y = Math.floor(i / 2048);
    const [r, g, b] = pixels.data.subarray(i, i + 3);
    const k =
      T.MathUtils.smoothstep(b - r, 26, 61) *
      T.MathUtils.smoothstep(b - g, 12, 40) *
      T.MathUtils.smoothstep(b, 85, 142) *
      (1 - T.MathUtils.smoothstep(b, 204, 240));
    const t = T.MathUtils.smoothstep(y, 294, 444);
    const tone = [65 + 8 * t, 83 + 34 * t, 159 + 45 * t];
    const clean =
      k *
      (1 - 0.88 * T.MathUtils.smoothstep(Math.abs(x - 276), 115, 147)) *
      (1 -
        T.MathUtils.smoothstep(y, 207, 287) *
          (1 - T.MathUtils.smoothstep(Math.abs(x - 276), 78, 112)));
    for (let j = 0; j < 3; j++)
      pixels.data[i + j] = T.MathUtils.lerp(tone[j], pixels.data[i + j], clean);
  }
  ctx.putImageData(pixels, 0, 0);
  const map = new T.CanvasTexture(c);
  map.flipY = false;
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}
export function hairCards(image, groups) {
  const map = fringeMap(image);
  const old = [...groups.bangs.children, ...groups.sides.children];
  const pieces = [];
  // Open double-sided ribbons. Denser edge columns support a fine ink rim.
  function card(sign, rows, camber, light = 1, side = false, detail = false) {
    const rails = [0, 1].map(
      (k) =>
        new T.CatmullRomCurve3(
          rows.map((row) => new T.Vector3(row[k], row[2], row[k + 3])),
          false,
          "catmullrom",
          0.43
        )
    );
    const columns = [0, 0.017, 0.06, 0.16, 0.32, 0.5, 0.68, 0.84, 0.94, 0.983, 1];
    const count = columns.length,
      N = (rows.length - 1) * 7,
      idx = [],
      uv = [],
      colors = [],
      flat = [],
      curved = [];
    for (let j = 0; j <= N; j++) {
      const t = j / N,
        [a, b] = rails.map((r) => r.getPoint(t));
      for (let i = 0; i < count; i++) {
        const u = columns[i],
          v = a.clone().lerp(b, u);
        const x = v.x * sign * 1.3,
          y = (v.y - 388) * 1.35 + 396;
        const arch = 4 * u * (1 - u) * camber * Math.min(1, a.distanceTo(b) / 42);
        const len = Math.hypot((b.x - a.x) * 1.33, b.z - a.z) || 1;
        const depth = (a.z + b.z) / 2;
        flat.push(x, 226 - y, depth);
        curved.push(
          x + (sign * arch * (a.z - b.z)) / len,
          226 - y,
          v.z + (arch * 1.33 * (b.x - a.x)) / len
        );
        uv.push(
          (276 + sign * (v.x * (1 - 0.04 * T.MathUtils.smoothstep(v.y, 170, 260)))) / 512,
          v.y / 512
        );
        const edge = Math.min(u, 1 - u);
        const sh =
          light *
          (0.16 + 0.84 * T.MathUtils.smoothstep(edge, 0, 0.033)) *
          (0.81 + 0.19 * Math.sin(Math.PI * u));
        colors.push(sh, sh, sh);
        const k = j * count + i;
        if (i && j) idx.push(k - count - 1, k - 1, k, k - count - 1, k, k - count);
      }
    }
    const geo = new T.BufferGeometry();
    geo.setIndex(idx);
    geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
    const attr = new T.Float32BufferAttribute(curved, 3);
    geo.setAttribute("position", attr);
    const mat = new T.MeshBasicMaterial({ map, vertexColors: true, side: T.DoubleSide });
    const mesh = new T.Mesh(geo, mat);
    mesh.userData.paint = mat;
    groups[side ? "sides" : "bangs"].add(mesh);
    pieces.push({ mesh, flat, curved, detail });
  }
  card(
    1,
    [
      [-12, 2, 85, 65, 64],
      [-34, 14, 122, 158, 164],
      [-47, 26, 180, 190, 201],
      [-46, 31, 210, 197, 207],
      [-34, 19, 251, 199, 214],
      [-10, 9, 282, 200, 212],
      [24, 24.2, 295, 202, 202],
    ],
    13
  );
  card(
    1,
    [
      [3, 11, 112, 150, 146],
      [4, 38, 174, 191, 186],
      [7, 36, 224, 205, 199],
      [4, 24, 262, 208, 204],
      [-15, -14.8, 294, 201, 201],
    ],
    7,
    0.91
  );
  for (const s of [-1, 1]) {
    card(
      s,
      [
        [33, 47, 128, 139, 111],
        [47, 97, 188, 179, 79],
        [58, 111, 224, 184, 90],
        [67, 110, 250, 159, 88],
        [94, 94.2, 291, 105, 105],
      ],
      6,
      0.86
    );
    card(
      s,
      [
        [1, 12, 84, 65, 59],
        [20, 59, 117, 151, 128],
        [35, 82, 168, 194, 157],
        [42, 92, 206, 201, 165],
        [64, 98, 244, 182, 129],
        [92, 92.2, 274, 121, 121],
      ],
      9,
      1.02
    );
    card(
      s,
      [
        [11, 28, 84, 48, 30],
        [51, 92, 125, 151, 96],
        [70, 124, 181, 166, 72],
        [83, 135, 247, 117, 49],
        [86, 130, 297, 100, 52],
        [73, 106, 324, 115, 81],
        [60, 60.2, 334, 130, 130],
      ],
      13
    );
    card(
      s,
      [
        [23, 32, 87, 47, 37],
        [92, 120, 134, 103, 24],
        [117, 149, 220, 93, -5],
        [114, 143, 288, 81, -4],
        [85, 127, 333, 93, 20],
        [57, 57.2, 355, 112, 112],
      ],
      12,
      0.89
    );
    card(
      s,
      [
        [106, 123, 211, 60, 20],
        [105, 141, 296, 59, 9],
        [88, 121, 356, 98, 61],
        [63, 102, 406, 144, 117],
        [86, 116, 446, 166, 132],
        [92, 109, 469, 169, 146],
        [72, 72.2, 480, 168, 168],
      ],
      8,
      1.13,
      true
    );
    card(
      s,
      [
        [130, 132, 216, 15, 12],
        [141, 157, 274, 11, -12],
        [138, 161, 328, 20, -18],
        [98, 120, 393, 88, 52],
        [99, 125, 439, 142, 113],
        [127, 127.2, 430, 140, 140],
      ],
      7,
      0.83,
      true
    );
    card(
      s,
      [
        [9, 11, 104, 118, 117],
        [27, 43, 151, 182, 177],
        [38, 58, 204, 205, 199],
        [55, 67, 239, 193, 180],
        [83, 83.2, 267, 144, 144],
      ],
      4,
      1.05,
      false,
      true
    );
    card(
      s,
      [
        [42, 48, 105, 124, 122],
        [85, 110, 163, 164, 124],
        [102, 127, 235, 119, 96],
        [105, 128, 296, 107, 81],
        [87, 87.2, 344, 119, 119],
      ],
      5,
      0.96,
      false,
      true
    );
    card(
      s,
      [
        [118, 119, 192, 99, 98],
        [138, 145, 231, 64, 63],
        [160, 166, 282, 28, 24],
        [162, 166, 313, 12, 10],
        [143, 143.2, 333, 31, 31],
      ],
      2,
      0.98,
      true,
      true
    );
  }
  let last;
  return (mode, bend) => {
    const key = mode + ":" + bend;
    if (key === last) return;
    last = key;
    for (const m of old) m.visible = mode === "solid";
    for (const { mesh, flat, curved, detail } of pieces) {
      mesh.visible = mode !== "split" && mode !== "solid" && (!detail || mode === "layered");
      if (!mesh.visible) continue;
      const geo = mesh.geometry,
        p = geo.attributes.position;
      for (let i = 0; i < p.array.length; i++)
        p.array[i] = T.MathUtils.lerp(flat[i], curved[i], mode === "flat" ? 0 : bend);
      p.needsUpdate = true;
      geo.computeVertexNormals();
      geo.computeBoundingSphere();
    }
  };
}
