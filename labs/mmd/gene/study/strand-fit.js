import { rearSolver, jointSteps } from "./rear-fit.js";
import { sectionIndex } from "./rear-cuts.js";
import { lockTag } from "./visible-locks.js";
import { sweepLabels } from "./profile-guides.js";
import { expandedTip } from "./curl-mesh.js";
import { leafSurface, updateFlow } from "./hair-surface.js";
import { intrusion } from "./outfit-depth.js";
import { pattern, sweep, zero, propose, restraint } from "./radial-hair.js";
import * as T from "three";
import { score, sixEvaluator } from "./strand-mask.js";

const { smoothstep } = T.MathUtils;
const V = T.Vector3,
  cols = 13;
const vertex = (p, i) => new V().fromArray(p, 3 * i);
function strand(mesh, label, kind, id) {
  const rest = mesh.geometry.attributes.position.array.slice();
  const rows = rest.length / (3 * cols);
  const centers = Array.from({ length: rows }, (_, j) =>
    vertex(rest, j * cols).lerp(vertex(rest, (j + 1) * cols - 1), 0.5)
  );
  const frames = centers.map((c, j) => {
    const axis = centers[Math.min(rows - 1, j + 1)]
      .clone()
      .sub(centers[Math.max(0, j - 1)])
      .normalize();
    const t = j / (rows - 1);
    return { axis, c, t };
  });
  return { mesh, label, kind, rest, rows, frames, id };
}
// Apply a local angular perturbation about the transported axis. Its
// envelope goes to zero near the root, so there is no scalp detachment.
function vary(lock, current, delta) {
  const next = current.slice(),
    { step, center, width, dx, dz, roll, spread } = delta;
  const q = new T.Quaternion(),
    v = new V();
  for (let j = 0; j < lock.rows; j++) {
    const { axis, t } = lock.frames[j];
    const c = vertex(current, j * cols).lerp(vertex(current, (j + 1) * cols - 1), 0.5);
    const root = lock.kind === "waves" ? 0.4 + 0.6 * smoothstep(226 - c.y, 252, 380) : 1;
    const f =
      step * root * smoothstep(t, 0.08, 0.36) * Math.exp(-0.5 * ((t - center) / width) ** 2);
    q.setFromAxisAngle(axis, f * roll);
    for (let k = 0; k < cols; k++) {
      const a = 3 * (j * cols + k);
      v.fromArray(current, a)
        .sub(c)
        .multiplyScalar(1 + f * spread)
        .applyQuaternion(q)
        .add(c);
      v.x += dx * f;
      v.z += dz * f;
      v.toArray(next, a);
    }
  }
  return next;
}
// Approximate separation between nearby cross sections in horizontal
// slices. Test the projected width segment, not just its centre. The
// optional separation term is independent of visibility and layer order.
function slices(a) {
  const out = [];
  for (let j = 1; j < a.length / (cols * 3); j++) {
    const i = 3 * (j * cols + 6),
      h = 226 - a[i + 1],
      prev = 226 - a[i + 1 - cols * 3];
    if (h <= prev || h < 330) continue;
    for (let k = Math.max(11, Math.ceil(prev / 30)); k * 30 < h; k++) {
      const f = (k * 30 - prev) / (h - prev);
      const at = (offset) => a[i + offset] * f + a[i + offset - cols * 3] * (1 - f);
      out[k] = [at(-15), at(-13), at(15), at(17)];
    }
  }
  return out;
}
function pointLine(x, z, [x1, z1, x2, z2]) {
  const dx = x2 - x1,
    dz = z2 - z1;
  const t = Math.min(1, Math.max(0, ((x - x1) * dx + (z - z1) * dz) / (dx * dx + dz * dz + 0.001)));
  return (x - x1 - t * dx) ** 2 + (z - z1 - t * dz) ** 2;
}
function side(a, x, z) {
  return (a[2] - a[0]) * (z - a[1]) - (a[3] - a[1]) * (x - a[0]);
}
function proximity(a, b) {
  const [x, z, u, v] = a,
    [X, Z, U, V] = b;
  if (side(a, X, Z) * side(a, U, V) < 0 && side(b, x, z) * side(b, u, v) < 0) return 1;
  const d = Math.min(
    pointLine(x, z, b),
    pointLine(u, v, b),
    pointLine(X, Z, a),
    pointLine(U, V, a)
  );
  return Math.max(0, 1 - d / 36);
}
function collision(a, others, skip) {
  let cost = 0;
  for (let i = 0; i < others.length; i++) {
    if (i === skip) continue;
    const b = others[i];
    for (let k = 11; k < a.length; k++) if (a[k] && b[k]) cost += proximity(a[k], b[k]);
  }
  return cost;
}
// Additional centreline priors from the visible hook and shoulder curls.
// The side reference places the curl through the fitted collar. Stop at
// a conservative front surface estimated on the dressed bind pose.
function guided(lock) {
  const arr = lock.rest.slice();
  const main = lock.id === 7;
  for (let j = 0; j < lock.rows; j++) {
    const { t, c } = lock.frames[j];
    for (let k = 0; k < cols; k++) {
      const i = 3 * (j * cols + k);
      if (lock.kind === "tuft") {
        arr[i + 1] -= 0.25 * Math.max(0, c.y - 237) + 23 * smoothstep(t, 0.72, 1);
        arr[i + 2] += c.x * 0.35 + 26;
      } else if (lock.kind === "curl") {
        const f = smoothstep(t, 0.14, 0.64);
        arr[i + 2] -= (main ? 49 : 20) * f;
        if (main) {
          arr[i] -= Math.sign(c.x) * 10 * f;
          arr[i + 1] += 13 * smoothstep(t, 0.87, 1);
        }
      }
    }
  }
  return arr;
}
function guard(lock, p) {
  if (lock.kind !== "curl") return;
  // Keep each row continuous, using the largest required separation and
  // smoothing the translations across neighbouring rows.
  const offsets = [];
  for (let j = 0; j < lock.rows; j++) {
    let d = 0;
    for (let k = 0; k < cols; k++) {
      const i = 3 * (j * cols + k);
      const h = 226 - p[i + 1];
      const z =
        (120 + 20 * smoothstep(h, 480, 525) + 18 * (1 - smoothstep(Math.abs(p[i]), 80, 115))) *
        smoothstep(h, 388, 481);
      if (h > 390) d = Math.max(d, z + 5 - p[i + 2]);
    }
    offsets.push(d);
  }
  for (let pass = 0; pass < 6; pass++) {
    const old = offsets.slice();
    for (let j = 1; j < lock.rows - 1; j++)
      offsets[j] = Math.max(old[j], (old[j - 1] + old[j + 1]) * 0.5);
  }
  for (let j = 0; j < lock.rows; j++)
    for (let k = 0; k < cols; k++) p[3 * (j * cols + k) + 2] += offsets[j];
}

