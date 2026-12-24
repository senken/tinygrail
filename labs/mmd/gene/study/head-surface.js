import * as T from "three";

// Build a welded control cage for smoothing only. Each primitive keeps its
// own UVs and original leading vertex ids (also used by neck.js and VRM
// landmark lookup). Split both sides of a material seam together.
export function refineSkin(parts, points, faceIds, coarseEdges) {
  const nodes = [],
    original = new Map(),
    passes = [];
  const skins = parts
    .filter((p) => p.face || p.scalp)
    .map((p) => {
      const ids = [];
      for (let i = 0; i < p.uv.count; i++) {
        const position = points[p.offset + i];
        const key = position.map((n) => n.toFixed(3)).join();
        if (!original.has(key)) original.set(key, nodes.push({ position }) - 1);
        ids.push(original.get(key));
      }
      return { p, ids, uv: Array.from(p.uv.array), tri: p.index.array };
    });
  const edgeKey = (a, b) => Math.min(a, b) * 65536 + Math.max(a, b);
  const originalCount = nodes.length;
  for (let level = 0; level < 2; level++) {
    const edges = new Map(),
      neighbors = nodes.map(() => new Set()),
      boundary = new Set();
    for (const { ids, tri } of skins) {
      for (let i = 0; i < tri.length; i += 3) {
        for (let j = 0; j < 3; j++) {
          const a = ids[tri[i + j]],
            b = ids[tri[i + ((j + 1) % 3)]],
            c = ids[tri[i + ((j + 2) % 3)]];
          neighbors[a].add(b);
          neighbors[b].add(a);
          const key = edgeKey(a, b);
          if (!edges.has(key)) edges.set(key, { a, b, opposite: [] });
          edges.get(key).opposite.push(c);
        }
      }
    }
    const odd = [];
    for (const e of edges.values()) {
      const { a, b, opposite } = e;
      // Preserve the exact eye rim, mouth opening and body attachment.
      if (opposite.length !== 2) {
        boundary.add(a);
        boundary.add(b);
        continue;
      }
      e.id =
        nodes.push({ position: nodes[a].position.map((x, k) => (x + nodes[b].position[k]) / 2) }) -
        1;
      odd.push([a, b, ...opposite]);
    }
    // Keep the transition to unsplit boundary triangles linear. Without
    // this guard a smoothed midpoint can fall across a short rim edge.
    const pinned = new Set(boundary);
    for (const i of boundary) for (const j of neighbors[i]) pinned.add(j);
    for (const edge of odd)
      if (pinned.has(edge[0]) || pinned.has(edge[1])) {
        edge[2] = edge[0];
        edge[3] = edge[1];
      }
    const even = neighbors.map((set, i) => {
      if (pinned.has(i)) return null;
      const n = set.size,
        weight = (5 / 8 - (3 / 8 + Math.cos((2 * Math.PI) / n) / 4) ** 2) / n;
      return { weight, ids: Array.from(set) };
    });
    passes.push({ odd, even });
    for (const skin of skins) {
      const { ids, tri, uv } = skin,
        next = [],
        cache = new Map();
      function split(i, j) {
        const e = edges.get(edgeKey(ids[i], ids[j]));
        if (e.id === undefined) return -1;
        const key = edgeKey(i, j);
        if (!cache.has(key)) {
          cache.set(key, ids.push(e.id) - 1);
          uv.push((uv[2 * i] + uv[2 * j]) / 2, (uv[2 * i + 1] + uv[2 * j + 1]) / 2);
        }
        return cache.get(key);
      }
      for (let j = 0; j < tri.length; j += 3) {
        const f = [tri[j], tri[j + 1], tri[j + 2]],
          m = f.map((a, k) => split(a, f[(k + 1) % 3]));
        const n = m.filter((k) => k >= 0).length;
        if (!n) {
          next.push(...f);
          continue;
        }
        while (m[0] < 0 || (n === 2 && m[1] < 0)) {
          f.push(f.shift());
          m.push(m.shift());
        }
        const [a, b, c] = f,
          [u, v, w] = m;
        if (n === 1) next.push(a, u, c, u, b, c);
        if (n === 2) next.push(a, u, c, u, v, c, u, b, v);
        if (n === 3) next.push(a, u, w, u, b, v, w, v, c, u, v, w);
      }
      skin.tri = next;
    }
  }
  const inserted = new Set();
  for (const { p, ids, uv, tri } of skins) {
    const g = p.mesh.geometry,
      n = p.uv.count,
      end = p.offset + n;
    const added = ids.slice(n).map((id) => nodes[id].position);
    points.splice(end, 0, ...added);
    for (const q of parts) if (q.offset >= end) q.offset += added.length;
    for (const [id, i] of faceIds) if (i >= end) faceIds.set(id, i + added.length);
    for (const e of coarseEdges)
      if (e[0] >= end) {
        e[0] += added.length;
        e[1] += added.length;
      }
    ids.forEach((id, i) => {
      if (i < n) nodes[id].src = p.offset + i;
      else inserted.add(p.offset + i);
    });
    g.setIndex(tri);
    g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    g.setAttribute("position", new T.BufferAttribute(new Float32Array(ids.length * 3), 3));
    p.index = g.index;
    p.uv = g.attributes.uv;
    p.originalCount = n;
  }
  // Evaluate Loop stencils from scratch after each coarse fit. Never feed
  // subdivided vertices back into the next slider change.
  function evaluate(vertices) {
    let prev = nodes.slice(0, originalCount).map((node) => vertices[node.src]);
    for (const { odd, even } of passes) {
      const next = even.map((stencil, i) => {
        if (!stencil) return prev[i];
        const { ids, weight } = stencil;
        return prev[i].map((v, k) => {
          let delta = 0;
          for (const j of ids) delta += prev[j][k] - v;
          return v + delta * weight;
        });
      });
      for (const [a, b, c, d] of odd)
        next.push(prev[a].map((v, k) => (3 * (v + prev[b][k]) + prev[c][k] + prev[d][k]) / 8));
      prev = next;
    }
    const result = vertices.slice();
    for (const { p, ids } of skins) ids.forEach((id, i) => (result[p.offset + i] = prev[id]));
    return result;
  }
  return { inserted, evaluate };
}

