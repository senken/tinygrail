import { Vector3 as V, Quaternion as Q, MathUtils } from "three";

const { clamp, smoothstep } = MathUtils;
const X = new V(1, 0, 0),
  Y = new V(0, 1, 0);
const quantile = (a, f) => a.sort((x, y) => x - y)[Math.floor((a.length - 1) * f)];
const phases = ["悬空", "脚跟", "全掌", "脚尖", "离地"];

// Tracks are in projected metres. Estimate the two floor lines separately:
// in this camera a flat shoe's toe usually projects well below its heel.
function classify(frames, j, fps) {
  const feet = frames.map((f) => f.soles[j]);
  const ground = {};
  for (const k of ["heel", "toe", "ankle"])
    // A foot may stay raised for the entire clip. Bound its estimate
    // against the other foot so it cannot define a second floor.
    ground[k] = Math.min(
      ...[0, 1].map(
        (side) =>
          quantile(
            frames.map((f) => f.soles[side][k].y),
            0.08
          ) + (side === j ? 0 : 0.035)
      )
    );
  const end = feet.length - 1;
  const radius = Math.max(1, Math.round(fps * 0.06));
  const window = Math.round(fps * 0.55);
  const baseline = quantile(
    feet.map((s) => s.heel.y - s.toe.y),
    0.5
  );
  const evidence = feet.map((s, i) => {
    const a = Math.max(0, i - radius),
      b = Math.min(end, i + radius);
    const near = feet.slice(Math.max(0, i - window), i + window + 1);
    const score = (key) => {
      const floor = quantile(
        near.map((t) => t[key].y),
        0.13
      );
      const v = (feet[b][key].distanceTo(feet[a][key]) * fps) / Math.max(1, b - a);
      const h = s[key].y - Math.min(floor, ground[key] + 0.055);
      return (1 - smoothstep(h, 0.022, 0.105)) * (1 - smoothstep(v, 0.14, 0.65));
    };
    const pitch = clamp((s.heel.y - s.toe.y - baseline) / 0.2, -0.29, 0.52);
    const ankle = score("ankle");
    const heel = (0.7 * score("heel") + 0.3 * ankle) * (1 - smoothstep(pitch, 0.045, 0.22));
    const toe = (0.7 * score("toe") + 0.3 * ankle) * (1 - smoothstep(-pitch, 0.04, 0.18));
    const rise = ((feet[b].toe.y - feet[a].toe.y) * fps) / Math.max(1, b - a);
    const confidence = smoothstep(s.confidence, 0.22, 0.55);
    const lift = smoothstep(rise, 0.04, 0.38) * (1 - smoothstep(s.toe.y - ground.toe, 0.05, 0.14));
    const contact = Math.max(heel, toe) * confidence;
    const scores = [
      (1 - contact) * (1 - 0.8 * lift),
      heel * (1 - toe) * confidence,
      Math.min(heel, toe) * confidence,
      toe * (1 - heel) * confidence,
      lift * (1 - contact) * confidence,
    ];
    return { pitch, scores };
  });
  // Viterbi path over both past and future evidence. A dancer can land
  // directly on toes, skip heel strike or pivot back to a flat sole.
  const cost = [
    [0, 0.5, 0.8, 0.5, 4],
    [1, 0, 0.45, 1.5, 0.75],
    [1, 0.6, 0, 0.5, 0.6],
    [0.8, 1.5, 0.5, 0, 0.35],
    [0.15, 1.3, 1.3, 1.3, 0.35],
  ];
  let path = [0, 0, 0, 0, 3];
  const back = evidence.map(({ scores }) => {
    const via = [];
    path = scores.map((v, k) => {
      const choices = path.map((p, h) => p + cost[h][k]);
      const best = Math.min(...choices);
      via.push(choices.indexOf(best));
      return best - (Math.log(0.05 + v) * 25) / fps;
    });
    return via;
  });
  let state = path.indexOf(Math.min(...path));
  for (let i = end; i >= 0; i--) {
    const leg = frames[i].legs[j];
    leg.phase = phases[state];
    leg.pitch =
      state === 1
        ? Math.min(-0.025, evidence[i].pitch)
        : state === 3
          ? Math.max(0.035, evidence[i].pitch)
          : 0;
    state = back[i][state];
  }
}

// Offsets from the rig ankle to the low heel and toe of ShoesAndSocks.
export function shoePoints(joints, j) {
  const a = joints.sides[j];
  return [-39, 85].map((z) => joints.at(27.9 * a.s, 1094, z).sub(a.ankle));
}

export function plantFeet(frames, joints, j, fps, heading) {
  const points = shoePoints(joints, j);
  classify(frames, j, fps);
  const legs = frames.map((f) => f.legs[j]);
  const raw = legs.map((l) => l.pitch);
  const radius = Math.max(1, Math.round(fps * 0.095));
  for (const [i, l] of legs.entries()) {
    if (!l.pitch) continue;
    let pitch = 0,
      total = 0;
    for (let k = Math.max(0, i - radius); k <= Math.min(legs.length - 1, i + radius); k++) {
      const w = 1 + radius - Math.abs(k - i);
      if (l.pitch * raw[k] > 0) pitch += raw[k] * w;
      total += w;
    }
    l.pitch = pitch / total;
  }
  const ramp = Math.max(1, Math.round(fps * 0.07));
  const support = (l) => l.phase !== "悬空" && l.phase !== "离地";
  for (let i = 0; i < legs.length; ) {
    if (!support(legs[i])) {
      i++;
      continue;
    }
    const start = i,
      yaw = new Q(),
      target = new V();
    let weight = 0;
    while (i < legs.length && support(legs[i])) {
      const leg = legs[i];
      const forward = new V(0, 0, 1)
        .applyQuaternion(heading(frames[i], leg))
        .applyQuaternion(frames[i].rotation);
      const q = new Q().setFromAxisAngle(Y, Math.atan2(forward.x, forward.z));
      if (i > start && yaw.angleTo(q) > Math.PI / 4) break;
      const w = leg.pitch ? 0.45 : 1;
      // Recover the equivalent flat ankle before averaging the stance.
      const point = points[leg.pitch > 0 ? 1 : 0];
      const d = point.clone().applyAxisAngle(X, leg.pitch).sub(point).applyQuaternion(q);
      target.addScaledVector(leg.goal, w).addScaledVector(d, w);
      weight += w;
      yaw.slerp(q, w / weight);
      i++;
    }
    target.divideScalar(weight);
    target.y = 0;
    for (let k = start; k < i; k++) {
      const leg = legs[k],
        point = points[leg.pitch > 0 ? 1 : 0];
      // Roll around a stationary sole point in world space, preserving its
      // position even when the foot changes from heel to flat to toe.
      leg.planted = yaw.clone().multiply(new Q().setFromAxisAngle(X, leg.pitch));
      const goal = target
        .clone()
        .add(point.clone().applyQuaternion(yaw))
        .sub(point.clone().applyQuaternion(leg.planted));
      const edge = Math.min(
        start === 0 ? Infinity : k - start + 1,
        i === legs.length ? Infinity : i - k
      );
      leg.lock = smoothstep(edge, 0, ramp + 0.6);
      leg.goal.lerp(goal, leg.lock);
    }
  }
}
