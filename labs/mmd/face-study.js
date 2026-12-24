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
    return [X, Y, Z];
  });
  return { xyz };
}

// Detect the cool white and blue eye interior on this registered sheet.
// Reject isolated highlights outside the eye and bridge warm pupil glints
// with convex support lines. Coordinates are in the head's front UV plane.
function traceOpening(canvas, side) {
  const data = canvas.getContext("2d").getImageData(0, 0, 512, 512).data;
  const samples = [];
  for (let y = 228; y <= 289; y++) {
    const row = [];
    for (let x = 33; x <= 119; x++) {
      const u = 256 + (side > 0 ? x : -x - 1);
      const j = (y * 512 + u) * 4;
      const r = data[j],
        g = data[j + 1],
        b = data[j + 2];
      if (
        data[j + 3] > 160 &&
        ((b - r > 14 && b > 50) ||
          (b > 175 && b >= r - 2 && b > g + 1) ||
          (b > 244 && g > 244 && r > 244))
      )
        row.push(x);
    }
    if (row.length < 15) continue;
    for (const x of row)
      if (row.filter((u) => Math.abs(u - x) <= 5).length >= 5)
        samples.push([side * (x + 0.5), y + 0.5]);
  }
  if (samples.length < 1000) return null;
  const center = [0, 1].map((k) => samples.reduce((sum, p) => sum + p[k], 0) / samples.length);
  const planes = Array.from({ length: 96 }, (_, i) => {
    const a = (i * Math.PI) / 48,
      u = Math.cos(a),
      v = Math.sin(a);
    let h = 0;
    for (const [x, y] of samples) h = Math.max(h, (x - center[0]) * u + (y - center[1]) * v);
    return [u, v, h + 3.2];
  });
  return { center, planes, samples };
}

// Carry the existing rim vertices along rays in cyclic order, keeping
// their connectivity and spreading displacement into adjacent lid rings.
function fitOpening(vertices, points, offset, count, loops, targets) {
  const out = vertices.slice();
  for (const [eye, ids] of loops.entries()) {
    const {
      center: [cx, cy],
      planes,
    } = targets[eye];
    const rim = ids.map((id) => vertices[offset + id]);
    const {
      x: ox,
      y: oy,
      normal,
    } = socketPlane(
      ids.map((id) => id + offset),
      vertices
    );
    const moves = rim.map(([x, y]) => {
      const dx = x - ox,
        dy = y - oy;
      const scale = 1 / Math.max(...planes.map(([u, v, h]) => (dx * u + dy * v) / h));
      return [cx + scale * dx - x, cy + scale * dy - y];
    });
    for (let i = offset; i < offset + count; i++) {
      const [x, y, z] = vertices[i];
      if (x * cx <= 0 || z < 70 || y < 170 || y > 330) continue;
      let total = 0,
        dx = 0,
        dy = 0,
        dist = Infinity;
      for (let j = 0; j < rim.length; j++) {
        const [u, v, w] = rim[j];
        const d = (x - u) ** 2 + (y - v) ** 2 + (z - w) ** 2;
        dist = Math.min(dist, d);
        const weight = Math.exp(-d / 80);
        total += weight;
        dx += weight * moves[j][0];
        dy += weight * moves[j][1];
      }
      if (dist >= 32 ** 2) continue;
      const weight =
        (T.MathUtils.smoothstep(points[i][2], 92, 108) *
          (1 - T.MathUtils.smoothstep(Math.sqrt(dist), 4, 32))) /
        total;
      // Slide along the tilted socket instead of pulling out the far cheek.
      out[i] = [
        x + dx * weight,
        y + dy * weight,
        z - (weight * (normal.x * dx + normal.y * dy)) / normal.z,
      ];
    }
  }
  return out;
}

