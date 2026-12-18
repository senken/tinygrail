// Geometry authored in reference-sheet units: x relative to the face centre,
// y down from the top edge and z toward the front camera. Export in metres.
import * as T from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
const root = process.env.TG3D_ROOT || "G:/models/tg3d";
const scene = new T.Group();
scene.name = "Astra · Tide";
const { cos, sin, PI, abs, sqrt, exp, max, min, pow } = Math,
  tau = 2 * PI;
const sides = [-1, 1],
  V = (...p) => new T.Vector3(...p),
  C = (c) => new T.Color(c);
const mix = (a, b, t) => C(a).lerp(C(b), T.MathUtils.clamp(t, 0, 1));
const navy = 0x202757,
  blue = 0x313976,
  dark = 0x141837,
  white = 0xfffaf5,
  lace = 0xf4e8ed,
  gold = 0xeab478,
  skin = 0xffdfce,
  ink = 0x302032;
const batches = new Map();
let batch;
function part(name) {
  if (!batches.has(name)) batches.set(name, { points: [], colors: [], faces: [] });
  batch = batches.get(name);
}
// Duplicate the end ring only on open patches. Keep shared normals across seams.
function surface(n, m, fn, paint, closed = true, reverse = false) {
  const { points, colors, faces } = batch,
    base = points.length / 3,
    w = closed ? n : n + 1;
  for (let j = 0; j <= m; j++)
    for (let i = 0; i < w; i++) {
      const u = i / n,
        v = j / m,
        p = fn(u, v);
      points.push(p[0] * 0.002, (1094 - p[1]) * 0.002, p[2] * 0.002);
      const color = typeof paint === "function" ? paint(u, v, p) : paint;
      C(color).toArray(colors, colors.length);
      if (j < m && i < n) {
        const a = base + j * w + i,
          b = base + j * w + ((i + 1) % w),
          c = a + w,
          d = b + w;
        if (reverse) faces.push(a, b, c, b, d, c);
        else faces.push(a, c, b, b, c, d);
      }
    }
}
function oval(x, y, z, w, h, d, color, angle = 0, n = 16, m = 10) {
  surface(
    n,
    m,
    (u, v) => {
      const r = sin(PI * v),
        a = w * r * sin(tau * u),
        b = -h * cos(PI * v);
      return [
        x + a * cos(angle) - b * sin(angle),
        y + b * cos(angle) + a * sin(angle),
        z + d * r * cos(tau * u),
      ];
    },
    color
  );
}
function sample(keys, t) {
  const k = min(keys.length - 2, Math.floor(t * (keys.length - 1))),
    f = t * (keys.length - 1) - k;
  return keys[k].map((a, i) => {
    const b = keys[k + 1][i],
      p = keys[max(0, k - 1)][i],
      q = keys[min(keys.length - 1, k + 2)][i];
    return a + 0.5 * f * (b - p + f * (2 * p - 5 * a + 4 * b - q + f * (3 * (a - b) + q - p)));
  });
}
// Elliptical cross sections: y, half width, depth, centre x, centre z.
function loft(rows, paint, n = 36, steps = 3, adjust = (p) => p) {
  surface(
    n,
    (rows.length - 1) * steps,
    (u, v) => {
      const [y, w, d, x = 0, z = 0] = sample(rows, v),
        a = u * tau;
      return adjust([x + w * sin(a), y, z + d * cos(a)], a, v);
    },
    paint
  );
}
// Swept elliptical sections along a Catmull-Rom centre line.
// Preferred radial axis controls the lay of each hair lock and ribbon.
function sweep(keys, paint, n = 10, steps = 4, axis = [0, 0, 1]) {
  const m = (keys.length - 1) * steps,
    rings = [];
  let last;
  for (let j = 0; j <= m; j++) {
    const t = j / m,
      c = sample(keys, t);
    const tangent = V(...sample(keys, min(1, t + 0.001)))
      .sub(V(...sample(keys, max(0, t - 0.001))))
      .normalize();
    let right = tangent.clone().cross(V(...axis));
    if (right.lengthSq() < 0.001) right = last?.clone() || V(1, 0, 0);
    if (last && right.dot(last) < 0) right.negate();
    right.normalize();
    last = right;
    const depth = right.clone().cross(tangent);
    rings.push([
      V(...c),
      right.clone().multiplyScalar(max(0.06, c[3])),
      depth.multiplyScalar(max(0.06, c[4] ?? c[3])),
    ]);
  }
  surface(
    n,
    m,
    (u, v) => {
      const [c, x, z] = rings[Math.round(m * v)];
      return c
        .clone()
        .addScaledVector(x, sin(tau * u))
        .addScaledVector(z, cos(tau * u))
        .toArray();
    },
    paint
  );
}
const line = (pts, r, c, n = 6, steps = 2) =>
  sweep(
    pts.map((p) => [...p, r]),
    c,
    n,
    steps
  );
