import { steerChest, guideLimbs } from "./mocap-temporal.js";
import { reproject } from "./mocap-project.js";
import { prepareKick } from "./mocap-dynamics.js";
import { orient, ground, stabilizeFeet, swingLeg } from "./mocap-lower.js";
import { framing, stabilize, supportPose, levelSupport } from "./mocap-framing.js";
import { Vector3 as V, Quaternion as Q, Matrix4 as M, MathUtils } from "three";
import { anchors, elbowSweep } from "./rig.js";
import { prepareHands, constrainHands } from "./mocap-contact.js";
import { solveSpine, spinePose } from "./spine.js";
import { headTrack, aimHead } from "./mocap-head.js";
import { solveBody } from "./mocap-ik.js";
import { planHops, applyFlight } from "./mocap-jump.js";
import { plantFeet } from "./mocap-support.js";
import { fitHands } from "./mocap-hands.js";
const { clamp, smoothstep } = MathUtils,
  Y = new V(0, 1, 0),
  Z = new V(0, 0, 1);
const delta = (a, b) => b.clone().sub(a),
  mid = (a, b) => a.clone().lerp(b, 0.5);
const unit = (a, b) => delta(a, b).normalize();
const limit = (q, angle) => q.rotateTowards(new Q(), Math.max(0, q.angleTo(new Q()) - angle));
const quantile = (a, f) => a.sort((x, y) => x - y)[Math.floor((a.length - 1) * f)];
const indices = [12, 11]; // character right, left
function basis(x, y) {
  x.normalize();
  const z = x.clone().cross(y).normalize();
  if (z.lengthSq() < 0.001) return new Q();
  return new Q().setFromRotationMatrix(new M().makeBasis(x, z.clone().cross(x), z));
}
function place(q, origin, to) {
  return new M()
    .makeRotationFromQuaternion(q)
    .setPosition(to.clone().sub(origin.clone().applyQuaternion(q)));
}
// Fill low-confidence intervals between valid observations. A symmetric
// filter uses both sides of a frame, so scrubbing has no history or phase lag.
function fill(points) {
  let prev = -1;
  for (let i = 0; i < points.length; i++) {
    if (!points[i]) continue;
    for (let j = prev + 1; j < i; j++)
      points[j] =
        prev < 0 ? points[i] : points[prev].clone().lerp(points[i], (j - prev) / (i - prev));
    prev = i;
  }
  if (prev < 0) throw Error("未识别到可靠的人体关键点");
  for (let j = prev + 1; j < points.length; j++) points[j] = points[prev];
  return points;
}
function filter(points, sigma) {
  if (sigma < 0.1) return points;
  const r = Math.ceil(2 * sigma);
  return points.map((v, i) => {
    const out = new V();
    let total = 0;
    for (let j = Math.max(0, i - r); j <= Math.min(points.length - 1, i + r); j++) {
      const k = Math.exp(-0.5 * ((i - j) / sigma) ** 2);
      out.addScaledVector(points[j], k);
      total += k;
    }
    return out.divideScalar(total);
  });
}
function landmarks(data, smoothing, depth, palms) {
  const { frames, width, height, fps } = data;
  const sigma = smoothing * fps * 0.075;
  const tracks = Array.from({ length: 33 }, (_, i) => {
    // Mirrored labels occasionally collapse both shoulders or both hips onto
    // the same point. Test 3D span so a genuine profile view is retained.
    const visible = frames.map((f) => {
      if (!f.body) return null;
      const k = i >= 23 ? 23 : 11;
      const a = f.body[k],
        b = f.body[k + 1];
      const span = Math.hypot(a[4] - b[4], a[6] - b[6]);
      if (i >= 11 && span < (k === 23 ? 0.115 : 0.17)) return null;
      // A collapsed forearm has no trustworthy direction. Normalizing it
      // magnifies a few pixels of wrist noise into a full elbow reversal.
      if (i >= 15 && i <= 22) {
        const wrist = 15 + (i % 2 === 0 ? 1 : 0);
        const u = f.body[wrist],
          v = f.body[wrist - 2];
        if (Math.hypot(u[4] - v[4], u[5] - v[5], u[6] - v[6]) < 0.12) return null;
      }
      return f.body[i];
    });
    if (!visible.some(Boolean)) frames.forEach((f, k) => (visible[k] = f.body?.[i]));
    const threshold = visible.some((v) => v && v[3] > 0.38) ? 0.28 : 0;
    const read = (fn) =>
      filter(fill(visible.map((v) => (v && v[3] >= threshold ? fn(v) : null))), sigma);
    const world = read((v) => new V(v[4], -v[5], -v[6]));
    const image = read((v) => new V(v[0] * width, -v[1] * height, 0));
    // Refine the wrist centre only within a small neighbourhood of the
    // body track. A hand detector's wrist is not the forearm joint centre.
    if (i === 15 || i === 16) {
      const offsets = visible.map((p, n) => {
        const h = palms[16 - i][n];
        if (!p || !h.measured || !h.weight) return new V();
        const w = h.measured[0];
        return new V((w[0] - p[0]) * width, (p[1] - w[1]) * height, 0)
          .clampLength(0, height * 0.026)
          .multiplyScalar(0.55 * h.weight);
      });
      filter(offsets, Math.max(0.7, sigma)).forEach((v, n) => image[n].add(v));
    }
    return { image, world };
  });
  // Use projected limb lengths to estimate metres per pixel. Trust the
  // observed silhouette more than inferred lateral world coordinates.
  const ratios = [];
  for (let i = 0; i < frames.length; i++)
    for (const [a, b] of [
      [11, 23],
      [12, 24],
      [23, 25],
      [24, 26],
    ]) {
      const d = delta(tracks[a].world[i], tracks[b].world[i]);
      const pixels = tracks[a].image[i].distanceTo(tracks[b].image[i]);
      if (pixels > 10) ratios.push(Math.hypot(d.x, d.y) / pixels);
    }
  const ratio = quantile(ratios, 0.5) || 1.8 / height;
  return frames.map((frame, i) => {
    const hip = mid(tracks[23].image[i], tracks[24].image[i]);
    const points = tracks.map(({ image, world }) => {
      const v = delta(hip, image[i]).multiplyScalar(ratio).lerp(world[i], 0.22);
      v.z = world[i].z * depth;
      return v;
    });
    return {
      points,
      hip: hip.multiplyScalar(ratio),
      pixelScale: ratio,
      soles: [28, 27].map((a) => {
        const at = (k) => tracks[k].image[i].clone().multiplyScalar(ratio);
        const confidence = frame.body
          ? (frame.body[a][3] + frame.body[a + 2][3] + frame.body[a + 4][3]) / 3
          : 0;
        return { ankle: at(a), heel: at(a + 2), toe: at(a + 4), confidence };
      }),
      feet: [28, 27].map((a) => tracks[a].image[i].clone().multiplyScalar(ratio)),
    };
  });
}
// Law of cosines with a pole vector. Preserve the target's bone lengths.
function chain(start, goal, pole, u, v) {
  const axis = delta(start, goal),
    d = clamp(axis.length(), Math.abs(u - v) + 0.01, u + v - 0.05);
  axis.normalize();
  const h = (u * u + d * d - v * v) / (2 * d);
  const cross = delta(start, pole);
  cross.addScaledVector(axis, -cross.dot(axis));
  if (cross.lengthSq() < 1e-6) cross.set(0, 0, 1).addScaledVector(axis, -axis.z);
  return [
    start
      .clone()
      .addScaledVector(axis, h)
      .addScaledVector(cross.normalize(), Math.sqrt(Math.max(0, u * u - h * h))),
    start.clone().addScaledVector(axis, d),
  ];
}
function arm(a, body, points, k, hand, q) {
  const local = body.clone().invert();
  const upper = unit(points[k], points[k + 2]).applyQuaternion(local);
  const lower = unit(points[k + 2], points[k + 4]).applyQuaternion(local);
  const u = a.arm.distanceTo(a.elbow),
    v = a.elbow.distanceTo(a.wrist);
  const collar = new Q()
    .setFromAxisAngle(Z, a.s * (0.06 + 0.28 * upper.y))
    .multiply(new Q().setFromAxisAngle(Y, -a.s * 0.25 * upper.z));
  const start = delta(a.collar, a.arm).applyQuaternion(collar).add(a.collar);
  const pole = start.clone().addScaledVector(upper, u);
  const goal = pole.clone().addScaledVector(lower, v);
  // Project hands near the sternum to the front of the fitted bodice.
  const near = (1 - smoothstep(Math.abs(goal.x), 60, 122)) * smoothstep(goal.z, -125, -25);
  const clearance = goal.y > a.arm.y ? 106 : 95 + 45 * (1 - smoothstep(goal.y, 450, 610));
  goal.z += near * Math.max(0, clearance - goal.z);
  const [elbow, wrist] = chain(start, goal, pole, u, v);
  const up = new Q().setFromUnitVectors(unit(a.arm, a.elbow), unit(start, elbow));
  const fore = new Q()
    .setFromUnitVectors(unit(a.elbow, a.wrist).applyQuaternion(up), unit(elbow, wrist))
    .multiply(up);
  // Even without finger detections the body track has index and pinky tips.
  const tip = unit(points[k + 4], mid(points[k + 6], points[k + 8])).applyQuaternion(local);
  const along = unit(a.elbow, a.wrist).applyQuaternion(fore);
  const palm = limit(new Q().setFromUnitVectors(along, tip), 1.12).multiply(fore);
  if (hand.weight) {
    const target = local.multiply(hand.rotation);
    // Permit pronation about the forearm but prevent the measured palm
    // folding back onto the wrist when the palm normal is ambiguous.
    const aim = hand.distal.clone().applyQuaternion(target);
    const bend = aim.angleTo(along);
    if (bend > 1.25)
      target.premultiply(
        new Q().rotateTowards(new Q().setFromUnitVectors(aim, along), bend - 1.25)
      );
    palm.slerp(target, hand.weight);
  }
  Object.assign(q, hand.q);
  return { collar, up, fore, palm };
}
function applyArm(a, l, pose) {
  const { collar, up, fore, palm } = pose;
  const start = delta(a.collar, a.arm).applyQuaternion(collar).add(a.collar);
  const elbow = delta(a.arm, a.elbow).applyQuaternion(up).add(start);
  const wrist = delta(a.elbow, a.wrist).applyQuaternion(fore).add(elbow);
  l.clavicle = collar;
  l.humerus = place(up, a.arm, start);
  l.forearm = place(fore, a.elbow, elbow);
  l.hand = place(palm, a.wrist, wrist);
  l.sweep = elbowSweep(a, l.humerus, l.forearm);
  l.cuffEase = 1;
}