// Registered front cell. Paths isolate features from the ear and head
// outlines. Mirror only the masks, never the sampled artwork.
export function frontPaint(cell, crown) {
  const size = 512;
  const layers = [];
  function add(group, path, blur, both = true) {
    const layer = document.createElement("canvas");
    layer.width = layer.height = size;
    const ctx = layer.getContext("2d");
    ctx.filter = "blur(" + blur + "px)";
    for (const sign of both ? [1, -1] : [1]) {
      ctx.setTransform(sign, 0, 0, 1, sign === 1 ? 0 : size, 0);
      ctx.fill(new Path2D(path));
    }
    ctx.resetTransform();
    ctx.filter = "none";
    // Keep the blush feather below the bottom lash, even with eyes hidden.
    if (group === "blush") {
      const fade = ctx.createLinearGradient(0, 291, 0, 300);
      fade.addColorStop(0, "transparent");
      fade.addColorStop(1, "black");
      ctx.globalCompositeOperation = "destination-in";
      ctx.fillStyle = fade;
      ctx.fillRect(0, 0, size, size);
    }
    ctx.globalCompositeOperation = "source-in";
    ctx.drawImage(cell, 0, -crown);
    layers.push({ group, layer });
  }
  add("blush", "M151 294 Q178 301 210 290 L217 321 Q185 333 163 318Z", 6);
  add("brows", "M116 189 Q166 147 218 157 L234 180 Q192 167 125 195Z", 3);
  add(
    "eyes",
    "M114 243 L129 225 Q211 182 227 220 L231 251 Q219 299 175 293 Q153 290 138 268 L114 249Z",
    1.4
  );
  add("nose", "M246 292 H268 V311 H246Z", 2, false);
  add("mouth", "M236 330 H278 V350 H236Z", 2, false);
  const atlas = document.createElement("canvas");
  atlas.width = atlas.height = size;
  const ctx = atlas.getContext("2d");
  // Resample once at the renderer's 2x resolution to reduce softening
  // of the one-pixel strokes when sampling the UVs on the GPU.
  const sampled = document.createElement("canvas");
  sampled.width = sampled.height = size * 2;
  const output = sampled.getContext("2d");
  output.imageSmoothingQuality = "high";
  const map = new T.CanvasTexture(sampled);
  map.colorSpace = T.SRGBColorSpace;
  map.flipY = false;
  map.anisotropy = 8;
  function compose(enabled) {
    ctx.fillStyle = "#ffede8";
    ctx.fillRect(0, 0, size, size);
    for (const { group, layer } of layers) if (enabled.has(group)) ctx.drawImage(layer, 0, 0);
    output.drawImage(atlas, 0, 0, size * 2, size * 2);
    map.needsUpdate = true;
  }
  // Identical UVs on the lids and cap keep the painted rim continuous.
  const eyes = layers.find((l) => l.group === "eyes").layer;
  const targets = [-1, 1].map((side) => traceOpening(eyes, side));
  return { map, skinMap: map, compose, atlas, targets: targets.every(Boolean) ? targets : null };
}
export async function facePaint(sourceUrl = "sheet.jpg") {
  const img = new Image();
  img.src = sourceUrl;
  const [atlas] = await Promise.all([readAtlas(), img.decode()]);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 2048;
  const c = canvas.getContext("2d");
  c.setTransform(4, 0, 0, 4, 1024, 0);
  c.fillStyle = "#ffede8";
  c.fillRect(-256, 0, 512, 512);
  const layers = [];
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
    const params = {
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
    };
    layers.push({ art, e, side, params, transform: c.getTransform() });
    c.restore();
  }
  atlas?.close();
  c.fillStyle = "#913d38";
  c.beginPath();
  c.ellipse(0, 301, 1.2, 2.8, 0, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = "#542029";
  c.fill(new Path2D("M-10 340 Q-8 335 0 338 Q8 335 10 340 Q0 338 -10 340Z"));
  // The face keeps brows, lashes and folds. Only the cap samples sclera and iris.
  function texture(white) {
    const layer = document.createElement("canvas");
    layer.width = layer.height = canvas.width;
    const ctx = layer.getContext("2d");
    ctx.drawImage(canvas, 0, 0);
    for (const { art, e, side, params, transform } of layers) {
      ctx.setTransform(transform);
      drawArt(ctx, white ? art : { ...art, white: [], lower: [], line: [] }, e, side, params);
    }
    const map = new T.CanvasTexture(layer);
    map.colorSpace = T.SRGBColorSpace;
    map.flipY = false;
    map.anisotropy = 8;
    map.minFilter = T.LinearFilter;
    return map;
  }
  return { map: texture(true), skinMap: texture(false), hd: !!atlas };
}