function bow(x, y, z, r, c, rotate = 0) {
  for (const s of sides) {
    const a = rotate * s;
    sweep(
      [
        [x, y, z, 3 * r, 4 * r],
        [x + 16 * r * s, y + a * r * 14, z + 3 * r, 9 * r, 6 * r],
        [x + 32 * r * s, y + a * r * 30, z, 16 * r, 8 * r],
        [x + 38 * r * s, y + a * r * 34, z - 2 * r, 13 * r, 6 * r],
        [x + 39 * r * s, y + a * r * 35, z - 3 * r, 0.5, 0.5],
      ],
      c,
      12,
      3
    );
    line(
      [
        [x + s * 7 * r, y, z + 6 * r],
        [x + s * 20 * r, y + (a * 20 - 2) * r, z + 8 * r],
        [x + s * 31 * r, y + (a * 29 - 6) * r, z + 6 * r],
      ],
      r * 0.9,
      mix(c, dark, 0.35)
    );
  }
  oval(x, y, z + 4 * r, 8 * r, 9 * r, 7 * r, gold);
  oval(x, y, z + 10 * r, 5 * r, 6 * r, 3 * r, navy);
}
function gem(x, y, z, w, h) {
  oval(x, y, z, w + 2, h + 2, 4, gold);
  oval(x, y, z + 3, w, h, 4, (u, v) => mix(0x152969, 0x4fcfff, v));
  oval(x - 2, y - h * 0.45, z + 7, w * 0.25, h * 0.16, 1, white, 0, 8, 5);
}
part("Face");
const face = [
  [96, 1, 1],
  [106, 41, 46],
  [135, 65, 67],
  [168, 71, 76],
  [194, 68, 76],
  [215, 62, 75],
  [231, 55, 69],
  [245, 38, 57],
  [254, 20, 39],
  [260, 1, 1],
].map(([y, w, d], i) => [y, w, d, 0, [0, 0, 0, 0, 1, 5, 10, 17, 33, 56][i]]);
function faceZ(x, y) {
  let i = 0;
  while (i < face.length - 2 && face[i + 1][0] < y) i++;
  const a = face[i],
    b = face[i + 1],
    v = (y - a[0]) / (b[0] - a[0]);
  const lerp = (k) => a[k] * (1 - v) + b[k] * v;
  return lerp(4) + lerp(2) * sqrt(max(0, 1 - (x / lerp(1)) ** 2));
}
loft(
  face,
  (u, v, [x, y, z]) =>
    mix(
      0xffe7d7,
      0xf59687,
      z > 30 ? 0.42 * exp(-(((abs(x) - 40) / 16) ** 2 + ((y - 224) / 8) ** 2)) : 0
    ),
  72,
  5,
  ([x, y, z]) => [x, y, z + (z > 50 ? 5 * exp(-((x / 6) ** 2 + ((y - 220) / 7) ** 2)) : 0)]
);
loft(
  [
    [245, 17, 17],
    [267, 19, 20],
    [298, 23, 23],
  ],
  skin
);
for (const s of sides) {
  oval(s * 64, 221, 1, 10, 17, 7, skin);
  oval(s * 68, 222, 6, 5, 11, 3, 0xeaa498);
}
part("Eyes");
for (const s of sides) {
  function disk(x, y, w, h, d, color) {
    surface(
      36,
      10,
      (u, v) => {
        const a = x + w * v * sin(u * tau),
          b = y + h * v * cos(u * tau);
        return [s * a, b, faceZ(a, b) + d + 1 - v * v];
      },
      color,
      true,
      s === -1
    );
  }
  disk(30, 208, 20, 15, 2, 0xfffbff);
  disk(30, 209, 11.9, 14.5, 3, 0x161a46);
  disk(30, 209, 10.9, 13.8, 4, (u, v, p) => mix(0x101035, 0x5dbaff, (p[1] - 204) / 17));
  disk(30, 207.5, 5.1, 8.7, 5, 0x162052);
  disk(30, 217, 6, 3, 6, 0x86e1ff);
  disk(25, 202, 2.8, 3.1, 7, white);
  disk(36, 212, 1.6, 1.65, 7, white);
  disk(31, 209, 1.05, 1.8, 7, 0xc9e9ff);
  const stroke = (list, col) =>
    sweep(
      list.map(([x, y, r]) => [s * x, y, faceZ(x, y) + 8, r, 1]),
      col,
      8,
      4
    );
  stroke(
    [
      [10, 208, 0.12],
      [17, 198, 1.7],
      [30, 194, 3.1],
      [42, 196, 3],
      [51, 202, 3.2],
      [48, 211, 0.1],
    ],
    ink
  );
  stroke(
    [
      [44, 201, 2],
      [51, 201, 2],
      [57, 197, 0.1],
    ],
    ink
  );
  stroke(
    [
      [45, 198, 1.4],
      [48, 193, 0.1],
    ],
    ink
  );
  stroke(
    [
      [39, 222, 0.15],
      [45, 220, 0.95],
      [48, 217, 0.1],
    ],
    0x995859
  );
  stroke(
    [
      [13, 174, 0.2],
      [26, 170, 1.1],
      [40, 172, 0.8],
      [48, 176, 0.1],
    ],
    0x5e4056
  );
  for (let i = 0; i < 3; i++)
    stroke(
      [
        [36 + i * 4, 224, 0.1],
        [35 + i * 4, 226, 0.5],
        [34 + i * 4, 227, 0.1],
      ],
      0xe89988
    );
}
line(
  [
    [-4, 240, faceZ(4, 240) + 2],
    [0, 239.4, faceZ(0, 240) + 2],
    [4, 240, faceZ(4, 240) + 2],
  ],
  0.65,
  0x955958
);
oval(-1, 221, 85.2, 1, 0.8, 0.6, 0xecad96);

