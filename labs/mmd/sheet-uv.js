import * as T from "three";

// Pixel coordinates are calibrated for the supplied 1536 × 1152 model sheet.
// Build only local material maps. Never export the whole reference with the GLB.
const { sin, cos, PI, abs, max, min, sqrt } = Math;
const { clamp, smoothstep } = T.MathUtils;
function canvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c.getContext("2d", { willReadFrequently: true });
}
function sharpen(ctx, strength) {
  const w = ctx.canvas.width,
    h = ctx.canvas.height;
  const img = ctx.getImageData(0, 0, w, h),
    p = img.data,
    src = p.slice();
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++)
      for (let k = 0; k < 3; k++) {
        const j = 4 * (x + y * w) + k;
        const blur = (src[j - 4] + src[j + 4] + src[j - w * 4] + src[j + w * 4]) * 0.25;
        p[j] += clamp((p[j] - blur) * strength, -24, 24);
      }
  ctx.putImageData(img, 0, 0);
}
function texture(ctx, name) {
  if (["Gilded hem", "Whale apron", "Indigo curls", "Puffed sleeves"].includes(name))
    sharpen(ctx, 0.55);
  const map = new T.CanvasTexture(ctx.canvas);
  map.name = name;
  map.flipY = false;
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}
function paint(mesh, map) {
  mesh.material = new T.MeshBasicMaterial({ map, vertexColors: true, side: T.DoubleSide });
}
function field(geo, fn) {
  const p = geo.attributes.position,
    n = geo.attributes.normal,
    uv = [],
    colors = [];
  for (let i = 0; i < p.count; i++) {
    const [u, v, c = 1] = fn(
      p.getX(i) * 500,
      1094 - p.getY(i) * 500,
      p.getZ(i) * 500,
      n.getZ(i),
      i
    );
    uv.push(u, v);
    colors.push(c, c, c);
  }
  geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
}
// Grow the valid texels outside the reference silhouette to prevent sampling
// the white background, face, cuffs or bows along mipmapped seams.
function isolate(sheet, rect, inside) {
  const [x, y, w, h] = rect,
    c = canvas(w, h);
  c.drawImage(sheet, x, y, w, h, 0, 0, w, h);
  const img = c.getImageData(0, 0, w, h),
    data = img.data;
  const valid = new Uint8Array(w * h),
    queue = new Int32Array(w * h);
  let end = 0;
  for (let k = 0; k < w * h; k++)
    if (inside(x + (k % w), y + Math.floor(k / w), data[k * 4], data[k * 4 + 1], data[k * 4 + 2])) {
      valid[k] = 1;
      queue[end++] = k;
    }
  const interior = end;
  for (let i = 0; i < end; i++) {
    const k = queue[i];
    for (const j of [k - w, k + w, k - 1, k + 1]) {
      if (j < 0 || j >= w * h || valid[j] || abs((j % w) - (k % w)) > 1) continue;
      valid[j] = 1;
      queue[end++] = j;
      data.set(data.subarray(k * 4, k * 4 + 4), j * 4);
    }
  }
  c.putImageData(img, 0, 0);
  const pad = canvas(w, h);
  pad.filter = "blur(7px)";
  pad.drawImage(c.canvas, 0, 0);
  const soft = pad.getImageData(0, 0, w, h).data;
  for (let i = interior; i < end; i++) {
    const j = queue[i] * 4;
    for (let k = 0; k < 3; k++) data[j + k] = soft[j + k];
  }
  c.putImageData(img, 0, 0);
  return c;
}
function interpolate(rows, y) {
  let i = 1;
  while (i < rows.length - 1 && rows[i][0] < y) i++;
  const [a, x] = rows[i - 1],
    [b, z] = rows[i];
  return x + (z - x) * clamp((y - a) / (b - a), 0, 1);
}
function hairMaps(sheet, root) {
  const front = root.getObjectByName("Hair");
  const fringe = isolate(sheet, [204, 80, 192, 218], (x, y, r, g, b) => {
    const d = abs(x - 301);
    return (
      b > r + 26 &&
      b > g + 21 &&
      b < 207 &&
      g < 158 &&
      r < 147 &&
      b > 104 &&
      y >= 89 + d * d * 0.004 &&
      d < 81 &&
      (y < 162 || d > min(56, (y - 157) * 0.86 + 6) || d < max(0, (208 - y) * 0.29)) &&
      (y < 243 || d < 68) &&
      !(d > 70 && y > 153 && y < 200)
    );
  });
  // Exclude stray face pixels near the parting while retaining crown highlights.
  const smooth = canvas(192, 218);
  smooth.filter = "blur(4px)";
  smooth.drawImage(fringe.canvas, 0, 0);
  for (let j = 65; j < 218; j++) {
    fringe.globalAlpha = smoothstep(j, 65, 96);
    fringe.drawImage(smooth.canvas, 0, j, 192, 1, 0, j, 192, 1);
  }
  fringe.globalAlpha = 1;
  // At grazing angles the front view has no reliable colour along the
  // temples. Fade to the sampled crown tone instead of stretching highlights.
  const temples = fringe.createLinearGradient(0, 0, 192, 0);
  for (const [stop, color] of [
    [0, "#3c508f"],
    [0.23, "#3c508fec"],
    [0.32, "#3c508f00"],
    [0.68, "#3c508f00"],
    [0.77, "#3c508fec"],
    [1, "#3c508f"],
  ])
    temples.addColorStop(stop, color);
  fringe.fillStyle = temples;
  fringe.fillRect(0, 0, 192, 218);
  const crown = fringe.createLinearGradient(0, 24, 0, 53);
  crown.addColorStop(0, "#344985");
  crown.addColorStop(1, "#34498500");
  fringe.fillStyle = crown;
  fringe.fillRect(0, 0, 192, 53);
  const tips = fringe.createLinearGradient(0, 157, 0, 218);
  tips.addColorStop(0, "#28428700");
  tips.addColorStop(1, "#5588eb");
  fringe.fillStyle = tips;
  fringe.fillRect(0, 157, 192, 61);
  field(front.geometry, (x, y, z, n) => [
    (97 + x * 0.86 * (1 - 0.28 * smoothstep(abs(x), 50, 88))) / 192,
    (clamp(y < 86 ? 110 + (86 - y) * 0.28 : max(110, y), 104, 294) - 80) / 218,
    0.61 + 0.39 * abs(n),
  ]);
  paint(front, texture(fringe, "Fringe"));
  const widths = [
    [88, 10],
    [105, 45],
    [135, 67],
    [180, 79],
    [240, 86],
    [295, 101],
    [375, 132],
    [421, 145],
    [470, 129],
    [505, 76],
    [522, 35],
  ];
  const back = isolate(
    sheet,
    [1040, 78, 390, 456],
    (x, y, r, g, b) =>
      b > r + 26 &&
      b > g + 22 &&
      g < 157 &&
      b > 94 &&
      !(y < 210 && abs(x - 1233) > 72) &&
      y >= 88 &&
      abs(x - 1233) < interpolate(widths, y)
  );
  const map = texture(back, "Indigo curls");
  const waves = root.getObjectByName("Waves");
  // Flattened locks with pointed tips, separate outer flyaways and a layered
  // back. Follow the longitudinal flow of the painted hair on each strand.
  const points = [],
    uv = [],
    colors = [],
    indices = [];
  function lock(keys, offset = 0, thin = false, side = 0) {
    const path = new T.CatmullRomCurve3(keys.map(([x, y, z]) => new T.Vector3(x, y, z)));
    const base = points.length / 3,
      N = thin ? 6 : 12,
      M = 34;
    for (let j = 0; j <= M; j++) {
      const v = j / M,
        f = v * (keys.length - 1),
        k = min(keys.length - 2, Math.floor(f));
      const w = T.MathUtils.lerp(keys[k][3], keys[k + 1][3], f - k);
      const p = path.getPoint(v),
        t = path.getTangent(v),
        length = Math.hypot(t.x, t.y) || 1;
      for (let i = 0; i < N; i++) {
        const a = (2 * PI * i) / N,
          d = sin(a) * w;
        const x = p.x + (side ? side * cos(a) * w * 0.43 : (d * t.y) / length),
          y = p.y - (side ? 0 : (d * t.x) / length),
          z = p.z + (side ? -side * d : cos(a) * w * (thin ? 0.34 : 0.49));
        points.push(x * 0.002, (1094 - y) * 0.002, z * 0.002);
        const Y = clamp(y + offset * 0.8, 98, 480);
        const radius = interpolate(widths, Y) * 0.92;
        const X = clamp(
          side
            ? side * (radius * 0.53 + offset + d * 0.83)
            : -x * 0.81 + offset + sin(v * 10 + offset) * 3 + cos(a) * w * 0.31,
          -radius,
          radius
        );
        uv.push((193 + X) / 390, (Y - 78) / 456);
        const shade =
          (0.55 + 0.45 * abs(cos(a)) ** 0.4) *
          (thin ? 1.08 : 1) *
          (1 + 0.26 * smoothstep(y, 410, 520));
        colors.push(shade, shade, shade);
        const h = base + j * N + i,
          l = base + j * N + ((i + 1) % N);
        if (j < M) indices.push(h, h + N, l, l, h + N, l + N);
      }
    }
  }
  // Preserve a closed scalp under the locks.
  const cap = new T.SphereGeometry(1, 44, 32);
  const pos = cap.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    pos.setXYZ(i, 0.166 * pos.getX(i), (1094 - 187 + y * 97) * 0.002, -0.089 + 0.119 * pos.getZ(i));
  }
  cap.computeVertexNormals();
  field(cap, (x, y) => [(193 - x * 0.75) / 390, (y - 78) / 456]);
  const scalp = new T.Mesh(cap);
  scalp.name = "Scalp";
  paint(scalp, map);
  root.add(scalp);
  for (let s of [-1, 1]) {
    const strand = (list, offset, thin) =>
      lock(
        list.map(([x, ...rest]) => [x * s, ...rest]),
        offset,
        thin
      );
    for (let i = 0; i < 7; i++) {
      const a = i / 6,
        x = 10 + 124 * a,
        z = -145 + 88 * a * a,
        t = 453 + 18 * sin(12 * a + s);
      strand(
        [
          [a * 48, 132, -47, 1],
          [a * 66, 198, -87 + a * a * 68, 20],
          [a * 83, 254, -100 + 70 * a * a, 20],
          [x * 0.83, 324, z + 16, 21],
          [x + 11 + 5 * sin(i), 397 + 11 * cos(i), z, 20],
          [x - 9, t, z - 9, 15],
          [x + 4, t + 29, z - 2, 8],
          [x + 17, t + 38, z, 3],
          [x + 23, t + 30, z + 6, 0.05],
        ],
        sin(i + s) * 9
      );
    }
    for (let i = 0; i < 6; i++) {
      const a = i / 5,
        x = 8 + a * 105,
        z = -177 + 51 * a * a,
        y = 466 + 19 * sin(9 * a + s * 2);
      strand(
        [
          [a * 29, 133, -59, 1],
          [a * 59, 191, -95 + 26 * a * a, 17],
          [a * 71, 250, -108 + 21 * a * a, 18],
          [x * 0.75 - 5, 320, z + 37, 17],
          [x + 14, 390, z + 1, 18],
          [x + 10, 416, z - 6, 16],
          [x - 6, y, z - 7, 12],
          [x + 2, y + 32, z - 3, 8],
          [x + 15, y + 42, z + 2, 3],
          [x + 26, y + 34, z + 5, 0.02],
        ],
        i * 2 - 6
      );
    }
    // Radial side locks cover the flattened edges of the rear layers.
    for (let j = 0; j < 4; j++) {
      const k = j / 3,
        end = 421 + 16 * sin(4 * j + s);
      lock(
        [
          [s * 52, 143, -37, 2],
          [s * 70, 200, -18 - 46 * k, 20],
          [s * 80, 252, -29 - 47 * k, 20],
          [s * (104 - 5 * k), 313, -42 - 64 * k, 25],
          [s * (123 - 13 * k), 365, -58 - 76 * k, 30],
          [s * (138 - 18 * k), end, -67 - 84 * k, 24],
          [s * (136 - 22 * k), end + 37, -55 - 78 * k, 15],
          [s * (146 - 25 * k), end + 55, -59 - 82 * k, 7],
          [s * (152 - 25 * k), end + 55, -77 - 82 * k, 0.01],
        ],
        j * 9 - 14,
        false,
        s
      );
    }
    strand(
      [
        [51, 157, -18, 1],
        [77, 215, -19, 13],
        [85, 272, -32, 18],
        [104, 325, -38, 25],
        [117, 373, -53, 28],
        [132, 417, -79, 25],
        [124, 461, -86, 19],
        [135, 496, -82, 8],
        [156, 503, -68, 0.05],
      ],
      1
    );
    strand(
      [
        [49, 172, -20, 1],
        [74, 218, -24, 16],
        [83, 274, -53, 21],
        [102, 347, -81, 26],
        [122, 400, -103, 27],
        [111, 461, -113, 17],
        [124, 492, -116, 8],
        [142, 496, -111, 0.05],
      ],
      -2
    );
    strand(
      [
        [77, 208, 9, 1],
        [94, 253, 4, 3],
        [125, 300, 3, 5],
        [157, 331, 5, 4],
        [167, 362, 0, 3],
        [154, 388, 0, 0.01],
      ],
      4,
      true
    );
    strand(
      [
        [68, 177, -6, 1],
        [70, 237, -3, 9],
        [88, 288, 1, 14],
        [110, 347, 0, 21],
        [144, 401, -23, 17],
        [139, 450, -40, 12],
        [151, 483, -35, 5],
        [167, 484, -26, 0.1],
      ],
      6
    );
    strand(
      [
        [71, 187, -6, 1],
        [86, 244, -10, 4],
        [129, 313, -8, 5],
        [123, 349, 3, 7],
        [171, 389, -15, 6],
        [184, 424, -17, 4],
        [163, 447, -23, 8],
        [176, 467, -24, 5],
        [194, 461, -19, 3],
        [197, 448, -16, 0.08],
      ],
      -6,
      true
    );
    for (let j = 0; j < 3; j++) {
      const x = j * 10,
        z = -19 - j * 13;
      strand(
        [
          [65, 202, z, 1],
          [83, 260, z, 2],
          [109 + x, 306 + j * 6, z, 3],
          [132 + x, 347 + j * 5, z, 3.5],
          [112 + x, 392, z, 2],
          [135 + x, 446 - j * 9, z, 3],
          [150 + x, 466 - j * 6, z, 0.08],
        ],
        j * 5,
        true
      );
    }
  }
  lock([
    [0, 136, -56, 2],
    [0, 205, -100, 32],
    [3, 265, -115, 26],
    [0, 323, -146, 17],
    [-9, 373, -166, 2],
    [-12, 384, -169, 0.05],
  ]);
  const g = new T.BufferGeometry();
  for (const [key, list, size] of [
    ["position", points, 3],
    ["uv", uv, 2],
    ["color", colors, 3],
  ])
    g.setAttribute(key, new T.Float32BufferAttribute(list, size));
  g.setIndex(indices);
  g.computeVertexNormals();
  waves.geometry = g;
  paint(waves, map);
}

