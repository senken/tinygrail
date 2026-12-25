import { Vector3 as V, Quaternion as Q, Matrix4 as M, MathUtils } from "three";

const mid = (p, a, b) => p[a].clone().lerp(p[b], 0.5);
export function torsoAngles(f, joints) {
  const p = f.points;
  const measure = (hip, shoulder, line) => {
    const yaw = (v) => Math.atan2(-v.z, v.x);
    const twist = yaw(shoulder) - yaw(hip);
    return [
      Math.atan2(hip.y, Math.hypot(hip.x, hip.z)),
      Math.asin(MathUtils.clamp(line.normalize().x, -1, 1)),
      Math.atan2(Math.sin(twist), Math.cos(twist)),
    ].map(MathUtils.radToDeg);
  };
  const arm = joints.sides[0].arm.clone().lerp(joints.sides[1].arm, 0.5);
  const center = f.spine
    ? arm.applyMatrix4(f.spine.chest)
    : relative(arm, joints.waist, f.q.上半身);
  return {
    input: measure(
      p[23].clone().sub(p[24]),
      p[11].clone().sub(p[12]),
      mid(p, 11, 12).sub(mid(p, 23, 24))
    ),
    output: measure(
      new V(1, 0, 0).applyQuaternion(f.rotation),
      new V(1, 0, 0).applyQuaternion(f.q.上半身).applyQuaternion(f.rotation),
      center.sub(f.pivot).applyQuaternion(f.rotation)
    ),
  };
}
const relative = (v, origin, q) => v.clone().sub(origin).applyQuaternion(q).add(origin);

// In the pelvis frame all three rotations are absolute. The two intervening
// bone lengths stay fixed, and the measured upper chest orientation is an
// end constraint, independent of the shoulder centre target.
export function solveSpine(f, joints) {
  const { spine, waist, upperChest, sides } = joints;
  const top = f.q.上半身;
  const arm = sides[0].arm.clone().lerp(sides[1].arm, 0.5);
  const line = mid(f.points, 11, 12).sub(mid(f.points, 23, 24));
  // Monocular depth is less reliable than lateral displacement.
  line.z *= 0.72;
  const target = line
    .setLength(arm.distanceTo(f.pivot))
    .applyQuaternion(f.rotation.clone().invert())
    .add(f.pivot)
    .sub(arm.sub(upperChest).applyQuaternion(top));
  const lower = new Q().slerp(top, 0.24);
  const middle = new Q().slerp(top, 0.57);
  const identity = new Q();
  const aim = (origin, end, weight) =>
    new Q().slerp(
      new Q().setFromUnitVectors(
        end.clone().sub(origin).normalize(),
        target.clone().sub(origin).normalize()
      ),
      weight
    );
  // Damped coordinate descent. Share the lateral error, bound local bends
  // and avoid a free elbow-like flip near a fully extended spine.
  for (let k = 0; k < 5; k++) {
    const belt = relative(waist, spine, lower);
    const end = upperChest.clone().sub(waist).applyQuaternion(middle).add(belt);
    const step = aim(spine, end, 0.55);
    lower.premultiply(step);
    lower.rotateTowards(identity, Math.max(0, lower.angleTo(identity) - 0.32));
    const next = relative(waist, spine, lower);
    end.add(next).sub(belt);
    middle.premultiply(aim(next, end, 0.62));
    middle.rotateTowards(lower, Math.max(0, middle.angleTo(lower) - 0.35));
    middle.rotateTowards(top, Math.max(0, middle.angleTo(top) - 0.52));
  }
  f.q.腰椎 = lower;
  f.q.胸椎 = middle;
}

// Use identical pivots for native skinning, balance, clothes and hand IK.
export function spinePose(joints, q, top = q.上半身, strength = 1) {
  const { spine, waist, upperChest } = joints;
  const low = new Q().slerp(q.腰椎, strength);
  const mid = new Q().slerp(q.胸椎, strength);
  const belt = relative(waist, spine, low);
  const high = upperChest.clone().sub(waist).applyQuaternion(mid).add(belt);
  function transform(rot, bind, posed) {
    return new M()
      .makeRotationFromQuaternion(rot)
      .setPosition(posed.clone().sub(bind.clone().applyQuaternion(rot)));
  }
  return {
    lumbar: transform(low, spine, spine),
    thorax: transform(mid, waist, belt),
    chest: transform(top, upperChest, high),
  };
}

// Keep the bodice sewn to the pelvis-bound skirt, then blend through
// the middle segment to the same upper chest frame as the sleeves.
export function bodicePoint(out, v, joints, pose, tmp) {
  const belt = joints.waist.y;
  const t = MathUtils.smoothstep(v.y, belt + 4, joints.upperChest.y + 20);
  return out
    .copy(v)
    .applyMatrix4(pose.thorax)
    .lerp(tmp.copy(v).applyMatrix4(pose.chest), t)
    .lerp(v, 1 - MathUtils.smoothstep(v.y, belt - 10, belt + 77));
}