function regularity(lock, a) {
  let total = 0;
  const stride = 3 * cols,
    short = lock.kind === "face";
  for (let j = 0; j < lock.rows; j++) {
    const i = j * stride;
    // Keep width changes bounded, and penalize creases and displacement.
    const p = lock.prior || lock.rest;
    for (const k of [0, 18, 36]) {
      for (let d = 0; d < 3; d++) {
        const l = i + k + d,
          r = a[l] - p[l];
        total += r * r;
        if (j > 0 && j < lock.rows - 1)
          total += 6 * (a[l + stride] + a[l - stride] - 2 * a[l]) ** 2;
      }
    }
  }
  return (total / (3 * lock.rows)) * (short ? 0.67 : 0.095);
}
// Static head/hat geometry, dynamic strips. Use a coarser tessellation
// only for proposals, and measure each checkpoint on the full triangles.
function pack(fixed, locks, coarse) {
  const verts = [],
    indices = [];
  for (const { mesh, label } of fixed) {
    const scale = mesh.parent.scale,
      offsetY = mesh.parent.position.y;
    const geo = mesh.geometry,
      arr = geo.attributes.position.array,
      offset = verts.length / 4;
    for (let i = 0; i < arr.length; i += 3)
      verts.push(arr[i] * scale.x, arr[i + 1] * scale.y + offsetY, arr[i + 2] * scale.z, label);
    for (const v of geo.index.array) indices.push(offset + v);
  }
  const updates = locks.map(({ rows, label: group, tag = 0, mesh, surface }) => {
    const label = group + 16 * tag;
    const { scale, position } = mesh.parent;
    const step = coarse ? 3 : 1,
      offset = verts.length;
    if (!coarse && surface) {
      for (const v of surface.geometry.index.array) indices.push(offset / 4 + v);
      for (let i = 0; i < surface.geometry.attributes.position.count; i++)
        verts.push(0, 0, 0, label);
      return (buffer, arr) => {
        const q = surface.trial(arr);
        for (let n = offset, j = 0; j < q.length; n += 4, j += 3) {
          buffer[n] = q[j] * scale.x;
          buffer[n + 1] = q[j + 1] * scale.y + position.y;
          buffer[n + 2] = q[j + 2] * scale.z;
        }
      };
    }
    const low = surface?.coarse();
    const ids = low?.ids ?? [];
    if (low) {
      for (const v of low.index) indices.push(offset / 4 + v);
      for (let i = 0; i < ids.length; i++) verts.push(0, 0, 0, label);
    } else
      for (let j = 0; j < rows - 1 + step; j += step) {
        const row = Math.min(rows - 1, j);
        for (let k = 0; k < cols; k += step) {
          const n = verts.length / 4,
            m = 1 + 12 / step;
          if (j && k) indices.push(n - m - 1, n - 1, n, n - m - 1, n, n - m);
          verts.push(0, 0, 0, label);
          ids.push(3 * (row * cols + k));
        }
        if (row === rows - 1) break;
      }
    return (buffer, arr) => {
      if (surface) arr = surface.trial(arr);
      let n = offset;
      for (const id of ids) {
        buffer[n] = arr[id] * scale.x;
        buffer[n + 1] = arr[id + 1] * scale.y + position.y;
        buffer[n + 2] = arr[id + 2] * scale.z;
        n += 4;
      }
    };
  });
  const buffer = new Float32Array(verts);
  function sync(pose) {
    updates.forEach((update, i) => update(buffer, pose[i]));
  }
  return { buffer, sync, updates, index: new Uint32Array(indices) };
}
export function capture(session, cards, groups, skin, settings) {
  const pieces = session.pieces.filter((p) => settings || p.id >= 3);
  const sources = [...pieces, ...cards];
  const locks = sources.map((p) =>
    strand(
      p.mesh,
      p.name ? 3 : p.id < 3 ? 1 : p.id >= 7 ? 2 : 3,
      p.name || (p.id < 7 ? "face" : "curl"),
      p.id
    )
  );
  const fixed = [
    ...skin.map((mesh) => ({ mesh, label: 0 })),
    { mesh: groups.crown.children[0], label: 3 },
    ...(settings ? [] : session.locks.map(({ mesh }) => ({ mesh, label: 1 }))),
  ];
  const original = locks.map((l) => l.rest);
  const rigs = settings
    ? locks.map((l, i) => pattern(l, sources[i], settings, session.depth, i))
    : null;
  // Depth-tested layer identifiers are independent of visibility in the inspector.
  if (rigs)
    rigs.forEach(({ layer, arc, sideSweep, side }, i) => {
      const label = arc
        ? { ear: 7, shoulder: 8, outer: 9, back: 10, trail: 11 }[arc]
        : { temple: 4, shield: 5, curtain: 6 }[layer];
      if (label) locks[i].label = sideSweep ? sweepLabels[side > 0 ? 2 : 4] : label;
      locks[i].tag = lockTag(locks[i], side);
      locks[i].surface = leafSurface(locks[i], rigs[i], settings);
    });
  const baseline = rigs ? rigs.map((r) => sweep(r, zero())) : original;
  // Keep the original cage for the editor. Only rebuilt ends use a
  // higher resolution surface. Switching checkpoints restores both.
  function topology(pose) {
    let key = "";
    locks.forEach((lock, i) => {
      if (pose[i].length > lock.rest.length) {
        if (!lock.tip) {
          lock.standard = lock.surface;
          lock.tip = expandedTip(lock, rigs[i], settings);
        }
        lock.surface = lock.tip.surface;
        key += i + ",";
      } else if (lock.tip) lock.surface = lock.standard;
    });
    return key;
  }
  function apply(pose) {
    topology(pose);
    locks.forEach(({ mesh, surface, tip }, i) => {
      surface?.invalidate();
      const g = mesh.geometry,
        p = g.attributes.position;
      if (pose[i].length > p.array.length) tip.set(pose[i], p.array);
      else p.array.set(pose[i]);
      p.needsUpdate = true;
      g.computeVertexNormals();
      if (rigs) updateFlow(g, locks[i].rows - 1);
      g.computeBoundingSphere();
    });
  }
  return {
    locks,
    fixed,
    original,
    rigs,
    baseline,
    apply,
    topology,
    depth: session.depth,
    field: settings?.field,
    joint: settings?.joint,
    reviewer(image, holdout) {
      return reviewer(this, image, holdout);
    },
  };
}
// Evaluate clearance without moving a vertex or changing a section width.
// Quantize the expensive mesh depth lookup to the nearest two model units.
function clearanceCost(depth, field) {
  const cache = new Map();
  return (lock, p) => {
    let points = p;
    if (field && lock.surface && lock.kind !== "face" && lock.kind !== "tuft") {
      points = lock.surface.trial(p);
    }
    const contact = Math.max(0, intrusion(lock, points, field) + 4);
    // An actual garment penetration must not buy a better silhouette.
    // Keep the soft four-unit margin for poses outside the garment.
    if (contact > 4) return 1e6 + 100 * contact ** 2;
    if (lock.kind !== "face" && lock.kind !== "curl") return 12 * contact ** 2;
    const { scale, position } = lock.mesh.parent;
    let worst = contact;
    for (let row = 0; row < lock.rows; row++) {
      for (let col = 0; col < cols; col += 3) {
        const i = 3 * (cols * row + col);
        const x = Math.round((p[i] * scale.x) / 2) * 2,
          y = Math.round((p[i + 1] * scale.y + position.y) / 2) * 2;
        if (lock.kind === "curl" && !field && y < -150) {
          const h = 226 - p[i + 1];
          if (h > 390)
            worst = Math.max(
              worst,
              (120 + 20 * smoothstep(h, 480, 525)) * smoothstep(h, 388, 481) - p[i + 2]
            );
        } else if (y < 126 && y > -176 && Math.abs(x) < 136) {
          const key = x + 1024 * y;
          if (!cache.has(key)) cache.set(key, depth(x, y));
          worst = Math.max(worst, cache.get(key) + 3 - p[i + 2] * scale.z);
        }
      }
    }
    return 8 * worst * worst;
  };
}

