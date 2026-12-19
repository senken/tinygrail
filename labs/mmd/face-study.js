import * as T from "three";
import { build, drawArt } from "./eye-art.js";
import { fresh } from "./eyes.js";
import { readAtlas, reconstruct } from "./eye-hd.js";
import { extractEye } from "./eye-source.js";

// Hand landmarks in the six-view sheet's 512px cells (x from cell left, y below crown). The table describes
// the image-right half, mirrored for the other side. An occluded point is null.
// Vertex IDs refer to the pinned female face primitive, before compaction.
const marks = [
  [1529, [288, 245], [211, 246], [114, 246], [360, 246], null],
  [1543, [372, 247], [298, 246], [167, 247], [415, 246], null],
  [1520, [326, 221], [246, 221], [134, 216], [382, 222], null],
  [1579, [326, 287], [248, 287], [138, 286], [378, 287], null],
  [1719, [263, 339], [186, 339], [110, 338], [339, 339], [385, 337]],
  [1618, [253, 301], [165, 302], [81, 289], [347, 302], [431, 289]],
];

// Solve least squares in registered orthographic cameras with a depth prior.
// Stronger weight on the front and profile: drawn 45° eyes cheat perspective.
export function adapt(base, ids, views, training) {
  const anchors = [];
  for (const [id, ...samples] of marks) {
    const p = base[ids.get(id)];
    const obs = [];
    for (let j = 0; j < samples.length; j++) {
      if (!samples[j]) continue;
      const v = training.find((v) => v.i === j);
      if (!v) continue;
      const [x, y] = samples[j];
      const u = (x - v.x) * v.scale;
      obs.push({ c: v.c, s: v.s, u, y: y * v.scale, w: j === 0 ? 8 : j % 2 ? 0.35 : 2 });
    }
    const q = p.slice();
    for (let iter = 0; iter < 5; iter++) {
      for (const k of [0, 1, 2]) {
        let den = k === 2 ? 3 : 0.35,
          num = den * p[k];
        for (const { c, s, u, y, w } of obs) {
          const a = [c, 1, s][k];
          num += w * a * [u - s * q[2], y, u - c * q[0]][k];
          den += w * a * a;
        }
        q[k] = num / den;
      }
    }
    if (id === 1618) q[0] = 0;
    anchors.push({ p, q, id });
  }
  const xyz = base.map(([x, y, z]) => {
    const ax = Math.abs(x),
      d = [0, 0, 0];
    let weight = 0.045;
    for (const { p, q, id } of anchors) {
      const radius = id === 1719 ? 20 : id === 1618 ? 15 : 23;
      const w = Math.exp(
        -(((ax - p[0]) ** 2 + (y - p[1]) ** 2 + ((z - p[2]) * 0.65) ** 2) / radius ** 2)
      );
      weight += w;
      for (let k = 0; k < 3; k++) d[k] += (q[k] - p[k]) * w;
    }
    const f = T.MathUtils.smoothstep(z, 45, 95) / weight;
    const X = x + Math.sign(x) * d[0] * f * T.MathUtils.smoothstep(ax, 0, 13),
      Y = y + d[1] * f;
    const Z = z + d[2] * f * (0.12 + 0.43 * T.MathUtils.smoothstep(ax, 20, 48));
    // Blend the eyelid rims onto a curved patch to avoid kinks at the filled socket.
    const w =
      T.MathUtils.smoothstep(z, 65, 104) *
      (1 - T.MathUtils.smoothstep(Math.abs(Y - 253), 28, 59)) *
      T.MathUtils.smoothstep(ax, 14, 39) *
      (1 - T.MathUtils.smoothstep(ax, 102, 128));
    return [X, Y, T.MathUtils.lerp(Z, 151 - 0.0047 * X * X, w * 0.86)];
  });
  return { xyz };
}

