import * as T from "three";
const V = T.Vector3,
  Q = T.Quaternion,
  M = T.Matrix4;
const { clamp, smoothstep } = T.MathUtils;
const dir = (a, b) => b.clone().sub(a).normalize();

// Use both the line of the fingers and the transverse knuckle axis.
// Aligning just the middle finger leaves an arbitrary palm roll.
export function palmFrame(wrist, middle, index, little) {
  const x = dir(wrist, middle),
    z = x.clone().cross(dir(little, index)).normalize();
  return new Q().setFromRotationMatrix(new M().makeBasis(x, z.clone().cross(x), z));
}

function bindHand(a, joints, binding) {
  function base(key) {
    const [x, y, z] = binding.bones.find((b) => b.id === a.name + key).origin;
    return joints.at(a.s * x, y, z);
  }
  const middle = base("中指１"),
    index = base("人指１");
  const rest = palmFrame(a.wrist, middle, index, base("小指１"));
  const across = new V(0, 1, 0).applyQuaternion(rest);
  const knuckle = middle.clone().lerp(index, 0.45).sub(a.wrist);
  // Both skinning paths conjugate finger rotations by the arm-lowering
  // basis. Express the hinge axis in that input space.
  const axis = across.clone().applyAxisAngle(new V(0, 0, 1), (a.s * 39 * Math.PI) / 180);
  const thumb = dir(base("親指０"), base("親指１"));
  const thumbGoal = new V(0.95, a.s > 0 ? 0.54 : 1, a.s > 0 ? 0.47 : -0.2)
    .normalize()
    .applyQuaternion(rest);
  const roll = new Q().setFromAxisAngle(new V(0, 0, 1), (a.s * 39 * Math.PI) / 180);
  const opposition = new Q()
    .setFromUnitVectors(thumb, thumbGoal)
    .premultiply(roll)
    .multiply(roll.clone().invert());
  function curl(q, weight) {
    const thumbKey = a.name + "親指０";
    q[thumbKey] = (q[thumbKey] ?? new Q()).clone().slerp(opposition, weight);
    for (const finger of ["人", "中", "薬", "小"])
      for (let i = 1; i <= 3; i++) {
        const id = a.name + finger + "指" + "０１２３"[i];
        const original = q[id] ?? new Q();
        const bend = original.angleTo(new Q());
        const extended = a.s > 0 && finger === "人";
        const limit = extended
          ? [0, 0.15, 0.33, 0.23]
          : a.s > 0
            ? [0, 0.95, 1.25, 0.86]
            : [0, 0.11, 0.19, 0.21];
        const angle = clamp(bend, 0.08, limit[i]);
        const target = new Q().setFromAxisAngle(axis, -a.s * angle);
        q[id] = original.clone().slerp(target, weight);
      }
  }
  return { rest: rest.invert(), knuckle, curl };
}

function place(rotation, from, to) {
  const m = new M().makeRotationFromQuaternion(rotation);
  return m.setPosition(to.clone().sub(from.clone().applyMatrix4(m)));
}

