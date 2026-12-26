import { MathUtils } from "three";
import { framing } from "./mocap-framing.js";
import { shoePoints } from "./mocap-support.js";
const { clamp, smoothstep } = MathUtils;

// The order of both shoulders and hips is stronger evidence than a missing
// face. Bridge brief front/back label flips while the face stays hidden.
function turns(data, rows, lower) {
  const fps = data.fps,
    aspect = data.width / data.height,
    spans = [];
  const turn = rows.map(() => null);
  for (const [i, r] of rows.entries()) {
    if ((r[1][0] - r[0][0]) * aspect < 0.025 || r[7][0] < r[6][0] || data.frames[i].face) continue;
    const prev = spans.at(-1);
    if (prev && i - prev.end <= fps * 0.95 && !data.frames.slice(prev.end, i).some((f) => f.face)) {
      prev.end = i;
      prev.count++;
    } else spans.push({ start: i, end: i, count: 1 });
  }
  // A profile nose offset and the heel-to-toe direction distinguish a
  // reversal from a complete revolution on the way out of a back view.
  const side = (i, step) => {
    let vote = 0;
    for (let k = 0; k < Math.ceil(0.24 * fps); k++) {
      const j = i + step * k,
        r = rows[j],
        l = lower[j];
      if (!r) break;
      const nose = l[0][0] - (r[0][0] + r[1][0]) * 0.5;
      const shoes = l[9][0] - l[11][0] + l[12][0] - l[14][0];
      vote += clamp(nose * aspect, -0.05, 0.05) + clamp(shoes * aspect, -0.08, 0.08) * 0.35;
    }
    return vote < 0 ? -1 : 1;
  };
  for (const { start, end, count } of spans) {
    if (count < Math.max(3, 0.12 * fps)) continue;
    const entry = side(start, -1),
      exit = side(end, 1);
    const half = Math.max(1, Math.min(fps * 0.16, (end - start) * 0.5));
    const pad = Math.ceil(fps * 0.32);
    for (let i = Math.max(0, start - pad); i <= Math.min(rows.length - 1, end + pad); i++) {
      const outgoing = i > (start + end) * 0.5;
      const d = outgoing ? end - i : i - start;
      const weight = smoothstep(d, -pad, -half);
      if (!weight || turn[i]?.weight > weight) continue;
      const angle = Math.PI * smoothstep(d, -half * 1.65, half) * (outgoing ? exit : entry);
      turn[i] = { angle, weight };
    }
  }
  // A sustained profile can stop short of a back view. Require the nose,
  // shoes and projected shoulder width to agree before steering the hips.
  const sample = rows.map((r, i) => {
    if (data.frames[i].face || turn[i]) return 0;
    const l = lower[i],
      nose = l[0][0] - (r[0][0] + r[1][0]) * 0.5;
    const shoes = (l[9][0] - l[11][0] + l[12][0] - l[14][0]) * 0.5;
    const height = (r[6][1] + r[7][1] - r[0][1] - r[1][1]) * 0.5;
    if (height < 0.09 || shoes * nose <= 0 || Math.abs(shoes) * aspect < height * 0.1) return 0;
    const width = ((r[0][0] - r[1][0]) * aspect) / height;
    return Math.sign(nose) * Math.acos(clamp(width / 0.51, 0.08, 1));
  });
  const radius = Math.max(1, Math.round(fps * 0.15));
  for (let i = 0; i < rows.length; i++) {
    if (turn[i]) continue;
    const near = sample.slice(Math.max(0, i - radius), i + radius + 1);
    const angle = near.reduce((s, v) => s + v, 0) / near.length;
    if (Math.abs(angle) > 0.2) turn[i] = { angle, weight: smoothstep(Math.abs(angle), 0.2, 0.85) };
  }
  return turn;
}

export function lowerTrack(data, { rows, lower, motion }) {
  const headings = turns(data, rows, lower);
  const mask = framing(data);
  const aspect = data.width / data.height;
  const frames = data.frames.map((f, i) => {
    const turn = headings[i],
      r = rows[i],
      l = lower[i];
    const frame = { ...f, turn, camera: motion?.[i][0] };
    if (!f.body || mask?.[i].hidden) return frame;
    const b = (frame.body = f.body.slice());
    const swap = (k, end) => {
      for (let n = k; n <= end; n += 2) {
        const a = b[n];
        b[n] = b[n + 1];
        b[n + 1] = a;
      }
    };
    const back = turn && Math.cos(turn.angle) < 0;
    if (turn && b[11][0] < b[12][0] !== !!back) swap(11, 22);
    if (turn && b[23][0] < b[24][0] !== !!back) swap(23, 32);
    const scale = clamp((b[23][1] + b[24][1] - (b[11][1] + b[12][1])) / 2, 0.09, 0.55);
    const center = [0, 1].map((k) => (b[23][k] + b[24][k]) / 2);
    const flipped = r[6][0] < r[7][0] !== !!back && turn;
    for (let j = 0; j < 2; j++) {
      const s = flipped ? 1 - j : j;
      const knee = l[5 + s],
        ankle = l[7 + s],
        heel = l[11 + s * 3],
        toe = l[9 + s * 3];
      // Do not invent support from cropped or folded legs.
      if (
        knee[2] < 1.35 ||
        ankle[2] < 1.55 ||
        ankle[1] > 1.01 ||
        ankle[1] < center[1] + scale * 0.4 ||
        knee[1] < center[1] - 0.02
      )
        continue;
      if (knee[1] >= center[1] + scale * 0.12 && ankle[1] > knee[1] + scale * 0.12) {
        frame.shoeTrust ??= [0, 0];
        frame.shoeTrust[1 - j] = smoothstep(Math.min(ankle[2], knee[2] + 0.65), 1.8, 3.6);
      }
      for (const [k, obs] of [
        [25, knee],
        [27, ankle],
        [29, heel],
        [31, toe],
      ]) {
        if (obs[2] < 1.2) continue;
        const v = (b[k + j] = b[k + j].slice());
        const error = Math.hypot((v[0] - obs[0]) * aspect, v[1] - obs[1]) / scale;
        const gain = smoothstep(obs[2], 1.2, 3.2);
        for (let n = 0; n < 2; n++) {
          v[n] += (obs[n] - v[n]) * gain;
          const projected = ((v[n] - center[n]) * (n ? 1 : aspect) * 0.48) / scale;
          v[4 + n] += (projected - v[4 + n]) * gain;
        }
        // Don't inherit a bent 3D shin when the old ankle was on the skirt.
        v[6] *= 1 - 0.85 * gain * smoothstep(error, 0.18, 0.8);
        if (back) v[6] *= -1;
        v[3] = Math.max(v[3], gain * 0.94);
      }
    }
    return frame;
  });
  return { ...data, frames, lowerReview: true };
}