// A dark root, a narrow specular band and a brighter blue at the ends.
function lock(path, light = 0, axis) {
  sweep(
    path,
    (u, v, [x, y]) => {
      const t = abs(cos(tau * u)),
        base = mix(0x28356e, 0x516bbe, 0.26 + light + 0.22 * t + 0.12 * sin(v * 6));
      const body = mix(
        base,
        0x669ef1,
        (y - 355) / 165 + (path.at(-1)[1] === 292 && y > 240 ? max(0, (y - 250) / 44) : 0)
      );
      const shine = exp(-(((y - 143 + cos(x * 0.1) * 4) / 6) ** 2)) * 0.28 * max(0, cos(x * 0.38));
      return mix(mix(0x152052, body, 0.25 + 0.75 * sqrt(t)), 0xadc6ff, shine);
    },
    16,
    5,
    axis
  );
}
part("Hair");
loft(
  [
    [86, 1, 1, 0, -9],
    [93, 36, 38, 0, -9],
    [113, 62, 66, 0, -8],
    [142, 78, 84, 0, -9],
    [167, 84, 90, 0, -10],
    [179, 83, 91, 0, -12],
  ],
  0x33447f,
  64,
  5,
  ([x, y, z], a, v) => [x, y + v ** 4 * (30 - 43 * cos(a)), z]
);
lock([
  [9, 94, 9, 1, 1],
  [13, 64, 9, 4, 3],
  [4, 43, 10, 5, 3],
  [-17, 38, 13, 4, 3],
  [-42, 52, 15, 3, 2],
  [-52, 68, 15, 2, 2],
  [-51, 79, 16, 0.1, 0.1],
]);
for (const s of sides) {
  const strand = (points, t) =>
    lock(
      points.map(([x, ...p]) => [s * x, ...p]),
      t
    );
  strand([
    [8, 93, 19, 1, 1],
    [43, 111, 39, 14, 12],
    [66, 146, 45, 19, 18],
    [71, 201, 39, 16, 17],
    [62, 232, 42, 13, 12],
    [47, 246, 47, 0.1, 0.1],
  ]);
  strand(
    [
      [5, 96, 26, 2, 2],
      [31, 111, 57, 15, 10],
      [50, 148, 69, 18, 10],
      [58, 192, 63, 14, 10],
      [52, 221, 63, 8, 6],
      [39, 234, 66, 0.1, 0.1],
    ],
    0.08
  );
  strand(
    [
      [55, 164, 20, 2, 1],
      [68, 214, 22, 11, 10],
      [62, 244, 32, 14, 11],
      [47, 267, 49, 11, 9],
      [48, 287, 56, 7, 6],
      [64, 292, 61, 0.1, 0.1],
    ],
    0.16
  );
  strand(
    [
      [4, 99, 42, 0.2, 0.2],
      [22, 118, 63, 11, 8],
      [36, 149, 77, 12, 10],
      [43, 178, 78, 7, 6],
      [56, 200, 70, 0.1, 0.1],
    ],
    0.12
  );
}
lock(
  [
    [3, 99, 42, 1, 1],
    [-14, 121, 69, 15, 10],
    [-19, 156, 82, 14, 9],
    [-15, 192, 85, 8, 5],
    [-4, 210, 83, 0.1, 0.1],
  ],
  0.08
);
lock(
  [
    [4, 98, 43, 0.1, 0.1],
    [8, 118, 69, 15, 9],
    [12, 149, 85, 17, 10],
    [10, 180, 88, 11, 6],
    [-3, 209, 86, 0.1, 0.1],
  ],
  0.06
);
lock(
  [
    [-2, 101, 44, 1, 1],
    [-6, 127, 78, 15, 9],
    [-6, 157, 88, 17, 9],
    [0, 190, 91, 11, 6],
    [13, 210, 87, 0.1, 0.1],
  ],
  0.2
);
part("Waves");
loft(
  [
    [100, 1, 1, 0, -30],
    [144, 73, 57, 0, -46],
    [205, 85, 65, 0, -46],
    [271, 95, 42, 0, -79],
    [352, 119, 47, 0, -96],
    [422, 142, 41, 0, -110],
    [474, 112, 28, 0, -113],
    [496, 1, 1, 0, -115],
  ],
  (u, v, p) => mix(0x283873, 0x5785d8, (p[1] - 300) / 230)
);
for (const s of sides) {
  const strand = (points, t) =>
    lock(
      points.map(([x, ...p]) => [s * x, ...p]),
      t
    );
  for (let i = 0; i < 5; i++) {
    const k = i / 4,
      x = 22 + 111 * k,
      z = -148 + 58 * k * k,
      h = 480 + 16 * sin(11 * k);
    strand(
      [
        [9 + k * 37, 113, -42, 2, 1],
        [14 + 59 * k, 177, -90 + 48 * k * k, 26, 18],
        [10 + 70 * k, 245, -115 + 63 * k * k, 23, 20],
        [x * 0.7, 325, z + 11, 30, 21],
        [x + 15, 400, z - 11, 31, 22],
        [x - 5, h - 26, z - 6, 24, 16],
        [x + 7, h + 17, z + 6, 13, 11],
        [x + 26, h + 23, z + 7, 5, 4],
        [x + 32, h + 12, z + 4, 0.2, 0.1],
      ],
      (i % 2) * 0.14
    );
  }
  strand(
    [
      [61, 145, 0, 1, 1],
      [70, 219, -5, 15, 13],
      [86, 275, -13, 20, 13],
      [128, 352, -21, 25, 18],
      [153, 407, -41, 20, 15],
      [142, 448, -50, 16, 11],
      [153, 487, -43, 9, 6],
      [175, 486, -42, 0.1, 0.1],
    ],
    0.17
  );
  strand(
    [
      [71, 181, -8, 1, 1],
      [86, 249, -5, 9, 7],
      [103, 302, -4, 12, 9],
      [131, 352, 3, 10, 8],
      [178, 395, -13, 8, 7],
      [180, 425, -24, 7, 6],
      [158, 450, -33, 11, 8],
      [167, 465, -30, 8, 7],
      [187, 463, -28, 5, 4],
      [195, 448, -26, 0.1, 0.1],
    ],
    0.23
  );
  strand([
    [78, 205, -24, 1, 1],
    [99, 257, -17, 3, 2],
    [126, 291, -27, 6, 5],
    [122, 325, -42, 6, 4],
    [160, 345, -56, 5, 4],
    [150, 382, -60, 3, 2],
    [141, 415, -60, 0.1, 0.1],
  ]);
  strand(
    [
      [64, 219, -16, 1, 1],
      [84, 280, -31, 8, 6],
      [146, 330, -36, 5, 4],
      [161, 360, -40, 4, 3],
      [132, 408, -39, 0.1, 0.1],
    ],
    0.1
  );
}
// Overlapping, asymmetric waves from crown to hem.
for (const s of sides) {
  for (let i = 0; i < 3; i++) {
    const k = i / 3,
      x = 16 + 126 * k,
      z = -174 + 50 * k * k,
      h = 475 + 20 * sin(i * 2 + s);
    lock(
      [
        [s * (6 + 41 * k), 128, -54, 1, 1],
        [s * (12 + 59 * k), 191, -105 + 40 * k * k, 20, 12],
        [s * (15 + 66 * k), 248, -124 + 34 * k * k, 23, 13],
        [s * (x * 0.78), 310, z + 23, 22, 12],
        [s * (x + 14), 367, z + 2, 23, 14],
        [s * (x + 18), 415, z - 3, 19, 11],
        [s * (x - 3), h - 20, z + 1, 17, 10],
        [s * x, h + 19, z + 7, 12, 8],
        [s * (x + 16), h + 30, z + 9, 4, 3],
        [s * (x + 27), h + 26, z + 6, 0.1, 0.1],
      ],
      i * 0.055
    );
  }
}
lock([
  [0, 95, -30, 1, 1],
  [0, 120, -76, 43, 14],
  [0, 166, -105, 54, 22],
  [0, 222, -121, 44, 21],
  [1, 269, -141, 25, 16],
  [6, 320, -161, 0.1, 0.1],
]);
for (const s of sides)
  lock([
    [s * 21, 102, -37, 1, 1],
    [s * 45, 136, -81, 24, 13],
    [s * 58, 182, -87, 23, 16],
    [s * 65, 244, -86, 19, 16],
    [s * 81, 295, -109, 14, 9],
    [s * 104, 339, -134, 0.1, 0.1],
  ]);