export async function facePaint() {
  const img = new Image();
  img.src = "sheet.jpg";
  const [atlas] = await Promise.all([readAtlas(), img.decode()]);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 2048;
  const c = canvas.getContext("2d");
  c.setTransform(4, 0, 0, 4, 1024, 0);
  c.fillStyle = "#ffede8";
  c.fillRect(-256, 0, 512, 512);
  for (const i of [0, 1]) {
    const side = i ? 1 : -1;
    const source = extractEye(img, i);
    if (!source) throw Error("无法识别鲸蓝眼部图层");
    const rebuilt = atlas && reconstruct(source, atlas, i);
    const art = {
      ...build({ ...source, rebuilt }, i),
      repair: true,
      base: rebuilt ? { image: rebuilt[0], iris: source.iris } : null,
    };
    c.save();
    c.scale(side, 1);
    const grad = c.createRadialGradient(86, 302, 0, 86, 302, 51);
    grad.addColorStop(0, "#ff928652");
    grad.addColorStop(1, "#ff928600");
    c.fillStyle = grad;
    c.fillRect(26, 248, 120, 112);
    c.fillStyle = "#344994";
    c.fill(new Path2D("M37 174 Q64 156 128 189 Q76 167 37 174Z"));
    c.translate(72, 259);
    c.scale(2.43, 2.33);
    c.translate(-30, -210);
    const e = {
      ...fresh(),
      bw: 0,
      foldAngle: 12,
      foldLength: 24,
      fold: 3,
      shadow: 0.24,
      lash: 4.8,
      innerThin: 0.28,
      ph: 3.1,
      pw: 1.65,
      hy: -8,
      rx: 11.1,
      ry: 16.7,
      hr: 1.97,
      lower: 0.25,
    };
    drawArt(c, art, e, side, {
      inner: 11,
      outer: 50,
      iy: 209,
      oy: 204,
      top: 194,
      bottom: 221,
      cx: 30,
      cy: 210,
      bx: 32,
      by: 171,
      iris: -27,
    });
    c.restore();
  }
  atlas?.close();
  c.fillStyle = "#913d38";
  c.beginPath();
  c.ellipse(0, 301, 1.2, 2.8, 0, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = "#542029";
  c.fill(new Path2D("M-10 340 Q-8 335 0 338 Q8 335 10 340 Q0 338 -10 340Z"));
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.flipY = false;
  map.anisotropy = 8;
  map.minFilter = T.LinearFilter;
  return { map, hd: !!atlas };
}

// Close the two socket boundaries and the lip slit only for the painted surface.
export function paintedIndex(geo, xyz, offset) {
  const idx = geo.index.array,
    edges = new Map();
  for (let i = 0; i < idx.length; i++) {
    const a = idx[i],
      b = idx[i % 3 === 2 ? i - 2 : i + 1],
      key = Math.min(a, b) * geo.attributes.position.count + Math.max(a, b);
    if (!edges.delete(key)) edges.set(key, [a, b]);
  }
  const filled = Array.from(idx);
  for (const side of [-1, 0, 1]) {
    const ring = [...edges.values()].filter(([i]) => {
      const [x, y, z] = xyz[offset + i];
      return side
        ? x * side > 15 && y > 190 && y < 295 && z > 70
        : Math.abs(x) < 35 && y > 320 && y < 362 && z > 120;
    });
    if (!ring.length) throw Error("基础脸模边界不匹配");
    const pivot = ring[0][0];
    for (const [a, b] of ring) if (a !== pivot && b !== pivot) filled.push(pivot, b, a);
  }
  return new T.Uint16BufferAttribute(filled, 1);
}
// Blue-pixel centroids measured on rendered pixels rather than vertex proxies.
// Regions are defined in registered cell coordinates, including the far eye.
export function irisOffsets(view) {
  const windows = [
    [
      [136, 223],
      [289, 376],
    ],
    [
      [104, 163],
      [197, 300],
    ],
    [[98, 165]],
    [
      [212, 315],
      [349, 408],
    ],
    [[347, 414]],
    [],
  ][view.i];
  if (!windows.length) return [];
  function centroid(ctx, l, r) {
    const { data } = ctx.getImageData(l, 247, r - l, 79);
    let x = 0,
      y = 0,
      total = 0;
    for (let j = 0; j < data.length; j += 4) {
      const weight = Math.max(0, data[j + 2] - data[j] - 34);
      x += weight * ((j / 4) % (r - l));
      y += weight * Math.floor(j / 4 / (r - l));
      total += weight;
    }
    return total > 1000 ? [l + x / total, 247 + y / total] : null;
  }
  return windows.map(([l, r]) => {
    const a = centroid(view.bg.getContext("2d"), l, r),
      b = centroid(view.ctx, l, r);
    return a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : null;
  });
}

// Directed skin loops on base-female.vrm, outside the canthi, crease and lash tips.
// Triangle removal uses connectivity only, so the holdout fit has identical topology.
const rims = [
  [
    1590, 1593, 1506, 1499, 1492, 1483, 1477, 1475, 1472, 1473, 1268, 1256, 1257, 1260, 1263, 1264,
    1270, 1283, 1289, 1587, 1589,
  ],
  [
    1638, 1370, 1369, 1388, 1384, 1387, 1389, 1398, 1401, 1410, 1420, 1434, 1436, 1441, 1484, 1490,
    1504, 1507, 1597, 1610, 1630,
  ],
];

export function eyeSurface(part, ids, points) {
  const { offset, mesh } = part,
    n = part.uv.count;
  const index = paintedIndex(mesh.geometry, points, offset).array;
  const loops = rims.map((loop) => loop.map((id) => ids.get(id) - offset));
  const directed = new Map(),
    cut = new Set();
  function eachEdge(i, fn) {
    for (let j = 0; j < 3; j++) fn(index[i + j], index[i + ((j + 1) % 3)]);
  }
  for (let i = 0; i < index.length; i += 3) eachEdge(i, (a, b) => directed.set(a * n + b, i));
  const stack = [];
  for (const loop of loops)
    loop.forEach((a, j) => {
      const b = loop[(j + 1) % loop.length];
      if (!directed.has(a * n + b) || !directed.has(b * n + a))
        throw Error("眼区边界与基础模型不匹配");
      directed.delete(a * n + b);
      stack.push(directed.get(b * n + a));
    });
  while (stack.length) {
    const i = stack.pop();
    if (cut.has(i)) continue;
    cut.add(i);
    eachEdge(i, (a, b) => {
      const other = directed.get(b * n + a);
      if (other !== undefined) stack.push(other);
    });
  }
  if (cut.size < 100 || cut.size > index.length / 4) throw Error("眼区拓扑异常");
  const triangles = [];
  for (let i = 0; i < index.length; i += 3)
    if (!cut.has(i)) triangles.push(index[i], index[i + 1], index[i + 2]);
  const nodes = [];
  const add = (a, b, t, r, side) => n + nodes.push({ a, b, t, r, side }) - 1;
  // Staggered concentric rings share every edge. Reduce segment count at the
  // pole and reuse the original boundary vertices at the temple and nose.
  const patchStart = triangles.length;
  for (const loop of loops) {
    const side = Math.sign(points[offset + loop[0]][0]);
    const center = add(loop[0], loop[0], 0, 0, side);
    let prev = [];
    for (let row = 1; row <= 14; row++) {
      const div = row <= 3 || row === 14 ? 1 : row <= 7 ? 2 : 3;
      const next =
        row === 14
          ? loop
          : loop.flatMap((a, i) => {
              const b = loop[(i + 1) % loop.length];
              return Array.from({ length: div }, (_, j) => add(a, b, j / div, row / 14, side));
            });
      if (!prev.length)
        next.forEach((a, j) => triangles.push(center, next[(j + 1) % next.length], a));
      else {
        let u = 0,
          v = 0;
        while (u < prev.length || v < next.length) {
          const a = prev[u % prev.length],
            b = next[v % next.length];
          if ((u + 1) * next.length <= (v + 1) * prev.length)
            triangles.push(a, prev[++u % prev.length], b);
          else triangles.push(a, next[++v % next.length], b);
        }
      }
      prev = next;
    }
  }
  const geo = new T.BufferGeometry();
  geo.setIndex(triangles);
  const count = n + nodes.length;
  const pos = new T.BufferAttribute(new Float32Array(count * 3), 3);
  const uv = new T.BufferAttribute(new Float32Array(count * 2), 2);
  geo.setAttribute("position", pos);
  geo.setAttribute("uv", uv);
  const colors = new Float32Array(3 * count).fill(1);
  if (mesh.geometry.attributes.color) colors.set(mesh.geometry.attributes.color.array);
  geo.setAttribute("color", new T.BufferAttribute(colors, 3));
  const curve = (x, y) =>
    126 -
    0.49 * (Math.abs(x) - 72) -
    0.00135 * (Math.abs(x) - 72) ** 2 -
    0.0005 * (y - 254) ** 2 +
    0.007 * Math.max(0, 206 - y) ** 2;
  function update(xyz, reference, amount) {
    const local = xyz.slice(offset, offset + n),
      tex = reference.slice(offset, offset + n);
    // The rim is shared with the old skin. Ease depth into forehead and cheek.
    for (const loop of loops)
      for (const i of loop) {
        const [x, y, z] = local[i];
        const f = 1 - (y < 252 ? 1 : 0.38) * T.MathUtils.smoothstep(Math.abs(y - 252), 39, 66);
        local[i] = [x, y, T.MathUtils.lerp(z, curve(x, y), amount * f)];
      }
    for (const { a, b, t, r, side } of nodes) {
      const coord = (list, k) =>
        T.MathUtils.lerp(k === 0 ? side * 75 : 251, T.MathUtils.lerp(list[a][k], list[b][k], t), r);
      const x = coord(local, 0),
        y = coord(local, 1);
      const depth = (i) => local[i][2] - curve(local[i][0], local[i][1]);
      const z =
        curve(x, y) + T.MathUtils.smoothstep(r, 0.79, 1) * T.MathUtils.lerp(depth(a), depth(b), t);
      local.push([x, y, z]);
      tex.push([coord(tex, 0), coord(tex, 1)]);
    }
    for (let i = 0; i < count; i++) {
      const [x, y, z] = local[i];
      pos.setXYZ(i, x, 226 - y, z);
      uv.setXY(i, 0.5 + tex[i][0] / 512, tex[i][1] / 512);
    }
    pos.needsUpdate = uv.needsUpdate = true;
    geo.computeVertexNormals();
    return local;
  }
  return { geo, update, patchStart };
}
