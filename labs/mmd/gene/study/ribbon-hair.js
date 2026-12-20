import * as T from "three";
const { smoothstep, lerp } = T.MathUtils;
const V = T.Vector3,
  tau = 2 * Math.PI;
const point = (attr, index) => new V().fromBufferAttribute(attr, index);
function finish(g) {
  for (const a of Object.values(g.attributes)) a.needsUpdate = true;
  g.computeVertexNormals();
  g.computeBoundingSphere();
}
// Rotate existing cards about their centreline. The three solver inputs
// keep horizontal rows for the depth cache and silhouette intersections.
export function rollCards(pieces, depth, gap, strength, turns) {
  for (const { mesh, id } of pieces) {
    const p = mesh.geometry.attributes.position,
      { scale, position } = mesh.parent;
    const centers = Array.from({ length: 53 }, (_, r) => point(p, r * 13 + 6));
    const side = Math.sign(centers[25].x) || 1;
    for (let r = 1; r <= 52; r++) {
      const t = r / 52,
        c = centers[r],
        axis =
          id < 3
            ? new V(0, -1, 0)
            : centers[Math.min(52, r + 1)]
                .clone()
                .sub(centers[r - 1])
                .normalize();
      const f = smoothstep(t, 0.16, 0.96);
      let angle;
      if (id < 3) angle = [0.22, -0.27, 0.25][id] * Math.sin(4.4 * f);
      else if (id < 7) angle = side * (0.17 + 0.06 * (id - 3)) * Math.sin(4.7 * f);
      else
        angle =
          side *
          (id === 7 ? 1 : -1) *
          (tau * turns * 0.51 * smoothstep(t, 0.3, 1) + 0.24 * Math.sin(t * 6));
      const q = new T.Quaternion().setFromAxisAngle(axis, angle * strength);
      for (let col = 0; col < 13; col++) {
        const i = r * 13 + col,
          v = point(p, i).sub(c).applyQuaternion(q).add(c);
        if (id >= 7) v.z += 28 * smoothstep(t, 0.54, 0.93);
        if (id < 5 || (id < 7 && Math.abs(v.x) < 113)) {
          const z = depth(v.x * scale.x, v.y * scale.y + position.y);
          if (Number.isFinite(z)) v.z = Math.max(v.z, (z + (id < 3 ? gap : 2)) / scale.z);
        }
        p.setXYZ(i, v.x, v.y, v.z);
      }
    }
  }
}
// The legacy swept ellipses supply animated guide paths, fitted widths
// and UV anchors only. Draw an open curved strip instead of each tube.
export function ribbonHair(groups) {
  const cards = [];
  for (const name of ["waves", "wisps", "tuft"]) {
    const group = groups[name];
    for (const [id, source] of group.children.slice().entries()) {
      const g = new T.BufferGeometry(),
        count = source.geometry.attributes.position.count / 17;
      const cols = 13,
        indices = [];
      for (const [key, n] of [
        ["position", 3],
        ["color", 3],
        ["uv", 2],
      ])
        g.setAttribute(key, new T.BufferAttribute(new Float32Array(count * cols * n), n));
      for (let j = 1; j < count; j++)
        for (let k = 1; k < cols; k++) {
          const i = j * cols + k;
          indices.push(i - cols - 1, i - 1, i, i - cols - 1, i, i - cols);
        }
      g.setIndex(indices);
      const mesh = new T.Mesh(g, source.material);
      mesh.userData.paint = source.material;
      group.add(mesh);
      cards.push({ source, mesh, id, name, count, cols });
    }
  }
  // The legacy sheet has two wisp templates per side. Keep their UVs
  // for the fallback material, but give each extra arc its own buffer.
  const templates = cards.filter((c) => c.name === "wisps");
  const extras = [0, 2, 0, 2, 1, 3].map((index, i) => {
    const card = templates[index];
    const mesh = new T.Mesh(card.mesh.geometry.clone(), card.mesh.userData.paint);
    mesh.userData.paint = mesh.material;
    groups.wisps.add(mesh);
    return { ...card, mesh, id: 4 + i };
  });
  let key;
  const update = (enabled, strength, turns, length, align, radial) => {
    for (const { mesh } of extras) mesh.visible = radial;
    const state = [enabled, strength, turns, length, align].join();
    if (state === key) return;
    key = state;
    for (const extra of extras) if (enabled) build(extra, 0, 0);
    for (const card of cards) {
      card.source.visible = !enabled;
      card.mesh.visible = enabled;
      if (enabled) build(card, strength, turns);
    }
  };
  return Object.assign(update, { cards, radialCards: cards.concat(extras) });
}
function build({ source, mesh, id, name, count, cols }, strength, turns) {
  const { position: p, uv } = source.geometry.attributes,
    a = mesh.geometry.attributes;
  const guides = Array.from({ length: count }, (_, j) => {
    const i = j * 17,
      left = point(p, i + 12),
      right = point(p, i + 4);
    return {
      c: left.clone().lerp(right, 0.5),
      w: left.distanceTo(right) * 0.5,
      across: right.sub(left).normalize(),
    };
  });
  // Parallel transport prevents a sudden frame flip at a curled tip.
  // Guide the side curls behind the puffed sleeves. Ease the transition
  // above the shoulder and release the tips beyond the upper arm.
  if (name !== "tuft")
    for (const { c } of guides) {
      const drop = 226 - c.y;
      const shoulder = smoothstep(drop, 333, 556) * (1 - smoothstep(drop, 740, 978));
      const edge = smoothstep(Math.abs(c.x), 135, 232);
      c.z -= shoulder * edge * (1 - smoothstep(-c.z, 45, 215)) * 137;
      c.x += Math.sign(c.x) * edge * shoulder * 18;
    }
  const tangents = guides.map((_, j) =>
    guides[Math.min(count - 1, j + 1)].c
      .clone()
      .sub(guides[Math.max(0, j - 1)].c)
      .normalize()
  );
  const anchor = Math.floor(count * 0.35),
    frame = [];
  frame[anchor] = guides[anchor].across.clone().projectOnPlane(tangents[anchor]).normalize();
  for (const dir of [-1, 1])
    for (let j = anchor + dir; j >= 0 && j < count; j += dir) {
      frame[j] = frame[j - dir]
        .clone()
        .applyQuaternion(new T.Quaternion().setFromUnitVectors(tangents[j - dir], tangents[j]));
    }
  const sign = Math.sign(guides[anchor].c.x) || 1;
  const tuft = name === "tuft",
    wisp = name === "wisps",
    layer = id % 11,
    inner = !wisp && layer < 6;
  const phase = (wisp ? id % 2 : layer) * 1.91 + sign * 0.37;
  for (let j = 0; j < count; j++) {
    const t = j / (count - 1),
      { c, w } = guides[j],
      axis = tangents[j];
    const curl = smoothstep(
      t,
      (wisp ? 0.12 : 0.32) + 0.072 * Math.sin(phase),
      0.93 + 0.049 * Math.cos(phase)
    );
    const spin = tuft
      ? 0.34 + 0.48 * Math.sin(5 * t)
      : inner
        ? 0.54 * Math.sin(8 * t + phase) * smoothstep(t, 0.23, 0.78)
        : tau * turns * (wisp ? 1.12 : 0.76 + 0.1 * (layer % 3)) * curl +
          0.36 * Math.sin(t * 9 + phase) * t;
    const angle = sign * (layer % 2 ? 1 : -1) * strength * spin;
    const tangent = frame[j].clone().applyAxisAngle(axis, angle);
    const normal = tangent.clone().cross(axis).normalize();
    const width = w * (tuft ? 1 : inner ? 1.1 : 1.04) * (1 - 0.89 * smoothstep(t, 0.956, 1));
    for (let k = 0; k < cols; k++) {
      const s = k / (cols - 1),
        u = 2 * s - 1,
        i = j * cols + k;
      const v = c
        .clone()
        .addScaledVector(tangent, u * width)
        .addScaledVector(normal, width * (1 - u * u) * (inner ? 0.31 : 0.22));
      a.position.setXYZ(i, v.x, v.y, v.z);
      a.uv.setXY(i, lerp(uv.getX(j * 17 + 12), uv.getX(j * 17 + 4), s), uv.getY(j * 17));
      const shade =
        (tuft ? 1.04 : inner ? 0.87 : 1.14) *
        (1 + 0.31 * smoothstep(t, 0.63, 1)) *
        (0.96 - 0.32 * u ** 8 + 0.06 * Math.cos(12 * u + phase) + 0.035 * Math.sin(28 * u)) *
        (0.82 + 0.18 * Math.abs(normal.z) + 0.1 * Math.sin(angle * 2 + u));
      a.color.setXYZ(i, shade, shade, shade);
    }
  }
  finish(mesh.geometry);
}