function footHeading(frame, leg) {
  const reference = frame.footBase ?? frame.rotation;
  const toe = leg.toe.clone().applyQuaternion(reference.clone().invert());
  const heading = clamp(Math.atan2(toe.x, Math.max(0.04, toe.z)), -0.85, 0.85);
  const q = new Q().setFromAxisAngle(Y, heading * 0.75);
  return frame.footBase ? frame.rotation.clone().invert().multiply(reference).multiply(q) : q;
}

// Identify runs of stationary ankles near the floor and blend in a fixed
// world-space target. Do not lock a foot during swing or a jump.
function contacts(frames, j, fps, floor) {
  const r = Math.max(1, Math.round(0.065 * fps));
  const feet = frames.map((f) => f.feet[j]);
  const stable = feet.map((v, i) => {
    const start = Math.max(0, i - r),
      end = Math.min(feet.length - 1, i + r);
    const speed = (feet[end].distanceTo(feet[start]) * fps) / Math.max(1, end - start);
    return speed < 0.42 && v.y - floor < 0.085;
  });
  for (let i = 0; i < stable.length; ) {
    if (!stable[i]) {
      i++;
      continue;
    }
    const start = i;
    while (stable[i]) i++;
    if (i - start < r + 1) continue;
    // The ankle alone can stay fixed while the shoe slides through an arc.
    // Average the foot heading in world space. Split when the dancer pivots.
    const target = new V(),
      facing = new Q();
    for (let k = start; k < i; k++) {
      const f = frames[k],
        leg = f.legs[j];
      const forward = Z.clone().applyQuaternion(footHeading(f, leg)).applyQuaternion(f.rotation);
      const heading = new Q().setFromAxisAngle(Y, Math.atan2(forward.x, forward.z));
      if (k > start && facing.angleTo(heading) > Math.PI / 4) {
        i = k;
        break;
      }
      target.add(leg.goal);
      facing.slerp(heading, 1 / (k - start + 1));
    }
    if (i - start < r + 1) continue;
    target.divideScalar(i - start);
    target.y = 0;
    for (let k = start; k < i; k++) {
      const leg = frames[k].legs[j];
      leg.lock = smoothstep(Math.min(k - start + 1, i - k), 0, r + 1);
      leg.goal.lerp(target, leg.lock);
      leg.planted = facing;
    }
  }
}
function legPose(a, leg, frame, q) {
  const inverse = frame.rotation.clone().invert();
  const goal = leg.goal.clone().sub(frame.offset);
  goal.y += a.ankle.y;
  goal.sub(frame.pivot).applyQuaternion(inverse).add(frame.pivot);
  const knee = leg.knee.clone().sub(frame.pivot).applyQuaternion(inverse).add(frame.pivot);
  const [mid, end] = chain(a.hip, goal, knee, a.hip.distanceTo(a.knee), a.knee.distanceTo(a.ankle));
  const thigh = new Q().setFromUnitVectors(unit(a.hip, a.knee), unit(a.hip, mid));
  const shin = new Q()
    .setFromUnitVectors(unit(a.knee, a.ankle).applyQuaternion(thigh), unit(mid, end))
    .multiply(thigh);
  q[a.name + "足"] = thigh;
  q[a.name + "ひざ"] = thigh.clone().invert().multiply(shin);
  const foot = footHeading(frame, leg).slerp(shin, 0.24 * (1 - leg.lock));
  if (leg.facing) foot.copy(inverse.multiply(leg.facing));
  else if (leg.planted) foot.slerp(inverse.multiply(leg.planted), leg.lock);
  q[a.name + "足首"] = shin.invert().multiply(foot);
}
// A tracker can briefly relabel a back view as front. Correct only paired
// reversals of both shoulder and hip order, with wide spans on either
// side, no observed face inside, and no time for a real profile turn.
function repairReversals(data) {
  const { frames, fps, width, height } = data;
  const direction = ({ body: p }) => {
    if (!p) return 0;
    const span = (k) => ((p[k][0] - p[k + 1][0]) * width) / height;
    const a = span(11),
      b = span(23);
    return Math.abs(a) > 0.075 && a * b > 0.0025 ? Math.sign(a) : 0;
  };
  const order = frames.map(direction);
  const facePairs = [0, 4, 5, 6, 1, 2, 3, 8, 7, 10, 9];
  let prev = -1,
    start = -1,
    fixed;
  for (let i = 0; i < frames.length; i++) {
    if (!order[i]) continue;
    if (prev >= 0 && order[i] !== order[prev] && i - prev <= Math.max(1, Math.round(fps * 0.08))) {
      if (
        start >= 0 &&
        i - start <= fps * 0.55 &&
        order[start] === order[prev] &&
        frames.slice(start, i).every((f) => !f.face)
      ) {
        fixed ??= frames.slice();
        for (let k = start; k < i; k++) {
          const f = frames[k];
          // Interpolate collapsed transition frames in the normal filter.
          const body =
            order[k] === order[start]
              ? f.body.map((_, j) => f.body[j < 11 ? facePairs[j] : j % 2 ? j + 1 : j - 1])
              : null;
          fixed[k] = { ...f, body };
        }
        start = -1;
      } else start = i;
    }
    prev = i;
  }
  return fixed ? { ...data, frames: fixed } : data;
}