// Compare real horizontal slices of the three tilted ribbons. Row
// indices don't line up in space once the roots have different tilts.
function fringeSections(p, last = 252, side = 0) {
  const out = [];
  for (let edge = 0; edge < 2; edge++) {
    const stride = 3 * cols;
    let i = edge * (cols - 1) * 3;
    for (let h = 12; h <= last; h += 6) {
      const y = 226 - h;
      while (i + stride < p.length && p[i + stride + 1] > y) i += stride;
      if (i + stride >= p.length || p[i + 1] < y) continue;
      const f = (y - p[i + 1]) / (p[i + stride + 1] - p[i + 1]);
      const x = p[i] + f * (p[i + stride] - p[i]),
        z = p[i + 2] + f * (p[i + stride + 2] - p[i + 2]);
      if (side) (out[h] ??= []).push(z, side * x);
      else (out[h] ??= []).push(x, z);
    }
  }
  return out;
}
// Pairwise occlusion, independent of the optional general separation cost.
// Compare both ends of the shared interval on equal-height cuts, so the
// visible edge cannot dive through a lower sheet to gain silhouette area.
function layerOrder(locks, rigs, pose) {
  const pairs = [];
  const find = (kind, id) => locks.findIndex((l) => l.kind === kind && l.id === id);
  for (const [id, side] of [
    [3, -1],
    [4, 1],
  ]) {
    const base = find("face", id);
    const upper = [5, 6].map((n) =>
      locks.findIndex((l, i) => l.kind === "face" && l.id === n && rigs[i].side === side)
    );
    pairs.push(
      [upper[0], base, 36, 210, 1, 0],
      [upper[1], find("waves", side < 0 ? 5 : 16), 48, 265, 1, side]
    );
  }
  for (const id of [7, 17, 18]) pairs.push([find("waves", 6), find("waves", id), 60, 384, -1, 0]);
  // These arcs must cross at different depths. Only score their
  // ordering where their silhouettes intersect. Do not attract them.
  for (const side of [-1, 1]) {
    const arc = (name) => rigs.findIndex((r) => r.arc === name && r.side === side);
    pairs.push([arc("outer"), arc("shoulder"), 396, 528, 1, 0, true]);
    pairs.push([arc("ear"), arc("shoulder"), 240, 384, -side, 0, true]);
  }
  const byView = [new WeakMap(), new WeakMap(), new WeakMap()];
  function sections(p, side) {
    const cache = byView[side + 1];
    if (!cache.has(p)) cache.set(p, fringeSections(p, 528, side));
    return cache.get(p);
  }
  const right = (s) => Math.max(s[0], s[2]),
    left = (s) => Math.min(s[0], s[2]);
  const depth = (s, x) => s[1] + ((x - s[0]) * (s[3] - s[1])) / (s[2] - s[0]);
  return (index, proposal) => {
    let error = 0,
      cuts = 0,
      reversed = 0;
    for (const [a, b, start, end, sign, side, crossing] of pairs) {
      if (index != null && a !== index && b !== index) continue;
      const outer = sections(index === a ? proposal : pose[a], side),
        under = sections(index === b ? proposal : pose[b], side);
      for (let h = start; h <= end; h += 6) {
        const p = outer[h],
          q = under[h];
        if (p?.length !== 4 || q?.length !== 4) continue;
        const l = Math.max(left(p), left(q)),
          r = Math.min(right(p), right(q));
        if (!crossing && !side && h < end - 18) error += 0.4 * Math.max(0, 6 - (r - l)) ** 2;
        if (r - l < 1) continue;
        const gap = (x) => sign * (depth(p, x) - depth(q, x));
        const clearance = Math.min(gap(l), gap(r));
        cuts++;
        if (clearance < 0) {
          reversed++;
          // A visible reversal at a crossing must not buy a few
          // silhouette pixels, even at the edge of a wide ringlet.
          error += 180;
        }
        if (crossing) error += 0.8 * Math.max(0, 12 - clearance) ** 2;
        error += 0.55 * Math.max(0, 3 - clearance) ** 2 + 12 * Math.max(0, 1 - clearance) ** 2;
      }
    }
    return { error, cuts, reversed };
  };
}
function fringeCost(strips) {
  let cost = 0;
  const z = (s, x) => s[1] + ((x - s[0]) * (s[3] - s[1])) / (s[2] - s[0]);
  const main = strips[1];
  for (let h = 12; h <= 252; h += 6) {
    const a = main[h];
    if (!a || a.length !== 4 || a[2] <= a[0]) continue;
    for (const id of [0, 2]) {
      const b = strips[id][h];
      if (!b || b.length !== 4 || b[2] <= b[0]) continue;
      // Keep the central layer in front at both ends of their overlap.
      const lo = Math.max(a[0], b[0]),
        hi = Math.min(a[2], b[2]);
      if (hi > lo) {
        const err = Math.max(0, 1.5 + z(b, lo) - z(a, lo), 1.5 + z(b, hi) - z(a, hi));
        cost += 0.7 * err * err;
      }
      // A thin edge is visible as a line in profile. Discourage layers
      // separating into disconnected slivers, also above the brow.
      const gap = Math.min(a[1], a[3]) - Math.max(b[1], b[3]);
      cost += 0.44 * Math.max(0, gap) ** 2;
      if (h >= 100 && h <= 222) cost += 0.24 * Math.max(0, 14 - Math.abs(b[3] - b[1])) ** 2;
    }
    if (h >= 100 && h <= 222) cost += 0.18 * Math.max(0, 15 - Math.abs(a[3] - a[1])) ** 2;
  }
  return cost;
}
// Limit folds on both edges as well as along the centre. A smooth
// centreline alone can hide a reversal on the inside of a tight bend.
function foldCost(lock, p, coil) {
  const limit = lock.kind === "curl" ? 18 : lock.kind === "face" ? 7 : 34,
    stride = cols * 3;
  let cost = 0;
  const n = new V(),
    last = new V(),
    chord = new V(),
    along = new V();
  for (const k of [0, 6, 12]) {
    for (let j = 0; j < lock.rows - 1; j++) {
      const row = j * stride,
        i = row + k * 3;
      chord.fromArray(p, row + stride - 3).sub(n.fromArray(p, row));
      along.fromArray(p, i + stride).sub(n.fromArray(p, i));
      n.crossVectors(chord, along).normalize();
      if (j)
        cost +=
          Math.max(0, (Math.acos(T.MathUtils.clamp(n.dot(last), -1, 1)) * 180) / Math.PI - limit) **
          2;
      last.copy(n);
    }
  }
  if (coil) {
    // Penalize edgewise curvature in the local sheet, independently
    // of the silhouette. A geodesic on a cylinder bends along its normal.
    const before = new V(),
      after = new V(),
      w = new V(),
      mid = new V();
    for (let j = 1; j < lock.rows - 1; j++) {
      const i = j * stride + 18;
      if (226 - p[i + 1] < 200) continue;
      mid.fromArray(p, i);
      before
        .fromArray(p, i - stride)
        .sub(mid)
        .normalize();
      after
        .fromArray(p, i + stride)
        .sub(mid)
        .normalize();
      w.fromArray(p, i + 3)
        .sub(chord.fromArray(p, i - 3))
        .normalize();
      cost += 1100 * before.add(after).dot(w) ** 2;
    }
  }
  return cost;
}
// Late detail changes can affect the frontmost label of an unchanged
// neighbour. Re-render the complete thickened mesh for every comparison.
function reviewer(model, image, holdout) {
  const { locks, rigs, fixed, field } = model;
  let key = model.topology(model.original);
  let full = pack(fixed, locks, false);
  const gpu = sixEvaluator(image, full.index, true, model.fitPieces);
  const pose = [];
  const order = layerOrder(locks, rigs, pose),
    cuts = sectionIndex(locks, rigs, pose);
  const cache = new WeakMap();
  return (next, canvas) => {
    const nextKey = model.topology(next);
    if (key !== nextKey) {
      key = nextKey;
      full = pack(fixed, locks, false);
      gpu.setIndex(full.index);
      pose.length = 0;
    }
    let penetration = 0;
    next.forEach((p, i) => {
      const l = locks[i];
      if (pose[i] !== p) {
        pose[i] = p;
        full.updates[i](full.buffer, p);
      }
      if (!cache.has(p)) {
        const contact = field ? intrusion(l, l.surface?.trial(p) ?? p, field) : 0;
        cache.set(p, { contact, section: slices(p) });
      }
      penetration = Math.max(penetration, cache.get(p).contact);
    });
    const sections = pose.map((p) => cache.get(p).section);
    const overlaps = sections.reduce((s, v, i) => s + collision(v, sections, i), 0) / 2;
    return {
      ...score(gpu.evaluate([full.buffer], canvas)[0], holdout, true),
      intrusion: field ? penetration : null,
      overlaps,
      layers: order(),
      rear: cuts(),
    };
  };
}
export async function optimize(model, image, canvas, progress, active, holdout, seed = 7103) {
  const { locks, fixed, baseline, depth, rigs } = model,
    coeffs = rigs?.map(zero),
    pose = baseline.slice();
  const separation = model.separation ?? 8;
  const clearance = clearanceCost(depth, model.field);
  const fringe = [];
  if (rigs)
    locks.forEach((l, i) => {
      if (l.label === 1) fringe[l.id] = fringeSections(pose[i]);
    });
  const cuts = rigs ? sectionIndex(locks, rigs, pose) : null;
  const rear = model.joint ? rearSolver(locks, rigs, pose) : null;
  let jointTrials = 0,
    accepted = 0;
  const order = rigs ? layerOrder(locks, rigs, pose) : null;
  const prior = (i, p, c) =>
    c
      ? restraint(c, rigs[i].coil) +
        (rigs[i].rear?.enabled
          ? c.slice(10, 14).reduce((s, v) => s + (rigs[i].rear.outer ? 32 : 11) * v * v, 0)
          : 0) +
        clearance(locks[i], p) +
        foldCost(locks[i], p, rigs[i].coil)
      : regularity(locks[i], p);
  const coarse = pack(fixed, locks, true),
    full = pack(fixed, locks, false);
  const gpu = sixEvaluator(image, full.index, !!rigs, model.fitPieces);
  const evaluate = (v) => score(v, holdout, !!rigs);
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const signed = () => random() * 2 - 1;
  const sections = pose.map(slices);
  const buffers = Array.from({ length: 8 }, () => coarse.buffer.slice());
  let trials = 0;
  function report(round) {
    gpu.setIndex(full.index);
    full.sync(pose);
    const result = evaluate(gpu.evaluate([full.buffer], canvas)[0]);
    const overlaps = sections.reduce((s, v, i) => s + collision(v, sections, i), 0) / 2;
    const layers = order?.();
    const diagnostic = cuts?.();
    progress({
      rear: rigs ? { ...diagnostic, jointTrials, accepted } : null,
      layers,
      round,
      pose: pose.slice(),
      coeffs: coeffs?.slice(),
      ...result,
      overlaps,
      intrusion: model.field
        ? Math.max(
            0,
            ...locks.map((l, i) => intrusion(l, l.surface?.trial(pose[i]) ?? pose[i], model.field))
          )
        : null,
      cost:
        result.loss +
        (rear ? rear.cost() + diagnostic.loss : 0) +
        (layers?.error || 0) +
        separation * overlaps +
        (rigs ? fringeCost(fringe) : 0) +
        (coeffs?.reduce((s, c, i) => s + prior(i, pose[i], c), 0) || 0),
      trials,
      device: gpu.device,
    });
  }
  report(0);
  if (!rigs)
    locks.forEach((lock, i) => {
      pose[i] = lock.prior = guided(lock);
      guard(lock, pose[i]);
      sections[i] = slices(pose[i]);
    });
  for (const [r, scale] of [1, 0.82, 0.62, 0.42, 0.28, 0.17].entries()) {
    gpu.setIndex(coarse.index);
    coarse.sync(pose);
    let best = evaluate(gpu.evaluate([coarse.buffer])[0]);
    for (let i = 0; i < locks.length; i++) {
      if (!active()) return;
      const lock = locks[i],
        face = lock.kind === "face",
        tuft = lock.kind === "tuft";
      const central = rigs && lock.label === 1;
      const base =
        prior(i, pose[i], coeffs?.[i]) +
        (rear?.cost(i) || 0) +
        (order?.(i, pose[i]).error || 0) +
        (separation ? separation * collision(sections[i], sections, i) : 0) +
        (central ? fringeCost(fringe) : 0);
      const candidates = [];
      function enqueue(raw, coeff) {
        const slice = slices(raw);
        let penalty =
          prior(i, raw, coeff) +
          (order?.(i, raw).error || 0) +
          (separation ? separation * collision(slice, sections, i) : 0);
        if (rear && rigs[i].rear) {
          const saved = pose[i];
          pose[i] = raw;
          penalty += rear.cost(i);
          pose[i] = saved;
        }
        if (central) {
          const strips = fringe.slice();
          strips[lock.id] = fringeSections(raw);
          penalty += fringeCost(strips);
        }
        const buffer = buffers[candidates.length];
        buffer.set(coarse.buffer);
        coarse.updates[i](buffer, raw);
        candidates.push({ raw, slice, penalty, coeff });
      }
      for (let j = 0; j < 4; j++) {
        if (rigs) {
          for (const sign of [-1, 1]) {
            const coeff = propose(rigs[i], coeffs[i], r, j, sign * scale);
            enqueue(sweep(rigs[i], coeff), coeff);
          }
          continue;
        }
        const center = face || tuft ? 0.38 + 0.56 * random() : 0.18 + 0.78 * random(),
          width = 0.13 + random() * 0.26;
        const roll = signed() * (face ? 0.12 : tuft ? 0.24 : 0.72);
        const dx = j === 0 ? 0 : signed() * (face ? 4 : tuft ? 8 : 23),
          dz = j === 0 ? 0 : signed() * (face ? 4 : tuft ? 10 : 21);
        const spread = j < 2 ? 0 : signed() * (face ? 0.08 : 0.14);
        for (const sign of [-1, 1]) {
          const raw = vary(lock, pose[i], {
            step: sign * scale,
            center,
            width,
            dx,
            dz,
            roll,
            spread,
          });
          guard(lock, raw);
          if (face && lock.id < 5) {
            const { scale, position } = lock.mesh.parent;
            for (let a = 0; a < raw.length; a += 3) {
              const z = depth(raw[a] * scale.x, raw[a + 1] * scale.y + position.y);
              raw[a + 2] = Math.max(raw[a + 2], (z + 2) / scale.z);
            }
          }
          enqueue(raw);
        }
      }
      const results = gpu.evaluate(buffers).map(evaluate);
      trials += results.length;
      let cost = best.loss + base;
      results.forEach((v, j) => {
        const item = candidates[j];
        if (v.loss + item.penalty >= cost) return;
        cost = v.loss + item.penalty;
        best = v;
        pose[i] = item.raw;
        if (rigs) coeffs[i] = item.coeff;
        sections[i] = item.slice;
        coarse.updates[i](coarse.buffer, item.raw);
      });
      if (central) fringe[lock.id] = fringeSections(pose[i]);
      if (i % 4 === 3) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    // Joint candidates share one GPU buffer and one acceptance decision.
    // Use the fast radial depth test first, then add measured contacts.
    // Finish with three targeted passes over residual visible crossings.
    if (rear) {
      for (let pass = 0; pass < (r === 5 ? 4 : 1); pass++) {
        const proposals = rear.pairs(r >= 2 ? cuts() : null, pass);
        for (const [batch, pair] of proposals.entries()) {
          if (batch % 3 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
          if (!active()) return;
          const { i, j } = pair;
          const a = pose[i],
            b = pose[j],
            left = sections[i],
            right = sections[j];
          const local = (ci, cj) => {
            let close = 0;
            if (separation) {
              close =
                collision(sections[i], sections, i) +
                collision(sections[j], sections, j) -
                collision(sections[i], [sections[j]], -1);
            }
            return (
              prior(i, pose[i], ci) +
              prior(j, pose[j], cj) +
              rear.cost(i, j) +
              (r >= 2 ? cuts(i, j).loss * (pass ? 2 : 1) : 0) +
              order().error +
              separation * close
            );
          };
          let cost = best.loss + local(coeffs[i], coeffs[j]);
          const group = jointSteps(
            pair,
            rigs,
            coeffs,
            r + pass,
            pass ? [0, 1, 0.56, 0.23][pass] : Math.max(scale, 0.36)
          ).map(([ci, cj], k) => {
            const x = (pose[i] = sweep(rigs[i], ci)),
              y = (pose[j] = sweep(rigs[j], cj));
            const sx = (sections[i] = slices(x)),
              sy = (sections[j] = slices(y));
            const buffer = buffers[k];
            buffer.set(coarse.buffer);
            coarse.updates[i](buffer, x);
            coarse.updates[j](buffer, y);
            return { x, y, sx, sy, ci, cj, penalty: local(ci, cj) };
          });
          pose[i] = a;
          pose[j] = b;
          sections[i] = left;
          sections[j] = right;
          const scores = gpu.evaluate(buffers).map(evaluate);
          trials += scores.length;
          jointTrials += scores.length;
          let pick = -1;
          scores.forEach((v, k) => {
            const total = v.loss + group[k].penalty;
            if (total < cost) {
              pick = k;
              cost = total;
            }
          });
          if (pick >= 0) {
            const { x, y, sx, sy, ci, cj } = group[pick];
            pose[i] = x;
            pose[j] = y;
            sections[i] = sx;
            sections[j] = sy;
            coeffs[i] = ci;
            coeffs[j] = cj;
            best = scores[pick];
            coarse.updates[i](coarse.buffer, x);
            coarse.updates[j](coarse.buffer, y);
            accepted++;
          }
        }
      }
    }
    if (!active()) return;
    report(r + 1);
  }
}