// Trace the actual open edges of the compacted VRoid skin.
function openings(geo, xyz, offset) {
  const idx = geo.index.array,
    edges = new Map();
  for (let i = 0; i < idx.length; i++) {
    const a = idx[i],
      b = idx[i % 3 === 2 ? i - 2 : i + 1],
      key = Math.min(a, b) * geo.attributes.position.count + Math.max(a, b);
    if (!edges.delete(key)) edges.set(key, [a, b]);
  }
  return [-1, 0, 1].map((side) => {
    const ring = [...edges.values()].filter(([i]) => {
      const [x, y, z] = xyz[offset + i];
      return side
        ? x * side > 15 && y > 190 && y < 295 && z > 70
        : Math.abs(x) < 35 && y > 320 && y < 362 && z > 120;
    });
    if (!ring.length) throw Error("基础脸模边界不匹配");
    return ring;
  });
}
function seal(filled, ring) {
  const pivot = ring[0][0];
  for (const [a, b] of ring) if (a !== pivot && b !== pivot) filled.push(pivot, b, a);
}
// The mouth slit is long and almost closed. A single triangle fan
// spans the curvature and folds across the opposite lip. Stitch pairs
// at corresponding stations on the two directed half-rings instead.
function sealLips(tri, ring, points, offset) {
  const next = new Map(ring);
  const left = ring.reduce(
    (a, [b]) => (points[offset + b][0] < points[offset + a][0] ? b : a),
    ring[0][0]
  );
  const ids = [left];
  while (ids.length < ring.length) ids.push(next.get(ids.at(-1)));
  const mid = ids.length / 2;
  if (!Number.isInteger(mid) || next.get(ids.at(-1)) !== left) throw Error("唇线边界不匹配");
  for (let i = 1; i <= mid; i++) {
    const a = ids[i - 1],
      b = ids.at(1 - i),
      c = ids[i],
      d = ids.at(-i);
    if (i > 1) tri.push(a, b, c);
    if (i < mid) tri.push(c, b, d);
  }
}
export function paintedIndex(geo, xyz, offset) {
  const filled = Array.from(geo.index.array);
  const [left, mouth, right] = openings(geo, xyz, offset);
  seal(filled, left);
  sealLips(filled, mouth, xyz, offset);
  seal(filled, right);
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

// Fit a shallow spherical cap to a tilted opening. Find its normal by
// regressing rim depth on x,y, then align the sphere to the mean rim depth.
function socketPlane(loop, list) {
  const avg = (fn) => loop.reduce((s, i) => s + fn(list[i]), 0) / loop.length;
  const x = avg((p) => p[0]),
    y = avg((p) => p[1]),
    z = avg((p) => p[2]);
  const xx = avg((p) => (p[0] - x) ** 2),
    yy = avg((p) => (p[1] - y) ** 2);
  const xy = avg((p) => (p[0] - x) * (p[1] - y));
  const xz = avg((p) => (p[0] - x) * (p[2] - z)),
    yz = avg((p) => (p[1] - y) * (p[2] - z));
  const det = xx * yy - xy * xy;
  const normal = new T.Vector3((xy * yz - yy * xz) / det, (xy * xz - xx * yz) / det, 1).normalize();
  return { x, y, z, normal };
}
function cap(loop, list, radius) {
  const { x, y, z, normal } = socketPlane(loop, list);
  const cx = x - radius * normal.x,
    cy = y - radius * normal.y;
  const root = (u, v) => Math.sqrt(radius * radius - (u - cx) ** 2 - (v - cy) ** 2);
  // One unit of clearance at the lid plane (head height is 396).
  const cz =
    z - loop.reduce((sum, id) => sum + root(list[id][0], list[id][1]), 0) / loop.length + 1;
  return { x, y, depth: (u, v) => cz + root(u, v) };
}

export function eyeSurface(part, points) {
  const { offset, mesh } = part,
    n = part.uv.count;
  const [left, mouth, right] = openings(mesh.geometry, points, offset);
  // Every original skin triangle stays in place. Follow each directed rim
  // exactly once and use its existing vertices for the last ring.
  const loops = [left, right].map((edges) => {
    const next = new Map(edges),
      ids = [];
    let i = edges[0][0];
    while (next.has(i)) {
      ids.push(i);
      const j = next.get(i);
      next.delete(i);
      i = j;
    }
    if (i !== ids[0] || ids.length !== edges.length) throw Error("眼眶边界未闭合");
    return ids;
  });
  const triangles = Array.from(mesh.geometry.index.array);
  sealLips(triangles, mouth, points, offset);
  const nodes = [];
  const patchStart = triangles.length;
  for (const [eye, loop] of loops.entries()) {
    const center = n + nodes.push({ eye, a: loop[0], r: 0 }) - 1;
    let prev;
    for (let row = 1; row <= 12; row++) {
      const next = row === 12 ? loop : loop.map((a) => n + nodes.push({ eye, a, r: row / 12 }) - 1);
      next.forEach((a, j) => {
        const k = (j + 1) % next.length,
          b = next[k];
        if (!prev) triangles.push(center, b, a);
        else triangles.push(prev[j], prev[k], a, prev[k], b, a);
      });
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
  const falloff = new Float32Array(count);
  nodes.forEach(({ r }, i) => (falloff[n + i] = 1 - r));
  geo.setAttribute("toRim", new T.BufferAttribute(falloff, 1));
  const colors = new Float32Array(3 * count).fill(1);
  if (mesh.geometry.attributes.color) colors.set(mesh.geometry.attributes.color.array);
  geo.setAttribute("color", new T.BufferAttribute(colors, 3));
  geo.addGroup(0, patchStart, 0);
  geo.addGroup(patchStart, triangles.length - patchStart, 1);
  function update(xyz, reference, radius) {
    const local = xyz.slice(offset, offset + n),
      tex = reference.slice(offset, offset + n);
    const caps = loops.map((loop) => cap(loop, local, radius));
    const centers = loops.map((loop) =>
      [0, 1].map((k) => loop.reduce((s, i) => s + tex[i][k], 0) / loop.length)
    );
    for (const { eye, a, r } of nodes) {
      const { x, y, depth } = caps[eye];
      const [u, v, z] = local[a];
      const px = T.MathUtils.lerp(x, u, r),
        py = T.MathUtils.lerp(y, v, r);
      // A noncircular rim cannot lie on one sphere. Preserve the exact cap
      // centrally, then absorb only the mismatch in the outer rings.
      const pz = depth(px, py) + Math.pow(Math.max(0, (r - 0.5) / 0.5), 2) * (z - depth(u, v));
      local.push([px, py, pz]);
      tex.push(centers[eye].map((c, k) => T.MathUtils.lerp(c, tex[a][k], r)));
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
  return {
    geo,
    update,
    patchStart,
    loops,
    fit: (vertices, targets) =>
      fitOpening(vertices, points, offset, part.originalCount ?? n, loops, targets),
  };
}