part("Headpiece");
const crest = (a) => [87 * sin(a), 178 - 99 * cos(a), 4 + 13 * cos(a)];
line(
  Array.from({ length: 23 }, (_, i) => crest(PI * (i / 22 - 0.5))),
  6,
  navy,
  12
);
for (let i = -9; i <= 9; i++) {
  const a = i * 0.166,
    [x, y, z] = crest(a);
  oval(x, y, z, 10, 12, 12, lace, a);
  oval(x, y, z + 7, 9, 10, 9, white, a);
  oval(x, y, z + 15, 3, 5, 1.5, 0xe6cdda, a, 8, 6);
}
for (const s of sides) {
  for (const layer of [1, 0])
    for (let i = 0; i < 4; i++) {
      const x = 104 + 10 * i,
        y = 225 - 5 * i - layer * 10;
      sweep(
        [
          [s * 80, 177, 18, 1, 1],
          [s * (86 + i * 3), 199, 19 + layer * 6, 8, 5],
          [s * (x - 11), y - 2, 19 + layer * 6, 7, 4],
          [s * x, y, 18 + layer * 6, 0.2, 0.1],
        ],
        layer ? navy : white
      );
    }
  bow(s * 89, 178, 63, 0.47, 0x368de2, -s * 0.12);
  gem(s * 89, 178, 69, 2.5, 3);
}