// Fit the whole vault rather than letting one narrow scanline set a
// hard radius for every height. Orthographic support at 45 degrees is
// sqrt((rx²+rz²)/2). Compare in the normal direction near the pole.
const { lerp, smoothstep: ease, clamp } = T.MathUtils;
const mean = (a) => a.reduce((sum, x) => sum + x, 0) / a.length;
export function skullFit(training, clearance) {
  const samples = [];
  for (const v of training) {
    const angle = Math.abs(v.angle);
    const axis = angle === 90 ? 1 : angle === 45 ? 2 : 0;
    for (let y = 8; y <= 220; y += 2) {
      const [l, r] = v.ref[y];
      if (!Number.isFinite(r - l) || r - l < 8) continue;
      samples.push({ axis, y, r: (r - l) / 2 });
    }
  }
  let best;
  for (let cy = 164; cy <= 188; cy++) {
    const ry = cy + 1;
    const sums = [0, 0, 0],
      mass = [0, 0, 0];
    for (const { axis, y, r } of samples) {
      const f = Math.sqrt(1 - ((y - cy) / ry) ** 2);
      sums[axis] += f * r;
      mass[axis] += f * f;
    }
    if (!mass[0] || !mass[1]) throw Error("缺少颅顶侧面或正面轮廓");
    const rx = sums[0] / mass[0],
      rz = sums[1] / mass[1];
    const radii = [rx, rz, Math.hypot(rx, rz) / Math.SQRT2];
    const scale =
      (sums[0] * rx + sums[1] * rz + sums[2] * radii[2]) /
      (mass[0] * rx * rx + mass[1] * rz * rz + mass[2] * radii[2] ** 2);
    let cost = 0;
    for (const { axis, y, r } of samples) {
      const f = Math.sqrt(1 - ((y - cy) / ry) ** 2);
      cost += Math.hypot(2, f * (r - radii[axis] * scale * f)) - 2;
    }
    if (!best || cost < best.cost) best = { rx: rx * scale, ry, rz: rz * scale, cy, cost };
  }
  const profiles = training.filter((v) => Math.abs(v.angle) === 90);
  const { rx, ry, rz, cy } = best;
  // A longer lower back arc joins the upper ellipsoid with a common
  // vertical tangent. Stop sampling before the neck takes over.
  let lower = ry,
    cost = Infinity;
  for (let radius = ry; radius <= ry + 48; radius++) {
    let sum = 0;
    for (const v of profiles)
      for (let y = cy; y <= 352; y += 2) {
        const z = Math.abs(v.ref[y][v.s > 0 ? 0 : 1]);
        if (Number.isFinite(z))
          sum += Math.hypot(2, z - rz * Math.sqrt(Math.max(0, 1 - ((y - cy) / radius) ** 2)));
      }
    if (sum < cost) {
      cost = sum;
      lower = radius;
    }
  }
  return {
    rx: rx - clearance,
    ry: ry - clearance,
    rz: rz - clearance,
    cy,
    lower: lower - clearance,
  };
}
export function vault([x, y, z], fit) {
  const { rx, ry, rz, cy, lower } = fit;
  const rear = ease(-z, 14, 95);
  const polar = 1 / Math.hypot(x / rx, (y - cy) / ry, z / rz);
  const upper = 1 - ease(y, 174, 248);
  // Lengthen the occiput down to the neck opening. Preserve the ear
  // roots and fade along the whole lower arc, not just the last row.
  const back = ease(y, cy, 245) * rear;
  // The pinned base rim ends at y=330. Carry it to the last posterior
  // landmark (355) while retaining clearance from the pole.
  const extension = clamp(Math.min(357, cy + lower - 14) - 330, 0, 27);
  const h = y + back * ease(y, 254, 338) * extension;
  const radial =
    Math.sqrt(Math.max(0.06, 1 - ((h - cy) / lower) ** 2)) /
    Math.max(0.2, Math.hypot(x / rx, z / rz));
  const k = lerp(lerp(1, polar, upper), radial, back);
  return [x * k, lerp(lerp(y, cy + (y - cy) * polar, upper), h, back), z * k];
}