// A regular UV grid with a split seam for wrapped cloth.
function panel(n, m, fn) {
  const g = new T.BufferGeometry(),
    points = [],
    uv = [],
    colors = [],
    indices = [];
  for (let j = 0; j <= m; j++)
    for (let i = 0; i <= n; i++) {
      const [x, y, z, u, v, c = 1] = fn(i / n, j / m);
      points.push(0.002 * x, (1094 - y) * 0.002, 0.002 * z);
      uv.push(u, v);
      colors.push(c, c, c);
      const h = j * (n + 1) + i;
      if (i < n && j < m) indices.push(h, h + n + 1, h + 1, h + 1, h + n + 1, h + n + 2);
    }
  g.setAttribute("position", new T.Float32BufferAttribute(points, 3));
  g.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}
export function dress(sheet, root) {
  const skirt = root.getObjectByName("Skirt");
  // Rectify the curved embroidered hem. Across occlusions, borrow plain
  // pleats from the uncovered panel on the right of the front view.
  const cloth = canvas(1024, 312);
  for (let i = 0; i < 1024; i++) {
    const a = (i * 2 * PI) / 1024;
    const side = abs(cos(a)) < 0.635;
    const d = side ? -cos(a) * 124 : sin(a) * 168;
    const x = side ? 776 + d : 296 + d;
    const hem = side ? 692 - 23 * ((x - 752) / 110) ** 2 : 693 - 33 * (d / 155) ** 2;
    const stripe = 412 + sin(a * 11) * 7;
    cloth.drawImage(sheet, stripe, 543, 1, 50, i, 0, 1, 267);
    const top = side ? 631 : abs(d) < 78 ? 613 : 598;
    const height = hem - top;
    // Blend from the repeated plain area to the embroidered hem.
    for (let j = 0; j < height; j++) {
      cloth.globalAlpha = clamp(j / 9, 0, 1);
      cloth.drawImage(sheet, x, top + j, 1, 1, i, Math.round(267 - height + j), 1, 1);
    }
    cloth.globalAlpha = 1;
    cloth.drawImage(sheet, x, hem - 2, 1, 34, i, 266, 1, 46);
  }
  const map = texture(cloth, "Gilded hem");
  function flared(u, v) {
    const a = 2 * PI * u,
      t = 1.145 * v;
    const pleat = t * t * (3 * cos(20 * a) + 1.3 * cos(40 * a));
    const r = 55 + t * 120 + pleat;
    const edge = max(0, (t - 1) / 0.145);
    return [
      r * sin(a),
      424 + t * (267 - 40 * sin(a) ** 2) + pleat * 0.44 + edge * (2 + 3 * cos(36 * a)),
      6 + 14 * t + (50 + 87 * t + pleat) * cos(a),
      u,
      t < 1 ? 0.856 * t : 0.856 + 0.14 * edge,
      0.84 + 0.12 * cos(20 * a) + 0.04 * cos(40 * a),
    ];
  }
  skirt.geometry = panel(180, 40, flared);
  paint(skirt, map);
  // Keep a dark internal lining below the pleats.
  const lining = new T.Mesh(
    panel(180, 2, (u, v) => {
      const [x, y, z] = flared(u, 0.985);
      return [x * (1 - v), y - 56 * v, z * (1 - v), u, v];
    }),
    new T.MeshBasicMaterial({ color: 0x181c3a, side: T.DoubleSide })
  );
  lining.name = "Lining";
  root.add(lining);
  root.remove(root.getObjectByName("Embroidery"));
  const apron = root.getObjectByName("Apron");
  const sash = apron.geometry;
  // Keep the two rear ribbons, replacing all embossed front decorations.
  const remaining = [];
  const index = sash.index.array;
  for (let i = 0; i < index.length; i += 3)
    if (sash.attributes.position.getZ(index[i]) < 0) remaining.push(...index.subarray(i, i + 3));
  keepTriangles(sash, remaining);
  const tie = new T.Mesh(
    sash,
    new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide })
  );
  tie.name = "Sash";
  root.add(tie);
  const bib = canvas(196, 200);
  bib.drawImage(sheet, 198, 417, 196, 200, 0, 0, 196, 200);
  const w = [
    [427, 51],
    [440, 65],
    [458, 76],
    [489, 85],
    [514, 89],
    [534, 86],
    [560, 76],
    [578, 62],
    [593, 47],
    [605, 26],
    [611, 1],
  ];
  apron.geometry = panel(42, 42, (u, v) => {
    const y = 427 + 183 * v,
      k = 2 * u - 1;
    const half = interpolate(w, y),
      x = k * half;
    const t = (y - 424) / 265,
      ruffle = smoothstep(abs(k), 0.81, 1);
    const z =
      13 +
      14 * t +
      (52 + t * 87) * sqrt(max(0.09, 1 - (x / (58 + t * 120)) ** 2)) +
      9 * sin((PI * v) / 2) +
      ruffle * (3 + 2 * cos(y * 0.55));
    return [x, y, z, (100 - 5 * v + x * 0.97) / 196, (y - 417) / 200, 1];
  });
  paint(apron, texture(bib, "Whale apron"));
  const sleeve = root.getObjectByName("Sleeves");
  const puff = isolate(
    sheet,
    [717, 287, 92, 236],
    (x, y, r, g, b) =>
      r < 60 &&
      b < 128 &&
      b - r > 22 &&
      abs(x - 764) <
        interpolate(
          [
            [290, 7],
            [320, 27],
            [355, 32],
            [386, 18],
            [440, 20],
            [500, 33],
            [520, 23],
          ],
          y
        )
  );
  const geo = sleeve.geometry,
    colors = geo.attributes.color;
  const c = canvas(116, 236);
  c.drawImage(puff.canvas, 0, 0);
  c.fillStyle = "white";
  c.fillRect(92, 0, 24, 236);
  field(geo, (x, y, z, n, i) => {
    // The first sweep of each sleeve is the continuous cloth above the cuff.
    if (i % (colors.count / 2) >= 24 * 25) return [0.94, 0.5, 1];
    const center = interpolate(
      [
        [290, 75],
        [310, 82],
        [350, 94],
        [384, 83],
        [430, 99],
        [470, 116],
        [504, 144],
      ],
      y
    );
    const dx = abs(x) - center;
    const dy = y + smoothstep(y, 380, 460) * 0.48 * dx;
    return [(47 + dx * 0.86) / 116, (dy - 287) / 236, 0.76 + 0.24 * abs(n)];
  });
  const col = geo.attributes.color;
  for (let i = 0; i < col.count; i++)
    if (geo.attributes.uv.getX(i) > 0.93) col.copyAt(i, colors, i);
  paint(sleeve, texture(c, "Puffed sleeves"));
  const top = root.getObjectByName("Bodice");
  // Fabric-only samples, excluding the brooch, buttons and overlapping hair.
  const cotton = isolate(
    sheet,
    [227, 268, 150, 162],
    (x, y, r, g, b) => r > 188 && g > 185 && b > 183 && abs(r - b) < 32 && y > 280
  );
  const trim = canvas(180, 162);
  trim.drawImage(cotton.canvas, 0, 0);
  trim.fillStyle = "white";
  trim.fillRect(150, 0, 30, 162);
  const base = top.geometry.attributes.color;
  field(top.geometry, (x, y, z, n, i) => {
    if (base.getZ(i) < 0.29 || base.getX(i) < 0.31) return [0.937, 0.5];
    return [
      clamp((74 + x) / 180, 0.02, 0.817),
      clamp((y - 268) / 162, 0.02, 0.98),
      0.9 + 0.1 * abs(n),
    ];
  });
  const pigment = top.geometry.attributes.color;
  for (let i = 0; i < pigment.count; i++)
    if (top.geometry.attributes.uv.getX(i) > 0.9) pigment.copyAt(i, base, i);
  paint(top, texture(trim, "Cotton pleats"));
}
function eyes(sheet, source) {
  const atlas = canvas(1024, 1024);
  atlas.drawImage(source.image, 0, 0, 1024, 1024);
  atlas.imageSmoothingQuality = "high";
  for (const [x, cx] of [
    [271, 256],
    [331, 768],
  ]) {
    const detail = canvas(20, 27);
    detail.drawImage(sheet, x - 10, 196, 20, 27, 0, 0, 20, 27);
    sharpen(detail, 1.4);
    atlas.save();
    atlas.beginPath();
    atlas.ellipse(cx, 292, 242, 269, 0, 0, 2 * PI);
    atlas.clip();
    atlas.drawImage(detail.canvas, cx - 242, 23, 484, 538);
    atlas.restore();
  }
  const map = texture(atlas, "Reference irises");
  map.wrapS = map.wrapT = T.RepeatWrapping;
  return map;
}
export function applySheet(sheet, root, source) {
  if (sheet.naturalWidth !== 1536 || sheet.naturalHeight !== 1152)
    throw Error("需要鲸蓝三视图原稿");
  hairMaps(sheet, root);
  dress(sheet, root);
  return eyes(sheet, source);
}