for (const s of sides) {
  sweep(
    [
      [s * 79, 181, 9, 4],
      [s * 85, 177, 28, 7],
      [s * 89, 178, 61, 5],
    ],
    0x295197,
    12,
    4,
    [0, 1, 0]
  );
}
part("Bodice");
loft(
  [
    [267, 18, 18, 0, 0],
    [284, 72, 45, 0, 0],
    [301, 87, 52, 0, 0],
    [341, 75, 63, 0, 9],
    [378, 60, 51, 0, 7],
    [422, 52, 44, 0, 6],
  ],
  navy
);
loft(
  [
    [264, 21, 23],
    [276, 26, 27],
    [287, 34, 32],
  ],
  lace
);
loft(
  [
    [401, 54, 49, 0, 5],
    [405, 57, 50, 0, 6],
    [424, 58, 51, 0, 6],
    [430, 56, 50, 0, 6],
  ],
  white
);
for (const s of sides) {
  sweep(
    [
      [s * 19, 279, 26, 2, 2],
      [s * 32, 303, 50, 13, 6],
      [s * 30, 343, 67, 12, 5],
      [s * 26, 350, 67, 10, 3],
    ],
    white
  );
  sweep(
    [
      [s * 59, 288, -38, 7, 4],
      [s * 62, 278, -5, 9, 5],
      [s * 57, 290, 37, 9, 6],
      [s * 50, 341, 58, 9, 6],
      [s * 46, 374, 49, 8, 5],
      [s * 40, 404, 40, 6, 3],
    ],
    white
  );
  for (let i = 0; i < 9; i++)
    oval(
      s * (68 - i * 1.2),
      288 + i * 8,
      36 + 20 * sin(i * 0.25),
      7,
      7,
      5,
      i % 2 ? lace : white,
      s * 0.6,
      10,
      6
    );
  for (let i = 0; i < 3; i++) oval(s * 11, 360 + i * 16, 68 - i * 5, 2.6, 2.6, 2.6, gold);
  line(
    [
      [s * 22, 346, 73],
      [s * 21, 370, 63],
      [s * 19, 401, 56],
    ],
    1,
    lace
  );
  sweep(
    [
      [0, 290, 57, 3, 1],
      [s * 13, 310, 65, 10, 4],
      [s * 26, 330, 74, 11, 3],
    ],
    blue
  );
}
sweep(
  [
    [0, 280, 35, 4, 2],
    [0, 300, 54, 21, 6],
    [0, 336, 72, 23, 5],
    [0, 350, 72, 21, 3],
  ],
  white
);
for (const y of [316, 340]) oval(0, y, y === 316 ? 71 : 78, 2.4, 2.4, 2.4, gold);
oval(0, 291, 48, 21, 14, 12, navy);
bow(0, 291, 56, 1, navy);
gem(0, 290, 69, 8, 11);
for (const s of sides) {
  part("Sleeves");
  const tube = (keys, c, n = 24) =>
    sweep(
      keys.map(([x, y, z, r]) => [s * x, y, z, r]),
      c,
      n,
      3
    );
  tube(
    [
      [64, 286, 0, 7],
      [82, 307, 1, 27],
      [94, 350, 4, 33],
      [92, 371, 5, 24],
      [84, 388, 6, 18],
      [99, 430, 7, 25],
      [116, 470, 7, 30],
      [144, 500, 7, 32],
      [145, 516, 7, 19],
    ],
    navy
  );
  tube(
    [
      [83, 376, 5, 19],
      [85, 382, 5, 22],
      [89, 391, 6, 20],
    ],
    dark
  );
  tube(
    [
      [141, 505, 7, 18],
      [145, 515, 7, 25],
      [154, 534, 7, 26],
      [158, 544, 7, 24],
    ],
    blue
  );
  for (const [x, y] of [
    [147, 517],
    [155, 533],
  ])
    tube(
      [
        [x, y, 7, 27],
        [x + 0.8, y + 2, 7, 27],
      ],
      gold
    );
  for (let i = 0; i < 16; i++) {
    const a = (tau * i) / 16;
    oval(
      s * (158 + 23 * sin(a)),
      542 - 10 * sin(a),
      7 + 25 * cos(a),
      6.5,
      8,
      6,
      white,
      s * 0.4,
      10,
      6
    );
    if (i % 2 === 0)
      oval(
        s * (151 + 24 * sin(a)),
        525 - 11 * sin(a),
        7 + 26 * cos(a),
        1.55,
        1.55,
        1.55,
        gold,
        0,
        8,
        4
      );
  }
  part("Hands");
  sweep(
    [
      [s * 153, 534, 6, 8, 7],
      [s * 162, 551, 7, 10, 7],
      [s * 171, 563, 8, 12, 6],
      [s * 176, 571, 8, 10, 5],
      [s * 178, 574, 8, 2, 2],
    ],
    skin,
    16
  );
  for (let i = 0; i < 4; i++) {
    const x = 167 + i * 5.7,
      y = 573 - i * 2.5,
      h = [17, 25, 25, 22][i],
      dx = 6 + 5 * i;
    tube(
      [
        [x, y - 4, 8, 3],
        [x + dx * 0.45, y + h * 0.45, 9, 2.5],
        [x + dx, y + h, 10, 1.8],
        [x + dx + 0.7, y + h + 1, 10, 0.4],
      ],
      skin,
      10
    );
  }
  tube(
    [
      [164, 554, 10, 4],
      [162, 565, 14, 3.7],
      [155, 577, 17, 2.6],
      [153, 579, 17, 0.2],
    ],
    skin,
    10
  );
}
part("Skirt");
// Shared skirt parameterization keeps piping and embroidery on each pleat.
function skirt(a, t, lift = 0) {
  const pleat = t * t * (3 * cos(20 * a) + 1.3 * cos(40 * a));
  return [
    (55 + t * 120 + pleat + lift) * sin(a),
    424 + t * (267 - 40 * sin(a) ** 2) + pleat * 0.44,
    6 + 14 * t + (50 + 87 * t + pleat + lift) * cos(a),
  ];
}
surface(
  200,
  24,
  (u, v) => skirt(u * tau, v),
  (u, v) => mix(dark, blue, 0.35 + 0.14 * cos(40 * PI * u) + 0.1 * v)
);
surface(
  200,
  10,
  (u, v) => {
    const a = tau * u,
      [x, y, z] = skirt(a, 1 + v * 0.145, -0.15 + v * 1.5 * cos(36 * a));
    return [x, y + v * (2 + 3 * cos(36 * a)), z];
  },
  (u, v) => (v > 0.78 && v < 0.9 ? 0xdca773 : mix(lace, white, 0.6 + 0.4 * cos(36 * tau * u)))
);
surface(
  200,
  2,
  (u, v) => {
    const [x, y, z] = skirt(u * tau, 1.142, -1);
    return [x * (1 - v), y - v * 53 + 3 * cos(36 * u * tau), z * (1 - v)];
  },
  dark
);
for (let i = 0; i < 72; i++) {
  const a = (i * tau) / 72,
    [x, y, z] = skirt(a, 1.107, 1.7);
  oval(x, y, z, 1.4, 1.6, 1.4, i % 2 ? gold : 0x5970a7, 0, 6, 4);
}
for (const t of [0.908, 0.929, 0.997])
  surface(240, 1, (u, v) => skirt(u * tau, t + v * 0.005, 1.1), t > 0.95 ? dark : gold);