// The upper cap lies on an ellipsoid. Its analytic gradient removes
// small shading dents where irregular UV seam triangles meet.
export function vaultNormals(geometry, fit, t, origin) {
  const { rx, ry, rz, cy } = fit;
  const { position, normal } = geometry.attributes;
  const gradient = new T.Vector3(),
    n = new T.Vector3();
  for (let i = 0; i < normal.count; i++) {
    const y = origin - position.getY(i);
    const strength = t * (1 - ease(y, 132, 183));
    if (strength <= 0) continue;
    gradient
      .set(position.getX(i) / rx ** 2, (cy - y) / ry ** 2, position.getZ(i) / rz ** 2)
      .normalize();
    n.fromBufferAttribute(normal, i).lerp(gradient, strength).normalize();
    normal.setXYZ(i, n.x, n.y, n.z);
  }
}

export function blur(rows, y, sigma) {
  const radius = Math.ceil(3 * sigma);
  let sum = 0,
    mass = 0;
  for (let i = Math.max(0, y - radius); i <= Math.min(rows.length - 1, y + radius); i++) {
    if (!Number.isFinite(rows[i])) continue;
    const w = Math.exp(-0.5 * ((i - y) / sigma) ** 2);
    sum += w * rows[i];
    mass += w;
  }
  return mass ? sum / mass : null;
}
export function sample(rows, h) {
  const j = clamp(Math.floor(h), 0, rows.length - 2);
  return lerp(rows[j], rows[j + 1], clamp(h - j, 0, 1));
}
export function bridgeProfile(views) {
  const side = views.filter((v) => Math.abs(v.angle) === 90);
  const samples = views[0].ref.map((_, y) => {
    const values = side.map((v) => Math.abs(v.ref[y][v.s > 0 ? 1 : 0])).filter(Number.isFinite);
    return values.length ? mean(values) : null;
  });
  return samples.map((_, y) => blur(samples, y, lerp(7, 3, ease(y, 247, 292))));
}