// Retain Gene's eyelash and lip UV islands. Pack a separate cheek/skin
// patch sampled from the front view next to those islands.
export function facePatch(sheet, mesh) {
  const face = mesh.geometry,
    uv = face.attributes.uv,
    p = face.attributes.position;
  const patch = isolate(sheet, [246, 159, 110, 102], (x, y, r, g, b) => {
    const d = abs(x - 301);
    return (
      r > 214 &&
      r > g &&
      g > 173 &&
      b < g + 7 &&
      y > 170 &&
      y < 257 - d * 0.34 &&
      d < 46 &&
      (y > 224 || d < 12 || y < 188) &&
      !(y > 234 && y < 246 && d < 8)
    );
  });
  const atlas = canvas(1280, 1024);
  atlas.drawImage(mesh.material.map.image, 0, 0, 1024, 1024);
  atlas.filter = "blur(4px)";
  atlas.drawImage(patch.canvas, 1040, 10, 220, 204);
  atlas.filter = "none";
  atlas.drawImage(sheet, 294, 238, 14, 5, 1136, 167, 28, 10);
  // Trace the tiny lip line over the five-pixel swatch so it survives filtering.
  atlas.beginPath();
  atlas.moveTo(1141, 172);
  atlas.quadraticCurveTo(1147, 169, 1150, 171);
  atlas.quadraticCurveTo(1154, 169, 1159, 172);
  atlas.strokeStyle = "#af756c";
  atlas.lineWidth = 1.35;
  atlas.stroke();
  atlas.fillStyle = "#dcad97";
  atlas.beginPath();
  atlas.ellipse(1149, 133, 1.25, 0.85, 0, 0, 2 * PI);
  atlas.fill();
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i),
      v = uv.getY(i);
    const x = p.getX(i) * 500,
      y = 1094 - p.getY(i) * 500;
    if (v > 0.215 || (v > 0.14 && abs(u - 0.5) < 0.025) || (y > 234 && y < 249 && abs(x) < 17)) {
      uv.setXY(
        i,
        (1150 + 2 * clamp(x, -49, 49)) / 1280,
        (10 + 2 * (clamp(y, 164, 255) - 159)) / 1024
      );
    } else uv.setX(i, u * 0.8);
  }
  mesh.material.map = texture(atlas, "Complexion");
}

