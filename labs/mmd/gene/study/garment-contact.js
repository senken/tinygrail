import { Vector3 as V, Quaternion as Q, Matrix4 as M, MathUtils } from "three";

const { clamp, smoothstep } = MathUtils;
const normals = Array.from(
  { length: 32 },
  (_, i) => new V(Math.cos((i * Math.PI) / 16), 0, Math.sin((i * Math.PI) / 16))
);
const step = 8;
// Only the summer pattern stops at ring 17 (two arms, 24 points per ring).
const shortSleeveVertices = 2 * 17 * 24;
// Cross sections in posed pattern coordinates. Construct after the skirt
// and apron have solved so a rising panel also participates in the IK.
function shell(root) {
  const meshes = ["Bodice", "Skirt", "Apron", "Sash"]
    .map((name) => root.getObjectByName(name))
    .filter((m) => m?.visible)
    .map((m) => m.geometry.attributes.position);
  const bands = Array.from({ length: 160 }, () => new Float32Array(normals.length));
  let low, high;
  function update() {
    for (const band of bands) band.fill(-Infinity);
    low = Infinity;
    high = -Infinity;
    for (const pos of meshes)
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i) * 500;
        if (y < 300) continue;
        const band = bands[Math.round(y / step)];
        if (!band) continue;
        low = Math.min(low, y);
        high = Math.max(high, y);
        const x = pos.getX(i) * 500,
          z = pos.getZ(i) * 500;
        for (let k = 0; k < normals.length; k++) {
          const n = normals[k],
            d = x * n.x + z * n.z;
          if (d > band[k]) band[k] = d;
        }
      }
  }
  function push(p, r, out) {
    if (p.y < low - r || p.y > high + r) return 0;
    const i = Math.round(p.y / step);
    const v = bands[i];
    if (i <= 0 || i >= bands.length - 1) return 0;
    let gap = -Infinity,
      index = 0;
    for (let k = 0; k < normals.length; k++) {
      const n = normals[k],
        d = n.dot(p) - Math.max(v[k], bands[i - 1][k], bands[i + 1][k]);
      if (d >= r) return 0;
      if (d > gap) {
        gap = d;
        index = k;
      }
    }
    const amount = r - gap;
    out.copy(normals[index]).multiplyScalar(amount);
    return amount;
  }
  return { update, push };
}

function rotate(mat, a, b, c, d) {
  const q = new Q().setFromUnitVectors(b.clone().sub(a).normalize(), d.clone().sub(c).normalize());
  const transform = new M()
    .makeRotationFromQuaternion(q)
    .setPosition(c.clone().sub(a.clone().applyQuaternion(q)));
  mat.premultiply(transform);
}

// Keep both bone lengths by projecting the elbow to the circle where
// the upper and lower arm spheres meet. The captured elbow is the pole.
function project(s, e, w, u, v) {
  const dir = w.clone().sub(s);
  const d = clamp(dir.length(), Math.abs(u - v) + 0.1, u + v - 0.05);
  if (dir.lengthSq() < 1e-10) dir.set(0, -1, 0);
  dir.normalize();
  w.copy(s).addScaledVector(dir, d);
  const h = (u * u - v * v + d * d) / (2 * d);
  e.sub(s).addScaledVector(dir, -e.dot(dir));
  if (e.lengthSq() < 1e-10)
    e.copy(Math.abs(dir.y) < 0.99 ? new V(0, 1, 0) : new V(1, 0, 0)).cross(dir);
  e.setLength(Math.sqrt(Math.max(0, u * u - h * h)))
    .add(s)
    .addScaledVector(dir, h);
}

