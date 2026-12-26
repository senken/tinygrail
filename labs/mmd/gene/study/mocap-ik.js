import { pinSupport, reachTarget } from "./mocap-dynamics.js";
import { Vector3 as V, Vector4, Quaternion as Q, MathUtils } from "three";
import { aimHead } from "./mocap-head.js";
import { solveSpine, spinePose } from "./spine.js";
import { shoePoints } from "./mocap-support.js";

// Minimize sum(w |x - observed|² + lambda |x[i-1]-2x[i]+x[i+1]|²).
// The normal matrix is pentadiagonal. Factor its three lower diagonals
// once for all components, then substitute forward and backward in O(n).
function track(values, lambda, weights = values.map(() => 1)) {
  const n = values.length,
    d = weights.slice(),
    b = new Float64Array(n),
    c = new Float64Array(n);
  const x = values.map((v, i) => v.clone().multiplyScalar(weights[i]));
  for (let i = 2; i < n; i++) {
    d[i - 2] += lambda;
    d[i - 1] += 4 * lambda;
    d[i] += lambda;
    b[i - 1] -= 2 * lambda;
    b[i] -= 2 * lambda;
    c[i] += lambda;
  }
  for (let i = 0; i < n; i++) {
    if (i >= 2) {
      c[i] /= d[i - 2];
      b[i] -= c[i] * b[i - 1];
      x[i].addScaledVector(x[i - 2], -c[i]);
    }
    if (i) {
      b[i] /= d[i - 1];
      x[i].addScaledVector(x[i - 1], -b[i]);
    }
    d[i] = Math.sqrt(d[i] - b[i] ** 2 - c[i] ** 2);
    x[i].divideScalar(d[i]);
  }
  for (let i = n - 1; i >= 0; i--) {
    if (i + 1 < n) x[i].addScaledVector(x[i + 1], -b[i + 1]);
    if (i + 2 < n) x[i].addScaledVector(x[i + 2], -c[i + 2]);
    x[i].divideScalar(d[i]);
  }
  return x;
}
function rotations(q, lambda, w) {
  const v = [];
  for (const t of q) {
    const p = new Vector4(t.x, t.y, t.z, t.w);
    if (v.length && p.dot(v[v.length - 1]) < 0) p.negate();
    v.push(p);
  }
  return track(v, lambda, w).map((p) => new Q(p.x, p.y, p.z, p.w).normalize());
}

const relative = (p, center, q) => p.clone().sub(center).applyQuaternion(q).add(center);
const hip = (a, f) => relative(a.hip, f.pivot, f.rotation);
const length = (a) => a.hip.distanceTo(a.knee) + a.knee.distanceTo(a.ankle) - 0.05;
function ceiling(f, joints) {
  let top = Infinity;
  joints.sides.forEach((a, j) => {
    const v = hip(a, f).add(f.offset).sub(f.legs[j].goal);
    top = Math.min(
      top,
      Math.sqrt(Math.max(0, length(a) ** 2 - v.x * v.x - v.z * v.z)) + a.ankle.y - v.y + f.offset.y
    );
  });
  return top;
}

// Approximate segment masses. Arms are measured after their IK solve and
// include the shoulder pivot. Leg centres use the current bent knees.
export function massCenter(f, joints) {
  const { waist, neck, sides } = joints;
  const upper = (p) =>
    f.spine ? p.clone().applyMatrix4(f.spine.chest) : relative(p, waist, f.q.上半身);
  const head = upper(new V(0, 85, 0).applyQuaternion(f.q.頭).add(neck));
  const center = waist.clone().lerp(neck, 0.4);
  const torso = f.spine ? center.applyMatrix4(f.spine.thorax) : upper(center);
  const mass = f.pivot
    .clone()
    .multiplyScalar(0.17)
    .addScaledVector(torso, 0.32)
    .addScaledVector(head, 0.11);
  sides.forEach((a, j) => {
    const arm = f.arms[j];
    const shoulder = relative(a.arm, a.collar, arm.collar);
    const elbow = relative(a.elbow, a.arm, arm.up).sub(a.arm).add(shoulder);
    const wrist = relative(a.wrist, a.elbow, arm.fore).sub(a.elbow).add(elbow);
    const knee = relative(a.knee, a.hip, f.q[a.name + "足"]);
    const ankle = relative(a.ankle, a.knee, f.q[a.name + "ひざ"]);
    mass
      .addScaledVector(upper(shoulder), 0.013)
      .addScaledVector(upper(elbow), 0.025)
      .addScaledVector(upper(wrist), 0.012)
      .addScaledVector(a.hip, 0.055)
      .addScaledVector(knee, 0.07)
      .addScaledVector(relative(ankle, a.hip, f.q[a.name + "足"]), 0.025);
  });
  return relative(mass, f.pivot, f.rotation).add(f.offset);
}