// Read the back width and profile depth from the calibrated blue
// silhouette. Compare to the outermost strand edges at the same height.
function hairEnvelope(sheet, tails, blue) {
  const ctx = canvas(1536, 540);
  ctx.drawImage(sheet, 0, 0);
  const rgb = ctx.getImageData(0, 0, 1536, 540).data;
  function extent(start, end, y) {
    const sign = Math.sign(end - start);
    for (let x = end; x !== start; x -= sign) {
      const i = (y * 1536 + x) * 4;
      if (blue(x, y, rgb[i], rgb[i + 1], rgb[i + 2])) return abs(x - start);
    }
    return 0;
  }
  const rows = [];
  for (let y = 230; y <= 480; y += 10) {
    const h = (y - 90) * 2.36 - 30;
    let width = 0,
      depth = 0;
    for (const { mesh, rest: p } of tails) {
      const idx = mesh.geometry.index.array;
      for (let j = 0; j < idx.length; j++) {
        const a = idx[j],
          b = idx[j % 3 === 2 ? j - 2 : j + 1];
        const v = 226 - p.getY(a),
          w = 226 - p.getY(b);
        if (v < h === w < h) continue;
        const t = (h - v) / (w - v);
        width = max(width, abs(T.MathUtils.lerp(p.getX(a), p.getX(b), t)));
        depth = max(depth, -T.MathUtils.lerp(p.getZ(a), p.getZ(b), t));
      }
    }
    const target = (extent(1234, 1430, y) + extent(1234, 1038, y)) * 1.18;
    const profile = extent(770, 989, y) * 2.36;
    rows.push([h, width, depth, target, profile]);
  }
  const ratios = rows.map(([h], i) => {
    const nearby = rows.slice(max(0, i - 2), i + 3);
    return [
      h,
      ...[1, 2].map((k) => {
        const sum = (j) => nearby.reduce((s, r) => s + r[j], 0);
        return clamp(sum(k + 2) / sum(k), 0.82, 1.3);
      }),
    ];
  });
  return tails.map(({ rest: p }) => {
    const fitted = p.clone();
    for (let i = 0; i < p.count; i++) {
      const y = 226 - p.getY(i),
        v = clamp((y - rows[0][0]) / 23.6, 0, rows.length - 1);
      const weight = smoothstep(y, 257, 465);
      const scale = (k) =>
        1 +
        weight * (T.MathUtils.lerp(ratios[Math.floor(v)][k], ratios[Math.ceil(v)][k], v % 1) - 1);
      fitted.setXYZ(i, p.getX(i) * scale(1), p.getY(i), p.getZ(i) * scale(2));
    }
    return fitted;
  });
}