// Three links: rotate the clavicle about the sternum, project the wrist
// onto the reachable shell, and pick the elbow branch nearest the VMD.
function reach(a, l, target, palm, source, weight, sweep) {
  const oldMid = a.elbow.clone().applyMatrix4(l.humerus);
  const oldEnd = a.wrist.clone().applyMatrix4(l.forearm);
  const span = a.arm.clone().sub(a.collar);
  const desired = span.clone().applyQuaternion(source.collar);
  const u = a.arm.distanceTo(a.elbow),
    v = a.elbow.distanceTo(a.wrist);
  const toward = target.clone().sub(a.arm);
  const lift = smoothstep(toward.length(), u + v - 55, u + v);
  desired.addScaledVector(toward.normalize(), lift * 12);
  desired.z += a.s < 0 ? 3 : 2;
  const collar = new Q().setFromUnitVectors(span.normalize(), desired.normalize());
  collar.rotateTowards(new Q(), Math.max(0, collar.angleTo(new Q()) - 0.5));
  l.clavicle = new Q().slerp(collar, weight);
  const arm = a.arm.clone().sub(a.collar).applyQuaternion(l.clavicle).add(a.collar);
  const wrist = oldEnd.clone().lerp(target, weight),
    axis = wrist.clone().sub(arm);
  const d = clamp(axis.length(), Math.abs(u - v) + 1, u + v - 0.3);
  axis.normalize();
  wrist.copy(arm).addScaledVector(axis, d);
  const h = (u * u + d * d - v * v) / (2 * d);
  const pole = oldMid.clone().sub(arm);
  // Leave the supporting forearm in front of the bodice.
  if (a.s < 0) pole.z += weight * 24;
  // Bring the raised elbow inside the support hand's reach.
  else pole.x -= weight * 23;
  pole.addScaledVector(axis, -pole.dot(axis));
  if (pole.lengthSq() < 1e-8) {
    pole.set(a.s, 0, 0);
    if (Math.abs(axis.x) > 0.95) pole.set(0, -1, 0);
    pole.addScaledVector(axis, -pole.dot(axis));
  }
  pole.setLength(Math.sqrt(Math.max(0, u * u - h * h)));
  const mid = arm.clone().addScaledVector(axis, h).add(pole);
  const swing = (oldStart, oldTip, start, tip, m) =>
    new Q()
      .setFromUnitVectors(dir(oldStart, oldTip), dir(start, tip))
      .multiply(new Q().setFromRotationMatrix(m));
  l.humerus = place(swing(a.arm, oldMid, arm, mid, l.humerus), a.arm, arm);
  l.forearm = place(swing(oldMid, oldEnd, mid, wrist, l.forearm), a.elbow, mid);
  l.hand = place(new Q().setFromRotationMatrix(l.hand).slerp(palm, weight), a.wrist, wrist);
  l.sweep = sweep(a, l.humerus, l.forearm);
  return mid;
}

// Find the first contact along a separating normal. A small rounded
// neighbourhood bridges gaps between samples on the two triangle meshes.
function seat(goal, hand, surface, normal) {
  let move = -Infinity;
  // Both normals lie in YZ. Bucket on X and extend the tangent cap
  // smoothly so a vertex entering/leaving the contact does not snap.
  const bins = new Map();
  const depth = (p) => p.y * normal.y + p.z * normal.z;
  for (const v of surface) {
    const key = Math.floor(v.x / 24);
    if (!bins.has(key)) bins.set(key, { points: [], front: -Infinity });
    const bin = bins.get(key);
    bin.front = Math.max(bin.front, depth(v));
    bin.points.push(v);
  }
  const offset = depth(goal);
  for (const p of hand) {
    const x = p.x + goal.x,
      y = p.y + goal.y,
      z = p.z + goal.z;
    const key = Math.floor(x / 24);
    for (let k = key - 1; k <= key + 1; k++) {
      const bin = bins.get(k);
      if (!bin || bin.front - depth(p) - offset + 3.8 <= move) continue;
      for (const v of bin.points) {
        const dx = v.x - x,
          dy = v.y - y,
          dz = v.z - z;
        const d = dy * normal.y + dz * normal.z;
        if (d + 3.8 < move) continue;
        const across = dx * dx + dy * dy + dz * dz - d * d;
        move = Math.max(move, d + 3.8 - across / 8);
      }
    }
  }
  if (Number.isFinite(move)) goal.addScaledVector(normal, clamp(move, -60, 60));
}