// Run the same global solve in both modes. Long clips yield between stages
// so that status updates paint without resetting IK or contact history.
export function fitCapture(...args) {
  const work = solveCapture(...args);
  let step;
  do {
    step = work.next();
  } while (!step.done);
  return step.value;
}
export async function fitLongCapture(data, params, binding, options, surface, progress) {
  const work = solveCapture(data, params, binding, options, surface);
  let step;
  while (!(step = work.next()).done) {
    progress(step.value);
    await new Promise((resolve) => setTimeout(resolve, 16));
  }
  return step.value;
}

function* solveCapture(data, params, binding, options, surface) {
  yield "拟合手部";
  data = data.lowerReview ? data : repairReversals(data);
  const joints = anchors(params),
    sides = joints.sides;
  const pivot = mid(sides[0].hip, sides[1].hip);
  const palms = fitHands(data, joints, binding, options.digits !== false);
  yield "滤波与骨架标定";
  const frames = landmarks(data, options.smoothing, options.depth, palms);
  yield "计算全身姿态";
  const mask = options.framing === false ? null : framing(data);
  if (data.lowerReview) {
    orient(frames, data);
    stabilizeFeet(frames, data);
  }
  if (mask) stabilize(frames, mask, data.fps);
  const measured = mask ? frames.filter((f) => !f.hidden) : frames;
  const reliable = measured.length ? measured : frames;
  const floor = quantile(
    reliable.flatMap((f) => f.feet.map((v) => v.y)),
    0.08
  );
  const scale =
    (pivot.y - sides[0].ankle.y) /
    quantile(
      reliable.map((f) => f.hip.y - Math.min(...f.feet.map((v) => v.y))),
      0.5
    );
  if (options.hops !== false) planHops(frames, data.fps, scale);
  // Live windows slide forward. Keep their horizontal origin at the first
  // observed hips, in image coordinates independent of the current scale.
  const origin =
    options.liveOrigin == null
      ? frames[0].hip.x
      : options.liveOrigin * data.width * frames[0].pixelScale;
  // Regularize torso axes separately. A short profile view can make
  // the projected shoulder span vanish even with high landmark confidence.
  if (options.temporal) steerChest(frames, options.temporal);
  const axes = frames.map(({ points: p }) =>
    delta(p[24], p[23]).lerp(delta(p[12], p[11]).multiplyScalar(0.62), 0.43)
  );
  const hips = filter(axes, data.fps * options.smoothing * 0.17);
  const shoulders = filter(
    frames.map(({ points: p }) => delta(p[12], p[11])),
    data.fps * options.smoothing * (options.spine === false ? 0.14 : 0.105)
  );
  // Modest scale change over a long window estimates fore/aft motion
  // for a fixed camera. Suppress zoom noise from isolated torso tilts.
  const apparent = filter(
    frames.map((f) => new V(0, 0, mid(f.points[11], f.points[12]).length())),
    data.fps * 0.45
  );
  frames.forEach((frame, i) => {
    const { points: p, hip } = frame,
      q = {};
    const spine = unit(mid(p[23], p[24]), mid(p[11], p[12]));
    spine.z *= 0.55;
    const axis = hips[i];
    axis.y *= 0.65;
    const rotation = basis(axis, Y),
      body = basis(shoulders[i], spine);
    q.上半身 = limit(rotation.clone().invert().multiply(body), 1.15);
    const eyes = delta(p[5], p[2]).add(delta(p[8], p[7]));
    const face = basis(eyes, spine);
    const nod = clamp((mid(p[7], p[8]).y - p[0].y) * 4, -0.35, 0.42);
    q.頭 = limit(
      body
        .clone()
        .invert()
        .multiply(face)
        .multiply(new Q().setFromAxisAngle(new V(1, 0, 0), nod)),
      0.95
    );
    if (frame.turn) q.頭.slerp(new Q(), frame.turn.weight);
    frame.arms = sides.map((a, j) => arm(a, body, p, indices[j], palms[j][i], q));
    frame.handStatus = palms.map((track) => track[i].status);
    frame.matched = palms.map((track) => track[i].measured);
    if (options.joint !== false) {
      frame.kick = data.frames[i].kick;
      if (options.fast) frame.reaches = data.frames[i].reaches;
    }
    frame.pivot = pivot;
    frame.rotation = rotation;
    frame.q = q;
    const forward = mask ? 0 : clamp(apparent[i].z - apparent[0].z, -0.2, 0.2) * scale * 2.5;
    const offset = options.travel ? new V((hip.x - origin) * scale, 0, forward) : new V();
    frame.offset = offset;
    frame.legs = sides.map((a, j) => {
      const k = 24 - j;
      const start = delta(pivot, a.hip).applyQuaternion(rotation).add(pivot);
      const knee = start.clone().addScaledVector(unit(p[k], p[k + 2]), a.hip.distanceTo(a.knee));
      const goal = knee
        .clone()
        .addScaledVector(unit(p[k + 2], p[k + 4]), a.knee.distanceTo(a.ankle));
      goal.y -= a.ankle.y;
      goal.x += offset.x;
      goal.z += offset.z;
      const toe = delta(p[k + 6], p[k + 8]);
      // A near-straight knee has an ambiguous pole. Bias toward the front.
      knee.addScaledVector(Z.clone().applyQuaternion(rotation), 28);
      return { knee, goal, toe, lock: 0 };
    });
    const jump =
      mask || data.lowerReview
        ? 0
        : clamp(Math.min(...frame.feet.map((v) => v.y)) - floor - 0.085, 0, 0.45) * scale;
    offset.y = jump * (1 - (frame.hop?.weight ?? 0)) - Math.min(...frame.legs.map((l) => l.goal.y));
    for (const leg of frame.legs) leg.goal.y += offset.y;
    if (data.lowerReview) swingLeg(frame, scale);
  });
  const vertical = filter(
    frames.map((f) => f.offset),
    data.fps * 0.11 * options.smoothing
  );
  frames.forEach((f, i) => {
    const dy = vertical[i].y - f.offset.y;
    f.offset.y += dy;
    for (const leg of f.legs) leg.goal.y = Math.max(0, leg.goal.y + dy);
  });
  yield "拟合足部接触与骨盆";
  if (options.lock)
    for (const j of [0, 1]) {
      if (options.roll !== false) plantFeet(frames, joints, j, data.fps, footHeading);
      else contacts(frames, j, data.fps, floor);
    }
  for (const f of frames) prepareKick(f, joints);
  if (options.spine !== false) {
    // Establish world-space foot goals before changing the pelvis. Retain
    // the old heading as a fallback for collapsed or occluded hip pairs.
    const independent = filter(
      frames.map(({ points: p }) => delta(p[24], p[23])),
      data.fps * options.smoothing * 0.105
    );
    // Test the world span before image fusion. Perspective can shrink
    // a reliable pair even when both landmarks are plainly visible.
    const confidence = filter(
      data.frames.map(({ body: p }) => {
        if (!p) return new V();
        const a = p[23],
          b = p[24];
        const span = Math.hypot(a[4] - b[4], a[6] - b[6]);
        return new V(
          smoothstep(Math.min(a[3], b[3]), 0.35, 0.82) * smoothstep(span, 0.115, 0.16),
          0,
          0
        );
      }),
      data.fps * 0.12
    );
    const rotations = frames.map((f, i) => {
      const axis = independent[i];
      // Short gaps have already been interpolated by landmarks().
      const trust =
        smoothstep(confidence[i].x, 0.04, 0.64) *
        smoothstep(Math.hypot(axis.x, axis.z), 0.045, 0.095);
      const pelvis = basis(axis, Y);
      const swing = pelvis.angleTo(f.rotation);
      // Do not follow a left/right swap through a profile turn.
      const gain = trust * (1 - smoothstep(swing, 0.55, 1.15));
      return f.rotation.clone().slerp(pelvis, gain);
    });
    frames.forEach((f, i) => {
      f.footBase = f.rotation;
      f.rotation = rotations[i].clone();
      // Near a fast profile turn the apparent axis can jump even with
      // high visibility. Limit angular acceleration without delaying beats.
      if (i && i + 1 < frames.length) {
        const prev = rotations[i - 1],
          next = rotations[i + 1];
        const speed = Math.max(prev.angleTo(f.rotation), next.angleTo(f.rotation)) * data.fps;
        f.rotation.slerp(prev.clone().slerp(next, 0.5), 0.52 * smoothstep(speed, 6, 15));
      }
      f.q.上半身 = limit(
        f.rotation.clone().invert().multiply(f.footBase).multiply(f.q.上半身),
        1.15
      );
    });
  }
  if (mask) levelSupport(frames);
  for (const f of frames) {
    if (f.hop) f.offset.y = Math.min(f.offset.y, -f.hop.dip);
    // Lower the pelvis when needed so the stance ankle is still reachable.
    for (const [j, leg] of f.legs.entries()) {
      const a = sides[j],
        hip = delta(pivot, a.hip).applyQuaternion(f.rotation).add(pivot);
      const len = a.hip.distanceTo(a.knee) + a.knee.distanceTo(a.ankle) - 0.05;
      const x = leg.goal.x - hip.x - f.offset.x,
        z = leg.goal.z - hip.z - f.offset.z;
      const cap =
        Math.sqrt(Math.max(0, len * len - x * x - z * z)) + leg.goal.y + a.ankle.y - hip.y;
      f.offset.y = Math.min(f.offset.y, cap);
    }
    sides.forEach((a, j) => legPose(a, f.legs[j], f, f.q));
  }
  // Smooth reconstructed arm rotations as well as the input markers.
  // In a folded arm even a tiny wrist error can change the twist axis.
  const radius = Math.round(data.fps * options.smoothing * 0.135);
  // Only reduce the second smoothing pass on fast, visible reaches.
  // Low-confidence or occluded wrists retain the full denoising window.
  function soften(get, side) {
    const track = frames.map((f) => get(f).clone());
    frames.forEach((f, i) => {
      const result = get(f);
      let total = 0;
      let detail = 0;
      if (options.fast && side !== undefined && i && i + 1 < frames.length) {
        const k = indices[side] + 4;
        const wrist = data.frames[i].body?.[k];
        const p = frames[i - 1].points[k],
          n = frames[i + 1].points[k];
        const speed = (Math.hypot(n.x - p.x, n.y - p.y) * data.fps) / 2;
        detail = 0.72 * smoothstep(speed, 0.85, 2.8) * smoothstep(wrist?.[3] ?? 0, 0.58, 0.92);
      }
      for (let k = Math.max(0, i - radius); k <= Math.min(frames.length - 1, i + radius); k++) {
        const weight = radius + 1 - Math.abs(i - k);
        total += weight;
        result.slerp(track[k], weight / total);
      }
      result.slerp(track[i], Math.max(detail, (frames[i].reaches?.[side]?.gain ?? 0) * 0.78));
    });
  }
  if (radius) {
    for (const j of [0, 1])
      for (const key of ["up", "fore", "palm"]) soften((f) => f.arms[j][key], j);
    soften((f) => f.q.頭);
  }
  if (options.head !== false) headTrack(data, frames, options.smoothing);
  let audit;
  if (options.joint !== false) {
    const solveLegs = (f) => sides.forEach((a, j) => legPose(a, f.legs[j], f, f.q));
    yield* solveBody(frames, joints, data.fps, options, solveLegs, (f, shift) =>
      sides.forEach((a, j) => {
        const pose = f.arms[j],
          target = f.targets[j];
        const start = delta(a.collar, a.arm).applyQuaternion(pose.collar).add(a.collar);
        const [elbow, wrist] = chain(
          start,
          target.wrist.clone().add(shift),
          target.elbow,
          a.arm.distanceTo(a.elbow),
          a.elbow.distanceTo(a.wrist)
        );
        // Keep the source roll. Only rotate enough to reach the new goal.
        const align = (from, to, rotation, axis) =>
          rotation.premultiply(
            new Q().setFromUnitVectors(unit(from, to).applyQuaternion(rotation), axis)
          );
        align(a.arm, a.elbow, pose.up, unit(start, elbow));
        align(a.elbow, a.wrist, pose.fore, unit(elbow, wrist));
      })
    );
    if (options.temporal) guideLimbs(frames, joints, options.temporal, solveLegs);
    if (options.projection)
      audit = yield* reproject(frames, joints, solveLegs, options.projection, data.fps);
  }
  if (options.joint === false) for (const f of frames) aimHead(f);
  if (options.spine !== false && options.joint === false)
    for (const f of frames) {
      solveSpine(f, joints);
      f.spine = spinePose(joints, f.q);
    }
  applyFlight(frames);
  if (data.lowerReview) ground(frames, joints);
  if (mask) supportPose(frames, joints, scale, options.travel);
  yield "校正手腕与手指";
  if (surface && options.contact !== false) prepareHands(frames, data, joints, binding);
  // Suppress isolated palm flips in a fast turn. Bound both directions
  // so a one-frame outlier cannot drag the remainder of a hand track.
  if (options.digits !== false)
    for (const j of [0, 1]) {
      const step = 17 / data.fps;
      for (const sign of [1, -1]) {
        for (let i = sign === 1 ? 1 : frames.length - 2; i >= 0 && i < frames.length; i += sign) {
          const palm = frames[i].arms[j].palm;
          const ref = frames[i - sign].arms[j].palm;
          palm.rotateTowards(ref, Math.max(0, palm.angleTo(ref) - step));
        }
      }
    }
  // Resolve contacts against the final palm orientation used by the renderer.
  if (surface && options.contact !== false)
    yield* constrainHands(frames, data, joints, surface, chain);
  audit?.();
  const mix = (a, b, t) =>
    Object.fromEntries(Object.keys(a).map((k) => [k, a[k].clone().slerp(b[k], t)]));
  function sample(time) {
    const u = clamp(time * data.fps, 0, frames.length - 1),
      i = Math.floor(u + 1e-8),
      t = Math.max(0, u - i);
    const a = frames[i],
      b = frames[Math.min(i + 1, frames.length - 1)];
    const q = mix(a.q, b.q, t);
    const capture = {
      pivot,
      offset: a.offset.clone().lerp(b.offset, t),
      rotation: a.rotation.clone().slerp(b.rotation, t),
      arms(solved) {
        sides.forEach((s, j) => applyArm(s, solved.limbs[j], mix(a.arms[j], b.arms[j], t)));
      },
    };
    return { capture, q, vmd: true, frame: a, index: i, sides };
  }
  return { frames, sample, joints };
}

