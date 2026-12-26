import { Vector3 as V, Quaternion as Q, MathUtils } from "three";
import { shoePoints } from "./mocap-support.js";
const { smoothstep, clamp } = MathUtils;
const median = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
const axis = new V(1, 0, 0);
const around = (x) => new Q().setFromAxisAngle(axis, x);

// Keep runs supported by several observations. Bridge short dropouts, not
// isolated tracker flips. A hidden interval may join two kneeling poses.
function runs(flags, fps, gap, min) {
  const out = [];
  flags.forEach((flag, i) => {
    if (!flag) return;
    const last = out.at(-1);
    if (!last || i - last.end > Math.max(1, fps * gap)) out.push({ start: i, end: i, n: 1 });
    else {
      last.end = i;
      last.n++;
    }
  });
  return out.filter((r) => r.n >= Math.max(2, Math.round(fps * min)));
}
export function framing({ frames, fps }) {
  const obs = frames.map(({ body: b }) => {
    if (!b) return {};
    const mean = (i, k) => (b[i][k] + b[i + 1][k]) / 2;
    const torso = mean(23, 1) - mean(11, 1);
    const cropped =
      mean(23, 1) > 0.99 ||
      mean(25, 1) > 1.03 ||
      ((mean(27, 1) > 1.01 || mean(27, 3) < 0.28) && torso > 0.27);
    // Both shins recede behind the knees. Visibility alone cannot
    // distinguish a zoomed standing dancer from a kneeling dancer.
    const kneel = [25, 26].every(
      (k) =>
        b[k][3] > 0.45 &&
        b[k][1] < 1.035 &&
        b[k][1] > b[k - 2][1] + 0.09 &&
        b[k + 2][3] < 0.42 &&
        b[k][1] - b[k + 2][1] > 0.035 &&
        b[k + 2][6] - b[k][6] > 0.16
    );
    return { torso, cropped, kneel };
  });
  const close = runs(
    obs.map((o) => o.cropped),
    fps,
    0.28,
    0.23
  );
  const folded = runs(
    obs.map((o) => o.kneel),
    fps,
    0.32,
    0.25
  );
  const knees = [];
  for (const r of folded) {
    const prev = knees.at(-1);
    if (
      prev &&
      r.start - prev.end < fps * 4 &&
      close.some((c) => c.start <= prev.end && c.end >= r.start)
    )
      prev.end = r.end;
    else knees.push(r);
  }
  const bands = [...close, ...knees].sort((a, b) => a.start - b.start);
  if (!bands.length) return null;
  const mask = obs.map(() => ({ hidden: 0, kneel: 0 }));
  for (const { start, end } of bands) {
    const fade = Math.ceil(0.18 * fps);
    for (let i = Math.max(0, start - fade); i <= Math.min(mask.length - 1, end + fade); i++) {
      mask[i].hidden = Math.max(
        mask[i].hidden,
        1 - smoothstep(Math.max(start - i, i - end), 0, fade)
      );
    }
  }
  for (const { start, end } of knees) {
    // During a rise, the first evidence of extension is often a guessed
    // ankle outside the image. Wait for the hips to rise or the feet to return.
    let exit = end;
    const baseline = obs[end].torso;
    for (let i = end + 1; i < Math.min(mask.length, end + fps * 1.6); i++) {
      if (!mask[i].hidden || obs[i].torso < baseline * 0.85 || frames[i].body?.[27][3] > 0.2) break;
      exit = i;
    }
    const fade = Math.max(1, Math.round(fps * 0.84));
    for (let i = Math.max(0, start - fade); i < Math.min(mask.length, exit + fade); i++) {
      const k = 1 - smoothstep(Math.max(start - i, i - exit), 0, fade);
      mask[i].kneel = Math.max(mask[i].kneel, k);
      mask[i].hidden = Math.max(mask[i].hidden, k);
    }
  }
  return mask;
}