part("Embroidery");
for (let i = 0; i < 24; i++) {
  const a = (tau * i) / 24;
  const at = (d, t) => skirt(a + d, t, 2);
  line(
    [
      [-0.131, 0.867],
      [-0.055, 0.89],
      [0, 0.87],
      [0.047, 0.833],
      [0.088, 0.834],
      [0.084, 0.855],
      [0.066, 0.848],
    ].map((p) => at(...p)),
    0.95,
    gold,
    5,
    3
  );
  const [x, y, z] = at(0, 0.856);
  oval(x, y, z, 3, 6, 3, gold, 0.25, 8, 6);
  for (const d of [-0.04, 0.04]) oval(...at(d, 0.86), 2.2, 3.5, 2.2, gold, d * 17, 8, 5);
  oval(...at(-0.105, 0.845), 1.6, 1.6, 1.6, gold, 0, 8, 4);
}
for (const s of sides) {
  const [x, y, z] = skirt(0.68 * s, 0.78, 6);
  for (const d of sides) {
    const pts = [0, 0.4, 0.8, 1].map((t) => [
      ...skirt(0.68 * s + d * t * 0.095, 0.78 + 0.218 * t, 5),
      5 + t * 3,
      3,
    ]);
    sweep(pts, blue);
    line(
      pts.map(([x, y, z]) => [x, y, z + 3]),
      0.7,
      gold
    );
  }
  bow(x, y, z, 0.54, gold, -s * 0.23);
  bow(x, y, z + 5, 0.36, navy, -s * 0.23);
}
part("Apron");
function apron(a, v) {
  const r = sin((PI * v) / 2),
    x = a * (51 + 29 * sin(v * PI * 0.75)),
    y = 425 + v * (168 - 57 * (1 - sqrt(max(0, 1 - a * a))));
  const t = (y - 424) / 265;
  return [
    x,
    y,
    7 + 14 * t + (52 + t * 87) * sqrt(max(0.06, 1 - (x / (57 + t * 120)) ** 2)) + 9 * r + 4,
  ];
}
surface(60, 28, (u, v) => apron(u * 2 - 1, v), white, false);
const rim = [];
for (const s of sides) {
  for (let i = 0; i < 12; i++) rim.push(apron(s, i / 12));
}
for (let i = 0; i <= 26; i++) rim.push(apron(sin(PI * (i / 26 - 0.5)), 1));
for (const [x, y, z] of rim) oval(x, y, z, 10, 9, 5, lace, Math.atan2(-x, y - 499), 12, 7);
line(
  rim
    .slice(0, 12)
    .concat(rim.slice(24), rim.slice(12, 24).reverse())
    .map(([x, y, z]) => [x, y, z + 5]),
  2.4,
  white
);
line(
  Array.from({ length: 33 }, (_, i) => {
    const [x, y, z] = apron(0.97 * sin(PI * (i / 32 - 0.5)), 0.97);
    return [x, y, z + 2];
  }),
  0.9,
  gold
);
const emblemStart = batch.points.length;
const whale = 0x3767bb;
oval(-8, 531, 116, 28, 22, 6, whale, 0.29, 32, 16);
oval(-13, 540, 121, 22, 11, 3, 0x9ecfff, 0.45);
for (let i = 0; i < 4; i++)
  line(
    [
      [-31 + 7 * i, 532 + i * 1.3, 123],
      [-25 + 7 * i, 542 + i * 1.3, 124],
      [-18 + 7 * i, 549 + i * 0.5, 123],
    ],
    0.65,
    0x5384d0
  );
