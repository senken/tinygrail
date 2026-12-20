import { straightUV } from "./lock-pattern.js";
import { rollCards } from "./ribbon-hair.js";
import * as T from "three";
import { fitFringe } from "./fringe-fit.js";
// The transparent sheet has three unevenly spaced rows. Trace occupied
// spans so every ribbon samples its own ink, including the tapered ends.
function lockProfiles(image) {
  const c = document.createElement("canvas");
  c.width = image.width;
  c.height = image.height;
  const ctx = c.getContext("2d");
  ctx.drawImage(image, 0, 0);
  const { data } = ctx.getImageData(0, 0, c.width, c.height);
  const opaque = (x, y) => data[4 * (Math.floor(x) + Math.floor(y) * c.width) + 3] > 220;
  const profiles = Array.from({ length: 9 }, (_, k) => {
    const r = Math.floor(k / 3),
      left = (k % 3) * 418,
      rows = [];
    for (let y = [0, 410, 817][r]; y < [410, 817, 1254][r]; y++) {
      let lo = Infinity,
        hi = -Infinity,
        start = left;
      for (let x = left; x < left + 418; x++) {
        if (data[(y * c.width + x) * 4 + 3] < 190) {
          start = x + 1;
          continue;
        }
        if (x - start > hi - lo) {
          lo = start;
          hi = x;
        }
      }
      if (hi - lo >= 4) rows.push([lo, hi, y]);
    }
    // Smooth the inner sampling window across strand forks while staying
    // inside the opaque run. Avoid jumps when a fine wisp splits away.
    const width = Math.max(...rows.map(([a, b]) => b - a));
    for (let pass = 0; pass < 10; pass++) {
      const copy = rows.map((a) => a.slice());
      rows.forEach((span, j) => {
        const near = copy.slice(Math.max(0, j - 8), j + 9);
        const avg = (k) => near.reduce((s, r) => s + r[k], 0) / near.length;
        const mid = (span[0] + span[1]) / 2;
        span[0] = Math.min(mid, Math.max(span[0], avg(0)));
        span[1] = Math.max(mid, Math.min(span[1], avg(1)));
      });
    }
    return (t) => {
      const j = Math.round(t * (rows.length - 1)),
        [a, b, y] = rows[j];
      const nearby = rows.slice(Math.max(0, j - 4), j + 5);
      const mean = nearby.reduce((n, [l, r]) => n + r - l, 0) / nearby.length;
      return {
        u: (s) => (a + 0.5 + s * (b - a)) / c.width,
        v: (y + 0.5) / c.height,
        width: mean / width,
      };
    };
  });
  return { opaque, profiles };
}

// Query actual front-facing depth in the fitted mesh, including brow and nose.
function frontDepth(mesh) {
  const geo = mesh.geometry,
    p = geo.attributes.position,
    idx = geo.index.array;
  const bins = new Map();
  for (let i = 0; i < idx.length; i += 3) {
    const ids = [idx[i], idx[i + 1], idx[i + 2]];
    const ys = ids.map((k) => p.getY(k));
    for (let y = Math.floor(Math.min(...ys) / 8); y <= Math.floor(Math.max(...ys) / 8); y++) {
      if (!bins.has(y)) bins.set(y, []);
      bins.get(y).push(ids);
    }
  }
  return (x, y) => {
    let depth = -Infinity;
    for (const [a, b, c] of bins.get(Math.floor(y / 8)) || []) {
      const u = p.getX(a),
        v = p.getY(a),
        dx = x - u,
        dy = y - v;
      const bx = p.getX(b) - u,
        by = p.getY(b) - v,
        cx = p.getX(c) - u,
        cy = p.getY(c) - v;
      const det = bx * cy - by * cx;
      if (Math.abs(det) < 1e-6) continue;
      const s = (dx * cy - dy * cx) / det,
        t = (dy * bx - dx * by) / det;
      if (s >= -1e-6 && t >= -1e-6 && s + t <= 1.000001)
        depth = Math.max(depth, (1 - s - t) * p.getZ(a) + s * p.getZ(b) + t * p.getZ(c));
    }
    return depth;
  };
}