export function orient(frames, data) {
  for (const [i, f] of frames.entries()) {
    const turn = data.frames[i].turn;
    f.shoeTrust = data.frames[i].shoeTrust;
    if (!turn) continue;
    const { angle, weight } = turn;
    f.turn = turn;
    // Rotate the paired attachment points, carrying their limbs with them.
    const p = f.points;
    for (const [k, width, last] of [
      [11, 0.34, 22],
      [23, 0.2, 32],
    ]) {
      const mid = p[k].clone().lerp(p[k + 1], 0.5);
      for (let j = 0; j < 2; j++) {
        const dx = (mid.x + (0.5 - j) * width * Math.cos(angle) - p[k + j].x) * weight;
        const dz = (mid.z - (0.5 - j) * width * Math.sin(angle) - p[k + j].z) * weight;
        for (let n = k + j; n <= last; n += 2) {
          p[n].x += dx * (n === k + j ? 1 : 0.22);
          p[n].z += dz * (n === k + j ? 1 : 0.6);
        }
      }
    }
  }
}

// Remove local camera movement from the image-plane contact observations.
// Only the signal used to judge support is stabilized, not the rendered root.
export function stabilizeFeet(frames, data) {
  const path = [0];
  for (let i = 1; i < frames.length; i++) {
    const m = data.frames[i].camera;
    const x = data.frames[i - 1].body?.[23][0] ?? 0.5;
    const dy = m ? m[3] * x + (m[4] - 1) * 0.85 + m[5] : 0;
    path.push(path[i - 1] + clamp(dy, -0.035, 0.035));
  }
  const radius = Math.ceil(data.fps * 0.55);
  for (const [i, f] of frames.entries()) {
    const near = path.slice(Math.max(0, i - radius), i + radius + 1);
    const shift =
      (path[i] - near.reduce((s, v) => s + v, 0) / near.length) * data.height * f.pixelScale;
    f.hip.y += shift;
    for (const [j, s] of f.soles.entries()) {
      for (const p of [s.ankle, s.toe, s.heel, f.feet[j]]) p.y += shift;
    }
  }
}

// A raised ankle in the image can be lost when the old depth track
// straightens both legs. Recover only clearance supported by both shoes.
export function swingLeg(f, scale) {
  if (f.hidden || !f.shoeTrust) return;
  const trust = Math.min(...f.shoeTrust);
  for (const [j, l] of f.legs.entries()) {
    const height = clamp(f.feet[j].y - f.feet[1 - j].y - 0.055, 0, 0.46);
    l.goal.y = Math.max(l.goal.y, height * scale * 0.83 * trust);
  }
}

// Reproject a common translation using both shoe contacts after temporal
// IK. Preserve the measured swing leg and the explicit flight component.
export function ground(frames, joints) {
  const shoes = joints.sides.map((_, j) => shoePoints(joints, j));
  for (const f of frames) {
    if (f.hidden) continue;
    let min = Infinity;
    for (const [j, a] of joints.sides.entries()) {
      const rot = f.rotation.clone();
      const hip = a.hip.clone().sub(f.pivot).applyQuaternion(rot).add(f.pivot).add(f.offset);
      const knee = a.knee
        .clone()
        .sub(a.hip)
        .applyQuaternion(rot.multiply(f.q[a.name + "足"]))
        .add(hip);
      const ankle = a.ankle
        .clone()
        .sub(a.knee)
        .applyQuaternion(rot.multiply(f.q[a.name + "ひざ"]))
        .add(knee);
      rot.multiply(f.q[a.name + "足首"]);
      for (const v of shoes[j]) min = Math.min(min, ankle.y + v.clone().applyQuaternion(rot).y);
    }
    const dy = (f.lift || 0) - min;
    f.offset.y += dy;
    for (const l of f.legs) l.goal.y += dy;
  }
}