for (const d of [-1, 1]) oval(25 + 4 * d, 523, 117, 5, 11, 3, whale, 0.35 + d * 0.65);
oval(-11, 528, 122, 1.8, 2, 1, navy);
for (let i = -1; i <= 1; i++) oval(-10 + 7 * i, 497 + abs(i) * 4, 101, 2.6, 4, 2, whale, i * 0.8);
// Project the relief onto the local apron curvature.
for (let i = emblemStart; i < batch.points.length; i += 3) {
  const x = batch.points[i] / 0.002,
    y = 1094 - batch.points[i + 1] / 0.002;
  const t = (y - 424) / 265;
  const z =
    11 +
    14 * t +
    (52 + t * 87) * sqrt(1 - (x / (57 + t * 120)) ** 2) +
    9 * sin((PI * (y - 425)) / 336);
  const relief = batch.points[i + 2] / 0.002 - (y < 507 ? 101 : 116);
  batch.points[i + 2] = (z + 2.4 + relief * 0.45) * 0.002;
}
for (const s of sides) {
  oval(s * 43, 462, -66, 40, 34, 16, white, s * -0.3);
  sweep(
    [
      [s * 14, 454, -64, 9, 4],
      [s * 39, 514, -94, 23, 6],
      [s * 69, 617, -117, 18, 4],
    ],
    white
  );
}