// Normalize zoom about the pelvis before fitting. Motion outside the frame
// must not contribute to body scale, vertical takeoff or foot constraints.
export function stabilize(frames, mask, fps) {
  const full = frames.filter((_, i) => !mask[i].hidden);
  const size = (f) => f.points[11].clone().add(f.points[12]).multiplyScalar(0.5).length();
  const ref = median(full.map(size)) || 0.5;
  const floor = median(full.map((f) => Math.min(...f.feet.map((p) => p.y)))) ?? -1.65;
  const span = clamp(
    median(full.map((f) => f.hip.y - Math.min(...f.feet.map((p) => p.y)))) || 0.88,
    0.55,
    1.1
  );
  const radius = Math.ceil(0.12 * fps);
  const sizes = frames.map(size);
  // Rebase full shots at the cut. A pan across a close-up must not
  // accumulate into a permanent shift in all subsequent wide shots.
  let x = 0,
    base = frames[0].hip.x;
  const rawX = frames.map((f) => f.hip.x);
  for (const [i, f] of frames.entries()) {
    const { hidden, kneel } = mask[i];
    f.hidden = hidden;
    f.kneel = kneel;
    const local = median(sizes.slice(Math.max(0, i - radius), i + radius + 1));
    const zoom = clamp(ref / Math.max(local, 0.1), 0.35, 1.6);
    const weight = Math.max(hidden, smoothstep(Math.abs(1 - zoom), 0.08, 0.35));
    const factor = 1 + (zoom - 1) * weight;
    for (const p of f.points) {
      p.x *= factor;
      p.y *= factor;
    }
    if (!hidden) {
      if (i && (mask[i - 1].hidden || Math.abs(rawX[i] - rawX[i - 1]) * fps > 2.8))
        base = rawX[i] - x;
      const value = rawX[i] - base;
      x = clamp(value, -0.45, 0.45);
      // Slowly remove accumulated camera offset, not the dancer's local steps.
      base += clamp(x, -0.18, 0.18) / fps;
    }
    f.hip.x = x;
    if (!hidden) continue;
    f.hip.y += (floor + span - f.hip.y) * hidden;
    for (const [j, s] of f.soles.entries()) {
      s.confidence *= 1 - hidden;
      const hip = f.points[24 - j];
      const at = new V(x + hip.x, floor, 0);
      for (const p of [s.ankle, s.heel, s.toe, f.feet[j]]) p.lerp(at, hidden);
      for (const k of [26 - j, 28 - j, 30 - j, 32 - j]) {
        const v = hip.clone();
        v.y -= k <= 26 ? span * 0.48 : span;
        v.z += k <= 26 ? 0.045 : k >= 31 ? 0.15 : 0;
        f.points[k].lerp(v, hidden);
      }
    }
  }
}

// Project the pelvis onto the floor plane without losing the upper-body
// rotation. In double support keep the knee line fixed until the rise.
export function levelSupport(frames) {
  let anchor;
  const up = new V(0, 1, 0);
  for (const f of frames) {
    if (!f.hidden) {
      anchor = null;
      continue;
    }
    const old = f.rotation.clone();
    const right = new V(1, 0, 0).applyQuaternion(old);
    const yaw = new Q().setFromAxisAngle(up, Math.atan2(-right.z, right.x));
    if (f.kneel) anchor ??= yaw.clone();
    else anchor = null;
    if (anchor) yaw.slerp(anchor, f.kneel);
    f.rotation.slerp(yaw, f.hidden);
    f.q.上半身.premultiply(f.rotation.clone().invert().multiply(old));
  }
}

// Blend in joint space after the standing ankle solver. Reproject the
// vertical offset from the lowest support point, including during the rise.
export function supportPose(frames, joints, scale, travel) {
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i],
      w = f.hidden;
    if (!w) continue;
    const k = f.kneel;
    const q = f.q;
    f.lift = 0;
    f.hop = null;
    const root = travel ? f.hip.x * scale : 0;
    f.offset.x += (root - f.offset.x) * w;
    f.offset.z *= 1 - w;
    let low = Infinity;
    const contacts = [];
    for (const [j, a] of joints.sides.entries()) {
      const thigh = q[a.name + "足"],
        knee = q[a.name + "ひざ"],
        foot = q[a.name + "足首"];
      // Hip flexion precedes ankle extension when standing up.
      const lean = 0.3 * k + 0.48 * Math.sin(Math.PI * k);
      const bend = 1.62 * k + 0.18 * Math.sin(Math.PI * k);
      thigh.slerp(around(-lean), w);
      knee.slerp(around(bend + lean), w);
      foot.slerp(around(2.13 * k - bend), w);
      const shin = thigh.clone().multiply(knee);
      const leg = f.legs[j];
      const hip = a.hip.clone().sub(f.pivot).applyQuaternion(f.rotation).add(f.pivot);
      const joint = a.knee
        .clone()
        .sub(a.hip)
        .applyQuaternion(thigh)
        .applyQuaternion(f.rotation)
        .add(hip);
      const ankle = a.ankle
        .clone()
        .sub(a.knee)
        .applyQuaternion(shin)
        .applyQuaternion(f.rotation)
        .add(joint);
      const facing = shin.clone().multiply(foot).premultiply(f.rotation);
      const sole = Math.min(...shoePoints(joints, j).map((p) => p.applyQuaternion(facing).y));
      low = Math.min(low, joint.y - 23, ankle.y + sole);
      contacts.push({ leg, joint, ankle });
    }
    f.offset.y += (-low - f.offset.y) * w;
    for (const { leg, joint, ankle } of contacts) {
      leg.goal.copy(k > 0.75 ? joint : ankle).add(f.offset);
      leg.goal.y = 0;
      leg.lock = 0;
      leg.pitch = 0;
      leg.phase = k > 0.95 ? "膝撑" : "估计";
    }
  }
}
