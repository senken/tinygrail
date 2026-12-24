import * as T from "three";
import { palmFrame } from "./thinking.js";
import { anchors, solvePose } from "./rig.js";

const V = T.Vector3,
  Q = T.Quaternion;
const { smoothstep, clamp } = T.MathUtils;
const hz = 60;

// Transport each source segment separately into the workshop chest frame.
// An absolute scale would overextend short arms or pull the shoulder loose.
function targets(a, src, inverse, opposite) {
  const segment = (end, start, length) =>
    end.clone().sub(start).applyQuaternion(inverse).setLength(length);
  const elbow = segment(src.elbow, src.shoulder, a.arm.distanceTo(a.elbow)).add(a.arm);
  const wrist = segment(src.wrist, src.elbow, a.elbow.distanceTo(a.wrist)).add(elbow);
  const palm = segment(src.middle.clone().lerp(src.index, 0.3), src.wrist, 1);
  const ratio = a.elbow.distanceTo(a.wrist) / src.elbow.distanceTo(src.wrist);
  const support = 1 - smoothstep(src.middle.distanceTo(opposite.elbow) * ratio, 49, 82);
  const offset = src.wrist
    .clone()
    .sub(opposite.elbow)
    .applyQuaternion(inverse)
    .multiplyScalar(ratio);
  return { elbow, wrist, palm, support, offset };
}

// Project the wrist onto the reachable shell. On the resulting elbow
// circle the point nearest the regularized elbow target is the IK solution.
function project(a, elbow, wrist) {
  const upper = a.arm.distanceTo(a.elbow),
    lower = a.elbow.distanceTo(a.wrist);
  const axis = wrist.clone().sub(a.arm);
  const d = clamp(axis.length(), Math.abs(upper - lower) + 1, upper + lower - 0.25);
  axis.normalize();
  const along = (upper * upper + d * d - lower * lower) / (2 * d);
  const radius = Math.sqrt(Math.max(0, upper * upper - along * along));
  const pole = elbow.sub(a.arm);
  pole.addScaledVector(axis, -pole.dot(axis));
  if (pole.lengthSq() < 1e-8) pole.set(a.s, 0, 0).addScaledVector(axis, -a.s * axis.x);
  elbow.setLength(radius).addScaledVector(axis, along).add(a.arm);
  wrist.copy(a.arm).addScaledVector(axis, d);
}

// Minimize tracking + distance from the collision-aware pose + temporal
// first differences. Forward/backward sweeps avoid lag and are independent
// of playback speed, seeks and dropped frames.
function solveArm(a, frames, side, palm) {
  const rows = frames.map((frame) => {
    const { humerus, forearm, hand } = frame.limbs[side];
    const e = a.elbow.clone().applyMatrix4(humerus),
      w = a.wrist.clone().applyMatrix4(forearm);
    const goal = frame.targets[side];
    const strength = frame.trust;
    const elbow = e.clone().lerp(goal.elbow, 0.78 * strength);
    const wrist = w.clone().lerp(goal.wrist, 0.68 * strength);
    // Retain elbow room beside the fitted bodice. In front of the torso the
    // elbow can travel inward, e.g. when one hand supports the other arm.
    const sideLimit = Math.min(a.s * e.x, Math.abs(a.arm.x) * 1.8);
    elbow.x += a.s * Math.max(0, sideLimit - a.s * elbow.x) * (1 - smoothstep(elbow.z, 55, 95));
    if (goal.support) {
      const opposite = frame.targets[1 - side].elbow;
      wrist.lerp(opposite.clone().add(goal.offset), strength * goal.support * 0.86);
    }
    // Keep clearance over the flared skirt and the opposite cuff.
    wrist.z = Math.max(wrist.z, w.z - 10);
    wrist.y = Math.max(wrist.y, w.y - 14);
    const cross = 1 - smoothstep(w.y, 605, 647);
    wrist.x += a.s * cross * Math.max(0, Math.min(48, a.s * w.x) - a.s * wrist.x);
    project(a, elbow, wrist);
    return { e, w, hand, goal, elbow, wrist, mid: elbow.clone(), end: wrist.clone(), strength };
  });
  for (let pass = 0; pass < 10; pass++) {
    for (let j = 0; j < rows.length; j++) {
      const i = pass % 2 ? rows.length - 1 - j : j;
      const row = rows[i],
        prev = rows[i - 1],
        next = rows[i + 1];
      row.mid.copy(row.elbow);
      row.end.copy(row.wrist);
      let weight = 1;
      for (const other of [prev, next])
        if (other) {
          row.mid.addScaledVector(other.mid, 2.4);
          row.end.addScaledVector(other.end, 2.4);
          weight += 2.4;
        }
      row.mid.divideScalar(weight);
      row.end.divideScalar(weight);
      project(a, row.mid, row.end);
    }
  }

  for (const [i, r] of rows.entries()) {
    const turn = (from, to) => new Q().setFromUnitVectors(from.normalize(), to.normalize());
    const upper = turn(r.e.clone().sub(a.arm), r.mid.clone().sub(a.arm));
    const lower = turn(r.w.clone().sub(r.e), r.end.clone().sub(r.mid));
    const forward = palm.clone().transformDirection(r.hand).applyQuaternion(lower);
    const hand = turn(forward, r.goal.palm);
    const amount = Math.min(
      0.25 + 0.48 * r.goal.support,
      (0.2 + 0.25 * r.goal.support) / Math.max(0.001, hand.angleTo(new Q()))
    );
    hand.slerp(new Q(), 1 - amount * r.strength);
    frames[i].correction.arms.push({ upper, lower, hand });
  }
}