// A shared root and two independent tails. Split only below the reference
// crop; the inferred ends never supply evidence for the inverse fit.
export function forkEnds(cards) {
  const forks = [];
  for (const card of cards) {
    const { name, id, mesh, count } = card;
    if (name !== "waves" || id % 11 < 6 || id % 11 > 9) continue;
    const geo = new T.BufferGeometry(),
      idx = [];
    for (const [key, n] of [
      ["position", 3],
      ["color", 3],
      ["uv", 2],
    ])
      geo.setAttribute(key, new T.BufferAttribute(new Float32Array(count * 14 * n), n));
    for (let j = 1; j < count; j++)
      for (let k = 1; k < 14; k++) {
        if (k === 7) continue;
        const i = j * 14 + k;
        idx.push(i - 15, i - 1, i, i - 15, i, i - 14);
      }
    geo.setIndex(idx);
    const copy = new T.Mesh(geo, mesh.userData.paint);
    copy.userData.paint = copy.material;
    mesh.parent.add(copy);
    forks.push({ card, copy });
  }
  return (enabled, amount) => {
    for (const item of forks) {
      const {
        copy,
        card: { mesh },
      } = item;
      copy.visible = enabled && amount !== 0;
      mesh.visible = enabled && !copy.visible;
      if (!copy.visible) continue;
      const version = mesh.geometry.attributes.position.version;
      if (version === item.version && amount === item.amount) continue;
      item.version = version;
      item.amount = amount;
      splitTip(item, amount);
    }
  };
}
function splitTip({ card: { mesh, id, count }, copy }, amount) {
  const src = mesh.geometry.attributes,
    dst = copy.geometry.attributes;
  const side = id < 11 ? -1 : 1;
  const at = (j, k) => point(src.position, j * 13 + k);
  for (let j = 0; j < count; j++) {
    const t = j / (count - 1);
    const c = at(j, 6),
      height = 226 - c.y;
    const w = smoothstep(t, 0.66 + 0.033 * (id % 3), 1) * smoothstep(height, 580, 707) * amount;
    const axis = at(Math.min(count - 1, j + 1), 6)
      .sub(at(Math.max(0, j - 1), 6))
      .normalize();
    for (let k = 0; k < 14; k++) {
      const half = k < 7 ? -1 : 1,
        col = k < 7 ? k : k - 1;
      const pivot = at(j, 6 + half * 3);
      const v = at(j, col)
        .sub(pivot)
        .applyAxisAngle(axis, half * w * (1.8 + (id % 3) * 0.53))
        .add(pivot);
      v.x += half * w * side * (17 + 8 * Math.sin(t * 15 + id));
      v.z += half * w * (13 + 11 * Math.cos(t * 12 + id));
      v.y += half * w * 18;
      const i = 14 * j + k,
        r = 13 * j + col;
      dst.position.setXYZ(i, v.x, v.y, v.z);
      dst.uv.copyAt(i, src.uv, r);
      const shade = src.color.getX(r) * (1 - (col === 6 ? 0.32 : 0.03) * w);
      dst.color.setXYZ(i, shade, shade, shade);
    }
  }
  finish(copy.geometry);
}