// Rebuild the articulated arm matrices from blended rotations so that
// intermediate and extrapolated poses preserve upper/lower arm lengths.
export function blendCapture(a, b, t) {
  const mix = (x, y) => {
    const out = {};
    for (const [key, v] of Object.entries(y)) {
      const u = x[key] ?? v;
      // Avoid extending tracking flips and cap extrapolation to 8 degrees.
      const angle = t > 1 ? u.angleTo(v) : 0;
      const k = angle > 0.75 ? 1 : angle > 0 ? Math.min(t, 1 + 0.14 / angle) : t;
      out[key] = u.clone().slerp(v, k);
    }
    return out;
  };
  const arms = b.frame.arms.map((arm, i) => mix(a.frame.arms[i], arm));
  const q = mix(a.q, b.q);
  const offset = a.capture.offset.clone().lerp(b.capture.offset, t);
  if (t > 1) offset.sub(b.capture.offset).clampLength(0, 0.025).add(b.capture.offset);
  const capture = {
    pivot: b.capture.pivot,
    offset,
    rotation: mix({ r: a.capture.rotation }, { r: b.capture.rotation }).r,
    arms(solved) {
      b.sides.forEach((side, j) => applyArm(side, solved.limbs[j], arms[j]));
    },
  };
  return { ...b, q, capture, frame: { arms, q } };
}
