import { Vector3 as V, Quaternion as Q, MathUtils } from "three";
const { smoothstep, clamp } = MathUtils;
const point = (p, k) => new V(...p[k].slice(0, 3));
const bone = (p, a, b) => point(p, b).sub(point(p, a));
const trust = (p, k) => 1 - smoothstep(p[k][3], 0.055, 0.225);
const axisY = new V(0, 1, 0);

// Keep the original unwrapped heading and planted feet. The lift can refine
// shoulder yaw during a turn, but cannot swap sides or initiate a new turn.
export function steerChest(frames, { videoPose3D, rows, width, height }) {
  const yaw = frames.map((f, i) => {
    if (!f.turn || f.hidden) return 0;
    const p = videoPose3D[i],
      axis = bone(p, 14, 11);
    const measured = f.points[11].clone().sub(f.points[12]);
    const r = rows[i],
      torso = (r[6][1] + r[7][1] - r[0][1] - r[1][1]) / 2;
    if (torso < 0.09 || Math.min(r[0][2], r[1][2]) < 1.8) return 0;
    // The projected span estimates |yaw|. Use the learned Z ordering to
    // resolve its sign only where the predicted shoulder pair is reliable.
    const x = clamp(((r[0][0] - r[1][0]) * width) / height / torso / 0.51, -1, 1);
    const current = Math.atan2(-measured.z, measured.x);
    const predicted = Math.atan2(-axis.z, axis.x);
    const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    const alpha = wrap(predicted - current);
    const target = Math.sign(predicted) * Math.acos(x);
    const angle = 0.32 * alpha + 0.68 * wrap(target - current);
    return (
      clamp(angle, -0.55, 0.55) *
      f.turn.weight *
      0.9 *
      smoothstep(Math.hypot(axis.x, axis.z), 0.09, 0.205) *
      (1 - smoothstep(Math.abs(alpha), 0.65, 1.25)) *
      Math.min(trust(p, 11), trust(p, 14))
    );
  });
  frames.forEach((f, i) => {
    if (!f.turn) return;
    const angle = (yaw[i] * 2 + (yaw[i - 1] ?? 0) + (yaw[i + 1] ?? 0)) / 4;
    const center = f.points[11].clone().lerp(f.points[12], 0.5);
    for (const k of [11, 12]) f.points[k].sub(center).applyAxisAngle(axisY, angle).add(center);
  });
}

// Keep source timing in XY. Estimate tilt out of the image plane from
// the learned joint directions, suppressing depth on fully extended limbs.
function segment(p, k, from, to, scale, aspect) {
  const v = new V((to[0] - from[0]) * aspect, from[1] - to[1], 0).divideScalar(scale);
  const prior = bone(p, k, k + 1).normalize();
  const projected = v.length();
  if (projected < 0.1 || projected > 1.55 || v.clone().normalize().dot(prior) < -0.15) return;
  const z =
    (0.45 * prior.z + 0.55 * Math.tanh(prior.z * 5) * Math.sqrt(Math.max(0, 1 - projected ** 2))) *
    (1 - smoothstep(projected, 0.78, 1.1));
  const direction = v.normalize().lerp(prior.clone().setZ(0).normalize(), 0.09).normalize();
  return direction.multiplyScalar(Math.sqrt(Math.max(0, 1 - z * z))).setZ(z);
}