// Nearest point of the support segment in the ground plane. Allow the
// centre to travel beyond the foot during a fast step or a jump.
function balance(f, joints, speed, points) {
  const supports = [];
  f.legs.forEach((leg, j) => {
    if (!leg.planted || !leg.lock) return;
    const t = MathUtils.lerp(leg.pitch > 0 ? 1 : leg.pitch < 0 ? 0 : 0.35, 1, leg.pivotWeight ?? 0);
    supports.push(
      points[j][0].clone().lerp(points[j][1], t).applyQuaternion(leg.planted).add(leg.goal)
    );
  });
  const zero = new V();
  if (!supports.length) return zero;
  const mass = massCenter(f, joints);
  const dir = supports.at(-1).clone().sub(supports[0]).setY(0);
  const delta = supports[0].sub(mass).setY(0);
  delta.addScaledVector(dir, MathUtils.clamp(-dir.dot(delta) / Math.max(1, dir.lengthSq()), 0, 1));
  const weight = Math.max(...f.legs.map((l) => l.lock));
  const slack = 30 + Math.min(60, speed * 0.11);
  return delta.setLength(weight * MathUtils.clamp((delta.length() - slack) * 0.25, 0, 21));
}

function smoothLegs(frames, joints, j, lambda, points) {
  const legs = frames.map((f) => f.legs[j]);
  const weights = legs.map((l) => 1 + 10 * l.lock ** 3 + 18 * (l.swing ?? 0));
  const goals = track(
    legs.map((l) => l.goal),
    lambda * 2.5,
    weights
  );
  const knees = track(
    legs.map((l) => l.knee),
    lambda * 0.65
  );
  const feet = rotations(
    frames.map((f) =>
      f.rotation
        .clone()
        .multiply(f.q[joints.sides[j].name + "足"])
        .multiply(f.q[joints.sides[j].name + "ひざ"])
        .multiply(f.q[joints.sides[j].name + "足首"])
    ),
    lambda * 2,
    weights
  );
  legs.forEach((leg, i) => {
    leg.knee = knees[i];
    // Preserve exact pivots only at full support. A softer boundary
    // leaves room to decelerate into a plant and unwind during a turn.
    leg.goal = goals[i].lerp(leg.goal, leg.lock ** 5);
    leg.facing = feet[i];
    if (leg.planted) leg.facing.slerp(leg.planted, leg.lock ** 5);
    for (const p of points)
      leg.goal.y = Math.max(leg.goal.y, p.y - p.clone().applyQuaternion(leg.facing).y);
  });
}

