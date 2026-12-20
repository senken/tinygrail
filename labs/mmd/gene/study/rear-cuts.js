// Slice the actual triangles (both sides of each thickened sheet) in
// horizontal planes. Count a pair at most once per height. Visibility
// is measured from the back plus yaw in radians, without the head.
export function sectionIndex(
  locks,
  rigs,
  pose,
  spacing = 8,
  origin = 64,
  yaw = 0,
  collectHeights = false
) {
  const cache = new WeakMap(),
    ids = rigs.flatMap((r, i) => (isRear(r) ? [i] : []));
  function sheet(i) {
    if (cache.has(pose[i])) return cache.get(pose[i]);
    const planes = [];
    const { mesh, surface } = locks[i],
      p = surface ? surface.trial(pose[i]) : pose[i];
    const tri = (surface?.geometry || mesh.geometry).index.array;
    const { scale, position } = mesh.parent;
    const sx = (k) => p[k] * scale.x + position.x,
      h = (k) => 226 - p[k + 1] * scale.y - position.y,
      sd = (k) => -p[k + 2] * scale.z - position.z;
    const s = Math.sin(yaw),
      c = Math.cos(yaw);
    const x = yaw ? (k) => sx(k) * c - sd(k) * s : sx,
      d = yaw ? (k) => sd(k) * c + sx(k) * s : sd;
    for (let j = 0; j < tri.length; j += 3) {
      let a = 3 * tri[j],
        b = 3 * tri[j + 1],
        c = 3 * tri[j + 2];
      if (h(a) > h(b)) [a, b] = [b, a];
      if (h(b) > h(c)) [c, b] = [b, c];
      if (h(a) > h(b)) [a, b] = [b, a];
      for (
        let k = Math.max(0, Math.ceil((h(a) - origin) / spacing));
        origin + k * spacing < h(c);
        k++
      ) {
        const y = origin + k * spacing;
        const u = y < h(b) ? a : b,
          v = y < h(b) ? b : c;
        const t = (y - h(a)) / (h(c) - h(a)),
          s = (y - h(u)) / (h(v) - h(u));
        const x1 = x(a) + t * (x(c) - x(a)),
          x2 = x(u) + s * (x(v) - x(u));
        if (Math.abs(x2 - x1) < 1e-7) continue;
        const d1 = d(a) + t * (d(c) - d(a)),
          d2 = d(u) + s * (d(v) - d(u));
        const slope = (d2 - d1) / (x2 - x1);
        const row = (planes[k] ??= { l: Infinity, r: -Infinity, edges: [] });
        row.edges.push({ l: Math.min(x1, x2), r: Math.max(x1, x2), slope, bias: d1 - slope * x1 });
        row.l = Math.min(row.l, x1, x2);
        row.r = Math.max(row.r, x1, x2);
      }
    }
    planes.forEach((row) => row.edges.sort((a, b) => a.l - b.l));
    cache.set(pose[i], planes);
    return planes;
  }
  function occluded(sections, k, x, d) {
    for (const id of ids) {
      const row = sections[id][k];
      if (!row || x < row.l || x > row.r) continue;
      for (const e of row.edges) {
        if (e.l > x) break;
        if (e.r >= x && e.slope * x + e.bias > d + 0.001) return true;
      }
    }
    return false;
  }
  // Per pair and plane, 0 = clear, 1 = hidden intersection,
  // 2 = crossing on the outer envelope viewed from behind.
  function intersect(sections, k, a, b, visible, i, j) {
    let result = 0,
      start = 0;
    for (const e of a.edges) {
      if (e.l > b.r) break;
      if (e.r < b.l) continue;
      while (start < b.edges.length && b.edges[start].r < e.l) start++;
      for (let m = start; m < b.edges.length; m++) {
        const f = b.edges[m];
        if (f.l > e.r) break;
        const x = (f.bias - e.bias) / (e.slope - f.slope);
        if (!(x >= f.l && x >= e.l && x <= e.r && x <= f.r)) continue;
        const d = e.slope * x + e.bias;
        if (!occluded(sections, k, x, d)) {
          visible?.push([i, j, x, origin + k * spacing, d]);
          return 2;
        }
        result = 1;
      }
    }
    return result;
  }
  function measure(i, j) {
    const sections = [];
    for (const id of ids) sections[id] = sheet(id);
    const detail = i == null;
    let hits = 0,
      seen = 0;
    const pairs = [],
      visible = detail ? [] : null;
    for (const a of detail ? ids : j == null ? [i] : [i, j])
      for (const b of ids) {
        if (detail ? a >= b : a === b || (a === j && b === i)) continue;
        const first = sections[a],
          second = sections[b],
          last = Math.min(first.length, second.length);
        let n = 0,
          v = 0;
        const heights = detail && collectHeights ? [] : null;
        for (let k = 0; k < last; k++) {
          const p = first[k],
            q = second[k];
          if (!p || !q || p.l > q.r || q.l > p.r) continue;
          const hit = intersect(sections, k, p, q, visible, a, b);
          if (hit) {
            n++;
            heights?.push(origin + k * spacing);
          }
          if (hit === 2) v++;
        }
        hits += n;
        seen += v;
        if (detail && n) pairs.push({ a, b, n, visible: v, ...(heights ? { heights } : {}) });
      }
    return {
      hits,
      visible,
      pairs: pairs.sort((a, b) => b.visible - a.visible || b.n - a.n),
      seen,
      loss: seen * 24 + hits * 1.4,
    };
  }
  return measure;
}
export function isRear(rig) {
  return ["curtain", "shield", "core", "arch", "lining"].includes(rig.layer);
}