export function guideLimbs(
  frames,
  joints,
  { videoPose3D, rows, lower, width, height, hands, fps },
  solveLegs
) {
  const aspect = width / height;
  for (const [i, f] of frames.entries()) {
    if (f.hidden || f.hop?.lift || !f.shoeTrust) continue;
    const p = videoPose3D[i],
      r = rows[i],
      l = lower[i];
    const torso = (r[6][1] + r[7][1] - r[0][1] - r[1][1]) / 2;
    const span = Math.max(l[7][1], l[8][1]) - (r[6][1] + r[7][1]) / 2;
    if (span < 0.12 || torso < span * 0.31 || torso > span * 0.96) continue;
    for (const [j, a] of joints.sides.entries()) {
      const s = 1 - j;
      if (f.kick?.j === j && f.legs[j].swing > 0.2) {
        const k = j ? 4 : 1,
          leg = f.legs[j],
          thigh = bone(p, k, k + 1),
          calf = bone(p, k + 1, k + 2);
        const length = a.hip.distanceTo(a.knee) + a.knee.distanceTo(a.ankle);
        const ankle = thigh
          .clone()
          .add(calf)
          .divideScalar(thigh.length() + calf.length() || 1);
        const gain =
          leg.swing * trust(p, k + 2) * (1 - smoothstep(Math.abs(ankle.x - f.kick.x), 0.15, 0.38));
        const hip = a.hip
          .clone()
          .sub(f.pivot)
          .applyQuaternion(f.rotation)
          .add(f.pivot)
          .add(f.offset);
        const dz = hip.z + ankle.z * length - leg.goal.z;
        // Do not pull a tucked heel through the thigh when its depth is ambiguous.
        leg.goal.z +=
          clamp(dz, -0.24 * length, 0.24 * length) *
          gain *
          0.65 *
          (1 - smoothstep(f.kick.fold, -0.18, 0.04));
        // The network often underestimates lateral kicks. Infer depth and knee
        // direction, but use the measured displacement relative to the support ankle.
        const side = f.turn && r[6][0] < r[7][0] !== Math.cos(f.turn.angle) < 0 ? j : s;
        const base = l[8 - side],
          foot = l[7 + side];
        const y = (base[1] - foot[1]) / span,
          x = ((foot[0] - r[6 + side][0]) * aspect) / span;
        const agree =
          (1 - smoothstep(Math.abs(y - f.kick.up) + Math.abs(x - f.kick.x), 0.07, 0.21)) *
          smoothstep(foot[2], 1.5, 2.7);
        const lift = Math.min(y, 0.62) - leg.goal.y / length;
        leg.goal.y += clamp(lift, -0.025, 0.085) * length * gain * agree * 0.85;
        leg.goal.x +=
          clamp(hip.x + x * length - leg.goal.x, -0.08 * length, 0.08 * length) *
          gain *
          agree *
          0.85;
        const pole = hip
          .clone()
          .addScaledVector(thigh.normalize(), a.hip.distanceTo(a.knee))
          .sub(f.offset);
        leg.knee.lerp(pole, 0.45 * gain);
        solveLegs(f);
      }
      if (!hands) continue;
      const k = j ? 11 : 14,
        sh = r[s],
        e = r[2 + s],
        w = r[4 + s];
      const distance = (b, c) => Math.hypot(aspect * (b[0] - c[0]), b[1] - c[1]) / torso;
      const reach = distance(sh, w);
      const radius = Math.max(1, Math.round(fps * 0.065));
      const near = rows
        .slice(Math.max(0, i - radius), i + radius + 1)
        .filter((row) => row[4 + s][2] > 1.8 && distance(row[4 + s], w) < 0.55);
      const apart = r[5 - s][2] > 1.7 ? smoothstep(distance(w, r[5 - s]), 0.14, 0.37) : 1;
      const gain =
        apart *
        smoothstep(reach, 0.7, 1.14) *
        smoothstep(Math.min(sh[2], w[2], e[2]), 1.45, 2.48) *
        smoothstep(near.length, Math.max(1, radius - 1), 2 * radius) *
        (0.3 + 0.7 * trust(p, k + 2));
      if (gain < 0.04 || reach > 1.69) continue;
      const up = segment(p, k, sh, e, torso * 0.63, aspect),
        fore = segment(p, k + 1, e, w, torso * 0.6, aspect);
      if (!up || !fore || up.dot(fore) < -0.45) continue;
      const view = f.rotation.clone().multiply(f.q.上半身).invert(),
        pose = f.arms[j];
      const turn = (q, base, target) => {
        const rot = new Q().setFromUnitVectors(
          base.normalize().applyQuaternion(q),
          target.applyQuaternion(view)
        );
        const amount = Math.min(0.84 * gain, (0.8 * gain) / Math.max(0.001, rot.angleTo(new Q())));
        const correction = new Q().slerp(rot, amount);
        q.premultiply(correction);
        return correction;
      };
      turn(pose.up, a.elbow.clone().sub(a.arm), up);
      const delta = turn(pose.fore, a.wrist.clone().sub(a.elbow), fore);
      if (!f.matched[j]) pose.palm.premultiply(delta);
    }
  }
}