export function garmentContact(root, joints, moving, sweep) {
  const field = shell(root);
  const waist = root.getObjectByName("Skirt")?.geometry.attributes.position.getY(0) * 500;
  const hands = moving.find((m) => m.hands);
  const sleeve = root.getObjectByName("Sleeves");
  const long = sleeve?.visible && sleeve.geometry.attributes.position.count > shortSleeveVertices;
  const pos = hands.g.attributes.position;
  const sides = joints.sides.map((a, j) => {
    const ids = [];
    for (let i = 0; i < pos.count; i++) if (hands.weights[i].side === j) ids.push(i);
    const axis = a.wrist.clone().sub(a.elbow).normalize();
    const groups = [[], [], []];
    const p = new V();
    for (const i of ids) {
      const d = p.fromBufferAttribute(pos, i).multiplyScalar(500).sub(a.wrist).dot(axis);
      groups[d < 25 ? 0 : d < 55 ? 1 : 2].push(i);
    }
    return { a, ids, axis, groups: groups.filter((g) => g.length) };
  });
  const tmp = new V(),
    shift = new V(),
    hit = new V(),
    point = new V();
  const axis = new V(),
    away = new V(),
    pair = new V();
  // The original finger rotations are local to the palm. Change only
  // wrist swing, preserving its twist, when IK moves the forearm.
  function bend(arm) {
    const dir = axis.subVectors(arm.w, arm.e).normalize();
    const angle = arm.palm.angleTo(dir);
    arm.turn.identity();
    if (angle > 1.2)
      arm.turn
        .setFromUnitVectors(arm.palm, dir)
        .normalize()
        .slerp(new Q(), 1.2 / angle);
  }
  function skinPoint(arm, id) {
    return point
      .fromBufferAttribute(pos, id)
      .multiplyScalar(500)
      .sub(arm.w0)
      .applyQuaternion(arm.turn)
      .add(arm.w);
  }
  // A point inside the other sleeve can escape on the wrong side.
  // Use the palm centre as a stable normal for deep contacts.
  function separate(arm, b, upper) {
    const { w, ids } = arm;
    const start = upper ? b.s : b.e,
      end = upper ? b.e : b.w;
    axis.subVectors(end, start);
    const length = axis.lengthSq();
    const near = clamp(tmp.subVectors(w, start).dot(axis) / length, 0, 1);
    if (tmp.copy(start).addScaledVector(axis, near).distanceToSquared(w) > 135 ** 2) return false;
    const center = shift
      .copy(arm.palm)
      .applyQuaternion(arm.turn)
      .multiplyScalar(42)
      .add(w)
      .sub(start);
    center.addScaledVector(axis, -clamp(center.dot(axis) / length, 0, 1)).normalize();
    let depth = 0,
      at = 0;
    for (const id of ids) {
      skinPoint(arm, id).sub(start);
      const t = clamp(point.dot(axis) / length, 0, 1);
      away.copy(point).addScaledVector(axis, -t);
      const r = upper ? 36 - 8 * t : long ? 31 + 12 * smoothstep(t, 0, 0.36) : 16;
      const d = away.length();
      if (d + depth >= r) continue;
      depth = r - d;
      at = t;
      pair
        .copy(away)
        .normalize()
        .lerp(center, 1 - smoothstep(d, 1, r * 0.85));
    }
    if (depth < 0.1) return false;
    pair.normalize().multiplyScalar(Math.min(15, depth));
    w.addScaledVector(pair, upper ? 1 : 0.8);
    if (upper) b.e.addScaledVector(pair, -0.6 * at);
    else {
      b.w.addScaledVector(pair, -0.65 * at);
      b.e.addScaledVector(pair, -0.65 * (1 - at));
    }
    return true;
  }
  // Track the same palm and distal finger clusters through the swing.
  // The final hard pass below still tests every skinned finger vertex.
  function probes(arms) {
    const result = [];
    for (const [j, arm] of arms.entries()) {
      bend(arm);
      for (const t of [0, 0.23, 0.46])
        result.push({ center: arm.w.clone().lerp(arm.e, t), radius: long ? (t ? 36 : 30) : 15 });
      for (const group of sides[j].groups) {
        const center = new V();
        for (const i of group) center.add(skinPoint(arm, i));
        center.multiplyScalar(1 / group.length);
        result.push({ center, radius: 15 });
      }
    }
    return result;
  }
  function adjust(solved, press) {
    field.update();
    const { chest, limbs } = solved,
      inv = chest.clone().invert();
    const arms = sides.map(({ a, ids }, j) => {
      const l = limbs[j];
      const start = a.arm.clone().applyMatrix4(l.humerus);
      const mid = a.elbow.clone().applyMatrix4(l.humerus);
      const end = a.wrist.clone().applyMatrix4(l.hand);
      const s = start.clone().applyMatrix4(chest),
        e = mid.clone().applyMatrix4(chest),
        w = end.clone().applyMatrix4(chest);
      const palm = a.wrist
        .clone()
        .sub(a.elbow)
        .transformDirection(l.hand)
        .transformDirection(chest);
      return {
        a,
        ids,
        l,
        start,
        mid,
        end,
        s,
        e,
        w,
        e0: e.clone(),
        w0: w.clone(),
        u: s.distanceTo(e),
        v: e.distanceTo(w),
        palm,
        turn: new Q(),
      };
    });
    let compliance;
    function solve(iterations) {
      for (let iter = 0; iter < iterations; iter++) {
        let moved = false;
        // Soft cuffs can flatten in a loaded patch. The final vertex
        // projection still keeps the lace outside the deformed surface.
        const ease = (p) => (compliance && long ? compliance(p) : 0);
        for (const [j, arm] of arms.entries()) {
          bend(arm);
          if (separate(arm, arms[1 - j], true)) moved = true;
          if (separate(arm, arms[1 - j], false)) moved = true;
          const { ids, e, w } = arm;
          let depth = field.push(w, long ? 30 - ease(w) : 13, hit);
          for (const id of ids) {
            skinPoint(arm, id);
            const d = field.push(point, 2.8, tmp);
            if (d > depth) {
              depth = d;
              hit.copy(tmp);
            }
          }
          if (depth > 0.15) {
            w.add(hit);
            moved = true;
          }
          for (let k = 0; k < 8; k++) {
            const t = k / 8;
            point.copy(e).lerp(w, t);
            const r = long ? 26 + 10 * smoothstep(t, 0.05, 0.5) - ease(point) : 15;
            if (field.push(point, r, tmp) < 0.2) continue;
            // A small displacement of the wrist releases the pole on
            // nearly straight arms, avoiding an abrupt elbow flip.
            e.addScaledVector(tmp, 0.85 * (1 - t));
            w.addScaledVector(tmp, 0.26 + 0.64 * t);
            moved = true;
          }
        }
        if (!moved) break;
        for (const { s, e, w, u, v } of arms) project(s, e, w, u, v);
      }
    }
    if (press) {
      // Predict the reachable contact for a deeply crossed arm. A raw
      // tracked hand can be on the opposite side of the torso. Retain
      // only the last compliant part of that approach for cloth loading.
      const predict = arms.some((arm) => arm.w.y < waist + 95);
      if (predict) {
        solve(3);
        for (const arm of arms) {
          arm.seed = arm.w.clone();
          arm.pole = arm.e.clone();
        }
        for (const { w, w0, e, e0 } of arms) {
          w.lerp(w0, Math.min(1, 24 / (w.distanceTo(w0) || 1)));
          e.lerp(e0, Math.min(1, 24 / (e.distanceTo(e0) || 1)));
        }
      }
      compliance = press(probes(arms), field.push);
      if (compliance) field.update();
      for (const arm of arms) {
        arm.w.copy(arm.w0);
        arm.e.copy(arm.e0);
      }
    }
    // Re-solve from the unmodified pose, so pressure can actually
    // reduce the arm correction rather than locking the prediction in.
    solve(14);
    // A small indentation can switch the nearest exit to the other
    // side of a crease. Keep the free-cloth approach in that case and
    // release it by at most the available contact travel before solving.
    let flipped = false;
    for (const arm of arms) {
      if (!compliance || !arm.seed || arm.w.distanceTo(arm.seed) < 32) continue;
      arm.w.copy(arm.seed).lerp(arm.w0, Math.min(1, 15 / (arm.seed.distanceTo(arm.w0) || 1)));
      arm.e.copy(arm.pole).lerp(arm.e0, Math.min(1, 15 / (arm.pole.distanceTo(arm.e0) || 1)));
      project(arm.s, arm.e, arm.w, arm.u, arm.v);
      flipped = true;
    }
    if (flipped) solve(14);
    let changed = false;
    for (const arm of arms) {
      const { a, l, start, mid, end, e, w, e0, w0, turn } = arm;
      bend(arm);
      if (turn.w === 1 && e.distanceToSquared(e0) + w.distanceToSquared(w0) < 0.001) continue;
      e.applyMatrix4(inv);
      w.applyMatrix4(inv);
      rotate(l.humerus, start, mid, start, e);
      rotate(l.forearm, mid, end, e, w);
      const q = new Q().setFromRotationMatrix(chest);
      const newPalm = q
        .clone()
        .invert()
        .multiply(turn)
        .multiply(q)
        .multiply(new Q().setFromRotationMatrix(l.hand));
      l.hand
        .makeRotationFromQuaternion(newPalm)
        .setPosition(tmp.copy(w).sub(point.copy(a.wrist).applyQuaternion(newPalm)));
      l.sweep = sweep(a, l.humerus, l.forearm);
      changed = true;
    }
    return changed;
  }
  // At a flexed wrist the lace must slide up the forearm. Measure how
  // far the actual skin extends back under the cuff, including the thumb.
  function cuffs(solved, playing) {
    if (!long) return;
    const p = sleeve.geometry.attributes.position;
    for (const [j, { a, axis, ids }] of sides.entries()) {
      const m = solved.chest.clone().multiply(solved.limbs[j].forearm);
      const wrist = a.wrist.clone().applyMatrix4(m),
        along = axis.clone().transformDirection(m);
      let gather = 0;
      for (const id of ids) {
        tmp.fromBufferAttribute(pos, id).multiplyScalar(500).sub(wrist);
        const d = tmp.dot(along);
        const radial = tmp.addScaledVector(along, -d).length();
        gather = Math.max(gather, (13 - d) * smoothstep(radial, 13, 17));
      }

      const start = (j * p.count) / 2;
      for (let i = start; i < start + p.count / 2; i++) {
        tmp.fromBufferAttribute(p, i).multiplyScalar(500).sub(wrist);
        const d = tmp.dot(along);
        if (d < -164) continue;
        const delta = -Math.min(gather, 48) * smoothstep(d, -118, -21);
        tmp.add(wrist).addScaledVector(along, delta);
        const pressure = field.push(tmp, 3, hit);
        if (pressure > 0)
          tmp.addScaledVector(hit, Math.min(1, 16 / pressure) * smoothstep(d, -164, -133));
        p.setXYZ(i, tmp.x * 0.002, tmp.y * 0.002, tmp.z * 0.002);
      }
    }
    p.needsUpdate = true;
    if (!playing || !sleeve.material.isMeshBasicMaterial) sleeve.geometry.computeVertexNormals();
    sleeve.geometry.computeBoundingSphere();
  }
  return { adjust, cuffs };
}