export function* solveBody(frames, joints, fps, options, solveLegs, solveArms) {
  const lambda = (fps / 25) ** 4 * (0.6 + options.smoothing * 4);
  const points = joints.sides.map((_, j) => shoePoints(joints, j));
  const source = frames.map((f) => f.offset.clone());
  const velocity = source.map(
    (_, i) =>
      (source[Math.min(i + 1, source.length - 1)].distanceTo(source[Math.max(0, i - 1)]) * fps) / 2
  );
  yield "拟合脊柱与朝向";
  const chest = rotations(
    frames.map((f) => f.q.上半身),
    lambda * 0.45
  );
  const head = rotations(
    frames.map((f) => f.q.頭),
    lambda * 0.25
  );
  for (const j of [0, 1]) smoothLegs(frames, joints, j, lambda, points[j]);
  if (options.lock && frames.some((f) => f.kick)) pinSupport(frames, points, fps);
  frames.forEach((f, i) => {
    const change = chest[i].clone().invert().multiply(f.q.上半身);
    const toChest = (p) => relative(p, joints.waist, change);
    const targets = joints.sides.map((a, j) => {
      const { collar, up, fore } = f.arms[j];
      const elbow = relative(a.arm, a.collar, collar).add(
        a.elbow.clone().sub(a.arm).applyQuaternion(up)
      );
      const wrist = elbow.clone().add(a.wrist.clone().sub(a.elbow).applyQuaternion(fore));
      if (f.reaches) reachTarget(f, j, a, relative(a.arm, a.collar, collar), wrist);
      return { wrist: toChest(wrist), elbow: toChest(elbow) };
    });
    f.q.上半身 = chest[i];
    f.q.頭 = head[i];
    aimHead(f);
    if (options.spine !== false) {
      solveSpine(f, joints);
      f.spine = spinePose(joints, f.q);
    }
    // Preserve observed wrists in world space while pelvis and chest move.
    f.targets = targets;
  });
  // Share the correction over neighbouring frames, anchoring measured
  // peaks more strongly than the frames interpolated around them.
  for (const j of [0, 1]) {
    const gain = frames.map((f) => f.reaches?.[j]?.gain ?? 0);
    if (!gain.some(Boolean)) continue;
    const path = track(
      frames.map((f) => f.targets[j].wrist),
      lambda * 0.32,
      gain.map((g) => 1 + 5 * g)
    );
    const radius = Math.max(1, Math.round(0.09 * fps));
    frames.forEach((f, i) => {
      const weight = Math.max(...gain.slice(Math.max(0, i - radius), i + radius + 1));
      f.targets[j].wrist.lerp(path[i], weight);
    });
  }
  // Alternate analytic limb solves with a shared root trajectory. Active
  // reach limits pull neighbouring frames down before the final projection.
  for (let pass = 0; pass < 4; pass++) {
    yield "全身联合 IK · " + (pass + 1) + " / 4";
    const goals = frames.map((f, i) => {
      const aim = source[i].clone();
      if (options.travel) aim.add(balance(f, joints, velocity[i], points));
      return aim;
    });
    const path = track(goals, lambda * 4);
    // Project the vertical trajectory onto the two-leg reach limits. With
    // fixed horizontal coordinates this is a convex box constrained solve.
    const caps = frames.map((f, i) => {
      f.offset = path[i];
      return ceiling(f, joints);
    });
    const penalty = lambda * 4;
    for (let iter = 0; iter < 26; iter++) {
      for (let k = 0; k < path.length; k++) {
        const i = iter % 2 ? path.length - 1 - k : k;
        // Give the short observed knee compression enough weight
        // to survive the pelvis acceleration penalty.
        let weight = 1 + 4 * (frames[i].hop?.weight ?? 0);
        let sum = goals[i].y * weight;
        for (let j = Math.max(1, i - 1); j <= Math.min(path.length - 2, i + 1); j++) {
          const c = i === j ? -2 : 1;
          const accel = path[j - 1].y - 2 * path[j].y + path[j + 1].y;
          sum += penalty * c * (c * path[i].y - accel);
          weight += penalty * c * c;
        }
        path[i].y = Math.min(caps[i], sum / weight);
      }
    }
    frames.forEach((f, i) => {
      solveLegs(f);
      const shift = source[i]
        .clone()
        .sub(f.offset)
        .applyQuaternion(f.rotation.clone().invert())
        .applyQuaternion(f.q.上半身.clone().invert());
      solveArms(f, shift);
    });
  }
  for (const f of frames) delete f.targets;
}