export function bindThinking(root, joints, binding, fingers, inverse, sweep, native) {
  root.updateMatrixWorld(true);
  const mesh = (name) => root.getObjectByName(name);
  const positions = (name, matrix) => {
    const m = mesh(name),
      p = m.geometry.attributes.position;
    return Array.from({ length: p.count }, (_, i) => {
      const v = new V().fromBufferAttribute(p, i);
      return matrix ? v.applyMatrix4(matrix) : v.multiplyScalar(500);
    });
  };
  const face = positions("Face", inverse.clone().multiply(mesh("Face").matrixWorld));
  const chin = face.reduce((best, v) => (v.y < best.y ? v : best));
  const jaw = face.filter((v, i) => v.y < chin.y + 58 && v.z > 20 && i % 3 === 0);
  const palms = joints.sides.map((a) => bindHand(a, joints, binding));
  const [right, left] = joints.sides;
  const handPoints = [[], []];
  positions("VRoidHands").forEach((p, i) => handPoints[+(p.x > 0)].push({ p, i }));
  // The summer sleeve has 17 rings of 24 vertices per arm, ending above the elbow.
  const long =
    mesh("Sleeves")?.visible && mesh("Sleeves").geometry.attributes.position.count !== 2 * 17 * 24;
  const along = dir(left.arm, left.wrist);
  const patch = [];
  positions(long ? "Sleeves" : "VRoidBody").forEach((v, i) => {
    if (v.distanceTo(left.elbow) < 65)
      patch.push({ v, i, d: v.clone().sub(left.elbow).dot(along) });
  });
  const outward = new V(0, -0.2, 1).normalize(),
    below = new V(0, -1, 0);
  return (solved, original, contact, strength, gain, mode) => {
    const weight = contact.weight * strength * gain;
    if (!weight) return original;
    const { limbs, chest, head } = solved;
    const q = { ...original };
    for (const palm of palms) palm.curl(q, weight);
    fingers.update(q, strength);
    const orientations = palms.map((p, j) => {
      const aim = contact.sides[j].palm.clone();
      const desired = j ? new V(-0.5, 0.59, -0.64) : new V(0.95, 0.04, -0.09);
      const facing = j ? new V(0.65, 0.71, -0.08) : new V(0.05, 0.04, 1);
      const target = palmFrame(new V(), desired, facing, new V());
      return aim.slerp(target, j ? 0.64 : 0.82).multiply(p.rest);
    });
    const cloud = (j) =>
      handPoints[j].map(({ p, i }) => {
        const v = p.clone();
        fingers.skin(v, i);
        return v.sub(joints.sides[j].wrist).applyQuaternion(orientations[j]);
      });
    const local = chest.clone().invert().multiply(head);
    const chinGoal = chin
      .clone()
      .applyMatrix4(local)
      .add(new V(18, -6, 40))
      .sub(palms[1].knuckle.clone().applyQuaternion(orientations[1]));
    seat(
      chinGoal,
      cloud(1),
      jaw.map((v) => v.clone().applyMatrix4(local)),
      outward
    );
    const elbow = reach(left, limbs[1], chinGoal, orientations[1], contact.sides[1], weight, sweep);
    // Pull the gathered lace away from the curled little finger.
    limbs[1].gather = weight * 14;
    let surface;
    if (!long && mode === "native") {
      native.update(solved, q, strength);
      const entries = native.meshes.get("VRoidBody"),
        inv = chest.clone().invert();
      surface = patch.map(({ v, i }) => {
        const point = new V();
        native.skin(point, v, entries[i]);
        return point.applyMatrix4(inv);
      });
    } else {
      const { sweep: bend, humerus, forearm } = limbs[1];
      surface = patch.map(({ v, d }) =>
        bend ? bend(v.clone(), d) : v.clone().applyMatrix4(d > 0 ? forearm : humerus)
      );
    }
    const support = elbow
      .clone()
      .add(new V(-21, -20, 8))
      .sub(palms[0].knuckle.clone().applyQuaternion(orientations[0]));
    support.z = Math.max(112, support.z);
    seat(support, cloud(0), surface, below);
    reach(right, limbs[0], support, orientations[0], contact.sides[0], weight, sweep);
    return q;
  };
}