export function splitHair(image, groups) {
  const { profiles, opaque } = lockProfiles(image);
  const map = new T.Texture(image);
  map.flipY = false;
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  map.needsUpdate = true;
  const material = new T.MeshBasicMaterial({
    side: T.DoubleSide,
    map,
    vertexColors: true,
    alphaTest: 0.38,
  });
  const pieces = [];
  const n = 52,
    m = 12;
  // x, height below crown, guide depth, half width, cross-section tilt.
  function make(id, sign, keys, layer, side = false) {
    const path = new T.CatmullRomCurve3(
      keys.map(([x, y, z]) => new T.Vector3(x, y, z)),
      false,
      "catmullrom",
      0.42
    );
    const section = new T.CatmullRomCurve3(
      keys.map((k, j) => new T.Vector3(k[3], k[4], j)),
      false,
      "catmullrom",
      0.42
    );
    const vertices = [],
      uv = [],
      colors = [],
      index = [],
      params = [];
    for (let j = 0; j <= n; j++) {
      const t = j / n,
        profile = profiles[id](t),
        center = path.getPoint(t),
        { x: w, y: tilt } = section.getPoint(t);
      for (let i = 0; i <= m; i++) {
        const s = i / m,
          d = 2 * s - 1,
          arch = 1 - d * d;
        const width = w * (0.91 + 0.09 * profile.width);
        const x = sign * (center.x + d * width);
        const z = center.z + d * tilt;
        vertices.push(x, 226 - center.y, z);
        const reverse = id === 0 || id === 3;
        uv.push(profile.u(reverse ? 1 - s : s), profile.v);
        const light = (0.84 + 0.16 * arch) * (side ? 1.04 : 1);
        colors.push(light, light, light);
        params.push({ t, arch });
        const k = j * (m + 1) + i;
        if (i && j) index.push(k - m - 2, k - 1, k, k - m - 2, k, k - m - 1);
      }
    }
    const geo = new T.BufferGeometry();
    geo.setIndex(index);
    geo.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
    geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
    const mesh = new T.Mesh(geo, material);
    mesh.userData.paint = material;
    groups[side ? "sides" : "bangs"].add(mesh);
    const originalUV = geo.attributes.uv;
    const unbentUV = new T.Float32BufferAttribute(straightUV(id, n + 1, m + 1, opaque), 2);
    pieces.push({ id, sign, mesh, vertices, layer, params, originalUV, unbentUV });
  }
  // Three offset roots and crossing tips. The outer leaves tuck under the central one.
  make(
    0,
    1,
    [
      [-8, -10, 73, 3, 0],
      [-34, 52, 158, 24, 6],
      [-43, 126, 188, 21, 7],
      [-36, 193, 193, 17, 4],
      [-23, 232, 181, 10, 2],
      [-5, 254, 166, 0.4, 0],
    ],
    1
  );
  make(
    2,
    1,
    [
      [9, -9, 72, 3, 0],
      [33, 51, 154, 21, -8],
      [38, 129, 191, 22, -8],
      [30, 195, 187, 19, -7],
      [12, 238, 177, 14, -2],
      [-16, 267, 166, 0.4, 0],
    ],
    2
  );
  make(
    1,
    1,
    [
      [-2, -14, 72, 4, 0],
      [-9, 54, 157, 38, 1],
      [-12, 118, 188, 43, 3],
      [-11, 186, 192, 39, 2],
      [-1, 232, 185, 24, 0],
      [14, 257, 174, 11, -1],
      [32, 270, 161, 0.4, 0],
    ],
    6
  );
  for (const s of [-1, 1]) {
    make(
      s < 0 ? 3 : 4,
      s,
      [
        [10, -11, 71, 6, -4],
        [50, 36, 146, 35, -12],
        [78, 102, 169, 50, -25],
        [89, 162, 171, 46, -24],
        [109, 211, 153, 28, -20],
        [124, 236, 111, 0.5, 0],
      ],
      2
    );
    make(
      5,
      s,
      [
        [25, -6, 52, 7, -6],
        [92, 49, 126, 43, -26],
        [123, 125, 142, 45, -36],
        [152, 210, 93, 42, -29],
        [148, 260, 85, 36, -23],
        [137, 287, 96, 32, -26],
        [119, 304, 109, 21, -18],
        [80, 324, 127, 0.3, 0],
      ],
      1
    );
    make(
      6,
      s,
      [
        [53, 4, 33, 4, -6],
        [121, 64, 80, 37, -44],
        [164, 154, 64, 38, -64],
        [170, 232, 42, 34, -61],
        [151, 302, 70, 39, -42],
        [117, 338, 85, 22, -22],
        [76, 352, 115, 0.3, 0],
      ],
      0
    );
    make(
      7,
      s,
      [
        [142, 175, 47, 3, -1],
        [165, 260, 32, 26, -25],
        [154, 343, 47, 35, -22],
        [112, 411, 105, 30, -20],
        [136, 473, 152, 22, -17],
        [147, 505, 167, 12, -9],
        [92, 522, 166, 0.3, 0],
      ],
      0,
      true
    );
    make(
      8,
      s,
      [
        [151, 202, 18, 2, 0],
        [177, 326, 8, 26, -16],
        [139, 405, 45, 21, -22],
        [137, 461, 95, 19, -10],
        [172, 472, 99, 11, 0],
        [178, 447, 87, 0.5, 0],
      ],
      0,
      true
    );
  }
  let last, report;
  return (
    active,
    head,
    bend,
    gap,
    revision,
    leaves,
    search,
    twist,
    turns,
    ribbons,
    radial = false,
    straighten = true
  ) => {
    for (const { mesh, id, originalUV, unbentUV } of pieces) {
      mesh.visible = active && (id > 2 || leaves[id]);
      mesh.geometry.setAttribute("uv", radial && straighten ? unbentUV : originalUV);
    }
    const key = [revision, bend, gap, search, twist, turns, ribbons, radial].join();
    if (!active || last === key) return report;
    last = key;
    const depth = frontDepth(head);
    if (radial) {
      // The radial solver only needs flat patterns, UVs and the forehead depth query.
      report = { pieces, depth, gap };
      return report;
    }
    for (const { mesh, id, params, vertices, layer } of pieces) {
      const group = mesh.parent,
        geo = mesh.geometry,
        p = geo.attributes.position;
      const { x: sx, y: sy, z: sz } = group.scale;
      for (let i = 0; i < p.count; i++) {
        const [x, y, z] = vertices.slice(i * 3, i * 3 + 3);
        const { t, arch } = params[i];
        const skin = depth(x * sx, y * sy + group.position.y);
        const curl = T.MathUtils.smoothstep(t, 0.51, 0.96);
        let next = z + arch * 9 * bend * Math.sin(t * Math.PI);
        if (id < 5 && Number.isFinite(skin)) {
          const clearance = gap + (layer + arch * 4) * (1 - 0.75 * curl) + (1 - curl) * 6 * bend;
          const weight =
            T.MathUtils.smoothstep(t, 0.08, 0.4) *
            (id < 3 ? 1 : 1 - T.MathUtils.smoothstep(Math.abs(x), 80, 131));
          next = T.MathUtils.lerp(next, (skin + clearance) / sz, weight);
          next = Math.max(next, (skin + 3) / sz);
        }
        // Follow the outer cap at the roots, then slide onto the brow.
        if (id <= 6) {
          const cap = 202 * Math.sqrt(Math.max(0, 1 - (x / 185) ** 2 - ((y - 49) / 205) ** 2));
          const root = 1 - T.MathUtils.smoothstep(226 - y, 48, 172);
          const crown = cap + T.MathUtils.smoothstep(t, 0, 0.18) * (5 + arch * 6 + layer);
          next = T.MathUtils.lerp(next, Math.max(next, crown), root);
          if (t < 0.12)
            next = T.MathUtils.lerp(
              Math.min(next, cap - 5),
              next,
              T.MathUtils.smoothstep(t, 0, 0.12)
            );
        }
        // Restore lateral positions too, so each search starts from the original guides.
        p.setXYZ(i, x, y, next);
      }
      // Smooth depth only, preserving the front contours and UV coordinates.
      for (let pass = 0; pass < 6; pass++) {
        const z = p.array.slice();
        for (let j = 1; j < n; j++)
          for (let u = 0; u <= m; u++) {
            const i = j * (m + 1) + u;
            p.setZ(i, 0.5 * p.getZ(i) + 0.25 * (z[(i - m - 1) * 3 + 2] + z[(i + m + 1) * 3 + 2]));
          }
      }
      if (id < 5)
        for (let i = 0; i < p.count; i++) {
          const skin = depth(p.getX(i) * sx, p.getY(i) * sy + group.position.y);
          if (Number.isFinite(skin)) p.setZ(i, Math.max(p.getZ(i), (skin + 2) / sz));
        }
    }
    report = {
      baseline: search ? fitFringe(pieces, depth, bend, gap) : null,
      pieces,
      locks: pieces.filter((p) => p.id < 3),
      depth,
      gap,
    };
    if (ribbons) rollCards(pieces, depth, gap, twist, turns);
    for (const { mesh } of pieces) {
      const geo = mesh.geometry,
        p = geo.attributes.position;
      p.needsUpdate = true;
      geo.computeVertexNormals();
      geo.computeBoundingSphere();
    }
    return report;
  };
}