// Head-space hair study. Control points are in the 396-unit crown frame,
// with positive depth towards the face. Textures use the original sheet.
export function hairStudy(sheet) {
  const root = new T.Group();
  const blue = (x, y, r, g, b) => b > r + 25 && b > g + 20 && b > 88 && g < 156 && r < 142;
  const bangsMap = isolate(sheet, [212, 85, 180, 180], (x, y, r, g, b) => {
    const d = abs(x - 301);
    return (
      blue(x, y, r, g, b) &&
      y > 90 + d * d * 0.005 &&
      d < 78 &&
      (y < 162 || d < max(0, (208 - y) * 0.31) || d > min(59, (y - 158) * 0.85 + 5)) &&
      !(d > 69 && y > 152 && y < 200)
    );
  });
  // Keep painted highlights in the reliable swatch and blend out the
  // headband/face boundary before mapping along the outer locks.
  const pixels = bangsMap.getImageData(0, 0, 180, 180);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const x = ((i / 4) % 180) - 89,
      y = Math.floor(i / 720);
    const w =
      smoothstep(y, 28, 43) * (1 - smoothstep(y, 66, 84)) * (1 - smoothstep(abs(x), 49, 64));
    const ramp = smoothstep(y, 0, 95);
    const tone = [49 + 21 * ramp, 65 + 24 * ramp, 126 + 39 * ramp];
    for (let j = 0; j < 3; j++)
      pixels.data[i + j] = T.MathUtils.lerp(tone[j], pixels.data[i + j], w);
  }
  bangsMap.putImageData(pixels, 0, 0);
  const fringe = texture(bangsMap, "Crown");
  const waves = texture(
    isolate(
      sheet,
      [1050, 80, 368, 448],
      (x, y, r, g, b) =>
        blue(x, y, r, g, b) && abs(x - 1234) < min(145, 62 + max(0, y - 190) * 0.32) && y >= 90
    ),
    "Indigo curls"
  );
  const groups = {};
  function grid(name, rows, cols, map, point) {
    const verts = [],
      uv = [],
      colors = [],
      idx = [];
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        const [x, y, z, u, v, l] = point(j / rows, i / cols, j);
        verts.push(x, 226 - y, z);
        uv.push(u, v);
        colors.push(l, l, l);
        const k = j * (cols + 1) + i;
        if (j && i) idx.push(k - cols - 2, k - 1, k, k - cols - 2, k, k - cols - 1);
      }
    const geo = new T.BufferGeometry();
    for (const [attr, data, n] of [
      ["position", verts, 3],
      ["uv", uv, 2],
      ["color", colors, 3],
    ])
      geo.setAttribute(attr, new T.Float32BufferAttribute(data, n));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mesh = new T.Mesh(
      geo,
      new T.MeshBasicMaterial({ map, vertexColors: true, side: T.DoubleSide })
    );
    mesh.userData.paint = mesh.material;
    if (!groups[name]) {
      groups[name] = new T.Group();
      root.add(groups[name]);
    }
    groups[name].add(mesh);
  }
  const frontUV = (x, y) => {
    // Fade into the clean crown swatch away from the painted bangs.
    const v = clamp((y + 32) / 2.43 + 2, 2, 125);
    return [(89 + clamp(x / 2.45, -80, 80)) / 180, v / 180];
  };
  // Extend the rear of the cap to the nape while leaving the eyes free.
  grid("crown", 42, 100, waves, (t, u) => {
    const a = (u - 0.5) * 2 * PI,
      b = t * (1.06 + 1.41 * smoothstep(abs(a), 0.51, 1.73));
    const x = 185 * sin(b) * sin(a),
      y = 177 - 205 * cos(b),
      z = 202 * sin(b) * cos(a) - 48 * smoothstep(t, 0.78, 1) * (1 - smoothstep(abs(a), 0.5, 1.26));
    return [
      x,
      y,
      z,
      (184 + x * 0.32) / 368,
      max(12, (y + 26) * 0.41 + 8) / 448,
      0.83 + 0.12 * cos(21 * a),
    ];
  });
  // Elliptical sections in a frame perpendicular to the guide spline.
  function lock(name, keys, angle, thickness, offset, light = 1) {
    const path = new T.CatmullRomCurve3(keys.map(([x, y, z]) => new T.Vector3(x, y, z)));
    const widths = new T.CatmullRomCurve3(
      keys.map((p, i) => new T.Vector3(i, p[3], 0)),
      false,
      "catmullrom"
    );
    const front = name === "bangs" || name === "tuft";
    let p, w, right, normal;
    const facing = new T.Vector3(sin(angle), 0, cos(angle));
    grid(name, keys.length * 7, 16, front ? fringe : waves, (t, u) => {
      if (!u) {
        p = path.getPoint(t);
        w = max(0.18, widths.getPoint(t).y);
        const tangent = path.getTangent(t);
        right = tangent.clone().cross(facing).normalize();
        normal = right.clone().cross(tangent).normalize();
      }
      const a = 2 * PI * u,
        d = sin(a) * w;
      const { x, y, z } = p
        .clone()
        .addScaledVector(right, d)
        .addScaledVector(normal, cos(a) * w * thickness);
      const shade =
        (0.1 + 0.9 * abs(cos(a)) ** 0.52) *
        light *
        (0.92 + 0.065 * cos(18 * sin(a) + offset) + 0.025 * sin(39 * sin(a) + offset)) *
        (front ? 1 : 1 + 0.35 * smoothstep(t, 0.72, 1));
      const [s, v] =
        name === "tuft"
          ? [0.5, 0.26 + t * 0.25]
          : front
            ? frontUV(x, y)
            : [
                (184 +
                  offset * (0.38 + 0.62 * smoothstep(t, 0.19, 0.64)) +
                  d * 0.36 +
                  sin(8 * t + offset) * 4) /
                  368,
                clamp(22 + t * 403, 22, 425) / 448,
              ];
      return [x, y, z, s, v, shade];
    });
  }
  // Central swept fringe and a smaller split tip.
  lock(
    "bangs",
    [
      [-8, -12, 68, 5],
      [-15, 24, 148, 36],
      [-20, 90, 198, 49],
      [-13, 165, 213, 40],
      [-2, 223, 208, 22],
      [13, 247, 204, 10],
      [31, 256, 199, 0.3],
    ],
    0,
    0.44,
    0
  );
  lock(
    "bangs",
    [
      [2, 0, 102, 5],
      [24, 61, 188, 33],
      [30, 145, 212, 34],
      [25, 204, 209, 18],
      [3, 248, 201, 0.2],
    ],
    0,
    0.43,
    4
  );
  lock(
    "tuft",
    [
      [15, -11, 38, 5],
      [30, -73, 22, 12],
      [4, -129, 10, 12],
      [-62, -138, 5, 10],
      [-114, -100, 0, 7],
      [-125, -52, 0, 0.15],
    ],
    0,
    0.6,
    6,
    1.2
  );
  for (const s of [-1, 1]) {
    const strand = (name, keys, a, h, o, l) =>
      lock(
        name,
        keys.map(([x, ...rest]) => [s * x, ...rest]),
        s * a,
        h,
        o * s,
        l
      );
    strand(
      "bangs",
      [
        [5, -12, 67, 6],
        [54, 16, 136, 36],
        [83, 78, 175, 50],
        [101, 149, 188, 41],
        [122, 204, 171, 19],
        [144, 237, 147, 0.2],
      ],
      0.45,
      0.5,
      3
    );
    strand(
      "bangs",
      [
        [25, -9, 48, 3],
        [99, 24, 111, 45],
        [137, 101, 133, 53],
        [156, 189, 118, 43],
        [164, 257, 86, 32],
        [137, 302, 101, 19],
        [98, 318, 118, 0.2],
      ],
      0.66,
      0.62,
      1
    );
    strand(
      "bangs",
      [
        [63, -1, 20, 4],
        [136, 55, 68, 38],
        [176, 135, 77, 39],
        [185, 220, 64, 38],
        [169, 292, 71, 31],
        [135, 344, 92, 0.2],
      ],
      1.01,
      0.6,
      3
    );
    strand(
      "bangs",
      [
        [63, 52, 154, 1],
        [110, 118, 182, 12],
        [133, 165, 169, 10],
        [128, 214, 165, 5],
        [115, 241, 156, 0.2],
      ],
      0.59,
      0.41,
      11,
      1.02
    );
    strand(
      "bangs",
      [
        [115, 112, 159, 1],
        [144, 183, 158, 14],
        [155, 245, 109, 12],
        [138, 293, 107, 8],
        [105, 304, 128, 0.2],
      ],
      0.51,
      0.61,
      9,
      1.09
    );
    strand(
      "bangs",
      [
        [144, 154, 138, 1],
        [174, 233, 97, 18],
        [166, 285, 93, 17],
        [147, 323, 112, 8],
        [121, 333, 100, 0.2],
      ],
      0.69,
      0.57,
      11,
      0.89
    );
    strand(
      "sides",
      [
        [136, 108, 52, 8],
        [166, 207, 43, 35],
        [160, 307, 55, 43],
        [125, 380, 84, 34],
        [111, 434, 98, 22],
        [136, 465, 106, 11],
        [158, 452, 106, 0.3],
      ],
      0.52,
      0.57,
      42,
      1.17
    );
    strand(
      "sides",
      [
        [151, 152, 96, 6],
        [177, 231, 82, 20],
        [157, 322, 86, 20],
        [119, 364, 121, 12],
        [100, 406, 121, 0.2],
      ],
      0.32,
      0.46,
      12
    );
    for (let i = 0; i < 6; i++) {
      const f = i / 5,
        a = f * 1.38;
      const x = sin(a) * 191,
        z = -cos(a) * 195;
      const end = 981 - 94 * f + 45 * sin(i * 3.6 + s);
      const X = 24 + f * 300,
        Z = -286 + 181 * f * f;
      strand(
        "waves",
        [
          [x * 0.15, 3, z * 0.25, 3],
          [x * 0.65, 52, z * 0.72, 38],
          [x, 156, z, 49],
          [x, 280, z - 8, 60],
          [x * 1.09, 438, z - 19, 67],
          [X * 0.81 + 23, 572, Z + 10, 72],
          [X + 40, 692, Z, 69],
          [X - 16, 790, Z - 4, 58],
          [X + 9, end - 60, Z - 4, 43],
          [X + 2, end, Z, 23],
          [X - 45, end + 21, Z + 18, 0.3],
        ],
        PI - a,
        0.72,
        9 + f * 93,
        0.89
      );
    }
    for (let i = 0; i < 4; i++) {
      const f = i / 3,
        X = 30 + f * 260,
        Z = -341 + 129 * f * f,
        Y = 930 - 45 * f + 55 * sin(i * 4 + s);
      strand(
        "waves",
        [
          [8 + 10 * f, -16, -70, 3],
          [17 + 88 * f, 36, -165 + 25 * f, 34],
          [22 + 130 * f, 157, -238 + 42 * f * f, 44],
          [27 + 152 * f, 347, -261 + 48 * f * f, 50],
          [X * 0.68 + 25, 503, Z + 48, 55],
          [X + 38, 617, Z, 62],
          [X - 11, 757, Z - 8, 45],
          [X + 17, Y - 63, Z, 38],
          [X + 11, Y, Z, 19],
          [X - 35, Y + 22, Z + 8, 0.3],
        ],
        PI - 0.65 * f,
        0.5,
        13 + f * 94,
        1.15
      );
    }
    strand(
      "waves",
      [
        [163, 147, 1, 2],
        [178, 314, -6, 37],
        [218, 447, 1, 47],
        [285, 581, 17, 48],
        [257, 695, 31, 41],
        [309, 801, 36, 34],
        [303, 872, 38, 22],
        [269, 908, 38, 0.2],
      ],
      0.93,
      0.7,
      97,
      1.2
    );
    strand(
      "wisps",
      [
        [172, 248, 4, 1],
        [222, 347, -22, 10],
        [307, 445, -34, 13],
        [284, 554, -52, 13],
        [374, 687, -67, 17],
        [390, 758, -53, 15],
        [351, 806, -28, 11],
        [380, 831, -18, 6],
        [405, 808, -10, 0.1],
      ],
      0.2,
      0.66,
      65,
      1.3
    );
    strand(
      "wisps",
      [
        [181, 190, -37, 0.4],
        [206, 324, -78, 11],
        [298, 497, -128, 19],
        [370, 605, -151, 9],
        [308, 720, -131, 1],
      ],
      0.45,
      0.6,
      21
    );
  }

  // A simple display bust conceals the cropped neck in full-length views.
  const profile = [
    [0, 410],
    [73, 410],
    [77, 433],
    [138, 454],
    [190, 480],
    [208, 533],
    [215, 634],
    [196, 688],
    [126, 716],
    [0, 724],
  ];
  grid("stand", profile.length - 1, 64, null, (t, u, j) => {
    const [r, y] = profile[j],
      a = u * 2 * PI;
    const l = (0.044 + 0.024 * cos(a - 0.6)) * (j === 1 ? 2.2 : 1);
    return [r * sin(a), y, r * cos(a) * (j < 3 ? 1.05 : 0.8), u, t, l];
  });
  groups.stand.children[0].material.color.set("#9aafe6");
  const tails = [...groups.waves.children, ...groups.wisps.children].map((mesh) => ({
    mesh,
    rest: mesh.geometry.attributes.position.clone(),
  }));
  const aligned = hairEnvelope(sheet, tails, blue);
  let previous;
  function resize(length, align) {
    const state = length + ":" + align;
    if (previous === state) return;
    for (const [i, { mesh, rest }] of tails.entries()) {
      const pos = mesh.geometry.attributes.position;
      pos.copyArray((align ? aligned[i] : rest).array);
      for (let i = 0; i < rest.count; i++) {
        const y = rest.getY(i);
        pos.setY(i, y + (length - 1) * min(0, y + 126));
      }
      pos.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
      mesh.geometry.computeBoundingSphere();
    }
    previous = state;
  }
  const cap = groups.crown.children[0].geometry;
  const originalCap = cap.attributes.position.clone();
  let rounded = false;
  function conform(fit, radial = false) {
    // Backing under the roots only. Blend out before the temples and the
    // visible mid-lengths, and restore the exact old cap for other modes.
    if (rounded !== radial) {
      rounded = radial;
      const p = cap.attributes.position;
      p.copy(originalCap);
      if (radial)
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i),
            z = p.getZ(i),
            h = 226 - p.getY(i);
          const f =
            smoothstep(-z / (Math.hypot(x, z) + 0.01), 0.18, 0.63) * (1 - smoothstep(h, 18, 118));
          p.setXYZ(i, x * (1 + 0.235 * f), p.getY(i), z * (1 + 0.12 * f));
        }
      p.needsUpdate = true;
      cap.computeVertexNormals();
      cap.computeBoundingSphere();
    }
    // The extended occipital fit already fills part of the clearance
    // included in the original hair guides. Preserve legacy saved heads.
    const [px, py, pz] = fit?.lower ? [19.5, 29, 24.5] : [25, 32, 30];
    const sx = fit ? (fit.rx + px) / 185 : 1,
      sy = fit ? (fit.ry + py) / 205 : 1,
      sz = fit ? (fit.rz + pz) / 202 : 1;
    for (const [id, g] of Object.entries(groups)) {
      if (id === "stand") continue;
      g.scale.set(sx, sy, sz);
      g.position.y = 49 - 49 * sy + (177 - (fit?.cy ?? 177));
    }
  }
  return { root, groups, resize, conform };
}

export function keepTriangles(geo, kept) {
  const ids = [...new Set(kept)];
  const remap = new Map(ids.map((id, i) => [id, i]));
  for (const [name, attribute] of Object.entries(geo.attributes)) {
    const compact = new attribute.array.constructor(ids.length * attribute.itemSize);
    ids.forEach((id, i) => {
      const j = id * attribute.itemSize;
      compact.set(attribute.array.subarray(j, j + attribute.itemSize), i * attribute.itemSize);
    });
    geo.setAttribute(
      name,
      new T.BufferAttribute(compact, attribute.itemSize, attribute.normalized)
    );
  }
  geo.setIndex(kept.map((id) => remap.get(id)));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
}