// A single target head pivot replaces Gene's separate neck and skull.
// Match the head axis while retaining a smaller contribution from the neck.
function fitHead(frames) {
  const directions = frames.map((f) => f.headAxis.clone());
  for (let pass = 0; pass < 6; pass++)
    for (let j = 0; j < frames.length; j++) {
      const i = pass % 2 ? frames.length - 1 - j : j;
      const d = directions[i].copy(frames[i].headAxis);
      if (i > 0) d.addScaledVector(directions[i - 1], 1.5);
      if (i + 1 < frames.length) d.addScaledVector(directions[i + 1], 1.5);
      d.normalize();
    }
  frames.forEach((f, i) => {
    f.correction.head = new Q().setFromUnitVectors(f.priorAxis, directions[i]);
  });
}

export function geneFitter(source, library, body, binding) {
  const joints = anchors(body);
  const palms = joints.sides.map((a) => {
    const base = (name) => {
      const {
        origin: [x, y, z],
      } = binding.bones.find((b) => b.id === a.name + name);
      return joints.at(a.s * x, y, z);
    };
    return base("中指１").lerp(base("人指１"), 0.3).sub(a.wrist).normalize();
  });
  const cache = new Map();
  function fit(pose) {
    if (cache.has(pose)) return cache.get(pose);
    const clip = library.clips.get(pose);
    const count = Math.round(clip.duration * hz);
    const frames = [];
    for (let i = 0; i <= count; i++) {
      const phase = (100 * i) / count;
      const p = { pose, phase, strength: 100 };
      const prior = solvePose(joints, p, library.sample(p));
      const src = source.landmarks(pose, i / hz);
      const inverse = src.chest.invert();
      const up = src.top.sub(src.head).applyQuaternion(inverse).normalize();
      const neck = src.head.sub(src.neck).applyQuaternion(inverse).normalize();
      // Remove the natal forward lean of each PMX bone before combining.
      const neutral = source.bone("頭").position.clone().normalize();
      const axis = source.bone("頭先").position.clone().normalize();
      const neckAxis = axis.clone().applyQuaternion(new Q().setFromUnitVectors(neutral, neck));
      frames.push({
        headAxis: up.lerp(neckAxis, 0.18).normalize(),
        priorAxis: axis.transformDirection(prior.chest.clone().invert().multiply(prior.head)),
        targets: src.sides.map((side, j) =>
          targets(joints.sides[j], side, inverse, src.sides[1 - j])
        ),
        limbs: prior.limbs,
        // Gene's thinking clip starts in the PMX A pose. Keep the relaxed
        // entry until the original arms approach their first gesture.
        trust: pose === "思考" ? smoothstep(i / hz, 0, 0.5) : 1,
        correction: {
          arms: [],
          contact:
            pose === "思考"
              ? {
                  weight: smoothstep(i / hz, 0.27, 0.72),
                  sides: src.sides.map((arm, j) => {
                    const side = j ? "左" : "右";
                    const bind = source
                      .bone(side + "腕")
                      .position.clone()
                      .normalize();
                    const along = arm.shoulder
                      .clone()
                      .sub(arm.clavicle)
                      .applyQuaternion(inverse)
                      .normalize();
                    return {
                      collar: new Q().setFromUnitVectors(bind, along),
                      palm: inverse
                        .clone()
                        .multiply(palmFrame(arm.wrist, arm.middle, arm.index, arm.little)),
                    };
                  }),
                }
              : null,
        },
      });
    }
    fitHead(frames);
    joints.sides.forEach((a, j) => solveArm(a, frames, j, palms[j]));
    const track = frames.map((f) => f.correction);
    cache.set(pose, track);
    return track;
  }
  return (pose, time) => {
    const track = fit(pose),
      t = clamp(time * hz, 0, track.length - 1),
      i = Math.floor(t);
    return blendIK(track[i], track[Math.min(i + 1, track.length - 1)], t - i);
  };
}

function blendContact(a, b, t) {
  if (!a && !b) return null;
  return {
    weight: T.MathUtils.lerp(a?.weight ?? 0, b?.weight ?? 0, t),
    sides:
      a && b
        ? a.sides.map((s, i) => ({
            collar: s.collar.clone().slerp(b.sides[i].collar, t),
            palm: s.palm.clone().slerp(b.sides[i].palm, t),
          }))
        : (a ?? b).sides,
  };
}
export function blendIK(from, to, weight) {
  return {
    contact: blendContact(from.contact, to.contact, weight),
    head: from.head.clone().slerp(to.head, weight),
    arms: to.arms.map((arm, i) => ({
      upper: from.arms[i].upper.clone().slerp(arm.upper, weight),
      lower: from.arms[i].lower.clone().slerp(arm.lower, weight),
      hand: from.arms[i].hand.clone().slerp(arm.hand, weight),
    })),
  };
}