part("Tail");
const tail = [
  [0, 487, -61, 24, 20],
  [0, 544, -104, 34, 31],
  [6, 613, -123, 39, 36],
  [26, 685, -146, 30, 26],
  [62, 741, -179, 17, 15],
  [106, 770, -217, 7, 7],
];
sweep(tail, (u, v) => mix(0x1d2753, 0x426ccc, 0.22 * abs(cos(u * tau)) + v ** 5 * 0.5), 36, 6);
line(
  tail.map(([x, y, z, w, d]) => [x, y, z - d]),
  1.4,
  0x4563a8
);
for (const s of sides) {
  const lobe = [
    [95, 762, -210, 0.5, 0.5],
    [115, 771 - s * 6, -221, 10, 5],
    [139 - s * 8, 776 - s * 24, -230, 20, 8],
    [162 - s * 14, 780 - s * 40, -239, 14, 5],
    [184 - s * 19, 785 - s * 55, -249, 0.2, 0.2],
  ];
  sweep(lobe, (u, v) => mix(0x1c2b65, 0x508ddc, sin(PI * v) * abs(cos(tau * u))), 24, 6);
  for (const d of sides)
    line(
      lobe.map(([x, y, z, w, h]) => [x, y, z + d * h]),
      1,
      0x263d86
    );
}
part("Legs");
for (const s of sides) {
  const leg = (keys, c) =>
    loft(
      keys.map(([y, x, w, d, z]) => [y, w, d, x * s, z]),
      c,
      28,
      4
    );
  leg(
    [
      [640, 42, 34, 35, 2],
      [725, 43, 28, 29, 5],
      [773, 43, 24, 25, 8],
      [838, 51, 24, 25, 0],
      [931, 51, 17, 17, 2],
      [969, 50, 16, 17, 3],
    ],
    (u, v) => mix(0xf4b9ac, 0xffecde, (v - 0.21) * 6)
  );
  leg(
    [
      [944, 51, 18, 18, 2],
      [979, 50, 16, 18, 3],
      [1012, 48, 17, 21, 5],
      [1045, 46, 20, 39, 21],
      [1067, 45, 21, 48, 33],
    ],
    white
  );
  leg(
    [
      [942, 51, 22, 22, 2],
      [957, 51, 18, 18, 2],
      [976, 50, 23, 22, 2],
    ],
    lace
  );
  leg(
    [
      [956, 51, 20, 20, 2],
      [963, 51, 20, 20, 2],
    ],
    blue
  );
  for (let i = 0; i < 14; i++)
    for (const y of [944, 973])
      oval(
        51 * s + 18 * sin((i * tau) / 14),
        y,
        2 + 18 * cos((i * tau) / 14),
        5,
        6,
        5,
        white,
        0,
        8,
        5
      );
  bow(63 * s, 961, 24, 0.26, 0x466ccd);
  leg(
    [
      [1018, 48, 20, 27, 8],
      [1025, 48, 21, 33, 11],
      [1031, 48, 22, 36, 14],
    ],
    navy
  );
  oval(s * 65, 1028, 31, 6, 9, 4, gold);
  oval(s * 65, 1028, 34, 4, 6, 3, dark);
  leg(
    [
      [1023, 47, 17, 14, -8],
      [1040, 47, 20, 18, -6],
      [1054, 46, 23, 35, 6],
      [1066, 45, 26, 60, 30],
      [1081, 45, 26, 60, 30],
      [1084, 45, 1, 1, 30],
    ],
    navy
  );
  oval(s * 45, 1068, 62, 26, 17, 32, navy);
  oval(s * 45, 1085, 61, 27, 8, 35, dark);
  leg(
    [
      [1068, 46, 20, 17, -8],
      [1092, 46, 17, 15, -8],
      [1093, 46, 1, 1, -8],
    ],
    dark
  );
  oval(s * 45, 1066, 94, 7, 4, 1, gold);
  for (const d of sides) oval(s * 45 + d * 8, 1065, 92, 3, 2, 1, gold, d * -0.5);
}
// Orthographic depth maps over a Fibonacci sphere estimate local occlusion.
// Bake it once so exported vertex colours also carry soft contact shadows.
function shade() {
  const size = 1024,
    depth = new Float32Array(size * size),
    data = [];
  for (const { points, faces, colors } of batches.values()) {
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(points, 3));
    geo.setIndex(faces);
    geo.computeVertexNormals();
    data.push({
      points,
      faces,
      colors,
      normals: geo.attributes.normal.array,
      screen: new Float32Array(points.length),
      occlusion: new Float32Array(points.length / 3),
    });
  }
  const samples = 64;
  for (let k = 0; k < samples; k++) {
    const y = (2 * (k + 0.5)) / samples - 1,
      r = sqrt(1 - y * y),
      a = k * 2.39996323;
    const zAxis = V(r * sin(a), y, r * cos(a)),
      xAxis = V(cos(a), 0, -sin(a)),
      yAxis = zAxis.clone().cross(xAxis);
    const dot = (p, i, v) => p[i] * v.x + (p[i + 1] - 1.06) * v.y + p[i + 2] * v.z;
    depth.fill(-Infinity);
    for (const { points: p, faces: f, screen: q } of data) {
      for (let i = 0; i < p.length; i += 3) {
        q[i] = size * 0.5 + dot(p, i, xAxis) * 440;
        q[i + 1] = size * 0.5 + dot(p, i, yAxis) * 440;
        q[i + 2] = dot(p, i, zAxis);
      }
      for (let i = 0; i < f.length; i += 3) {
        const a = f[i] * 3,
          b = f[i + 1] * 3,
          c = f[i + 2] * 3;
        const x = q[a],
          y = q[a + 1],
          z = q[a + 2],
          bx = q[b] - x,
          by = q[b + 1] - y,
          cx = q[c] - x,
          cy = q[c + 1] - y,
          det = bx * cy - by * cx;
        if (abs(det) < 0.0001) continue;
        const top = Math.ceil(min(y, q[b + 1], q[c + 1])),
          bottom = max(y, q[b + 1], q[c + 1]),
          left = Math.ceil(min(x, q[b], q[c])),
          right = max(x, q[b], q[c]);
        for (let j = top; j <= bottom; j++)
          for (let h = left; h <= right; h++) {
            const u = ((h - x) * cy - (j - y) * cx) / det,
              v = ((j - y) * bx - (h - x) * by) / det;
            if (u < 0 || v < 0 || u + v > 1) continue;
            const index = j * size + h;
            depth[index] = max(depth[index], z + u * (q[b + 2] - z) + v * (q[c + 2] - z));
          }
      }
    }
    for (const { screen: q, normals: n, occlusion: o } of data)
      for (let i = 0; i < q.length; i += 3) {
        const d = depth[Math.round(q[i + 1]) * size + Math.round(q[i])] - q[i + 2];
        if (d < 0.003 || d > 0.21) continue;
        const weight = max(0, n[i] * zAxis.x + n[i + 1] * zAxis.y + n[i + 2] * zAxis.z);
        o[i / 3] += (weight * (1 - d / 0.21) * 4) / samples;
      }
  }
  for (const { colors, occlusion } of data)
    for (let i = 0; i < colors.length; i++)
      colors[i] *= 1 - min(0.58, occlusion[Math.floor(i / 3)] * (i % 3 === 2 ? 0.54 : 0.76));
}
shade();
for (const [name, { points, colors, faces }] of batches) {
  if (![...points, ...colors].every(Number.isFinite)) throw Error(name);
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(points, 3));
  geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geo.setIndex(faces);
  geo.computeVertexNormals();
  const mesh = new T.Mesh(
    geo,
    new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide, roughness: 0.86 })
  );
  mesh.name = name;
  scene.add(mesh);
}
// GLTFExporter needs the browser Blob reader even for a texture-free GLB.
globalThis.FileReader = class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend();
  }
};
const glb = await new GLTFExporter().parseAsync(scene, { binary: true });
const out = join(root, "astra");
await mkdir(out, { recursive: true });
await writeFile(join(out, "astra.glb"), new Uint8Array(glb));
console.log(out, glb.byteLength, "bytes");
