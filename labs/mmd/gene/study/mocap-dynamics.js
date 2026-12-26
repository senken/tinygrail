import { Vector3 as V, MathUtils } from "three";
const { smoothstep, clamp } = MathUtils;
const median = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];

// Revisit the raw detections before the standing-leg and slow-wrist
// assumptions have discarded the tips of a reach or a folded shin.
export function observeMotion(data, { rows, lower }, hands) {
  const aspect = data.width / data.height;
  const distance = (a, b) => Math.hypot((a[0] - b[0]) * aspect, a[1] - b[1]);
  const window = Math.max(1, Math.round(data.fps * 0.065));
  const heights = rows.map(
    (r, i) => Math.max(lower[i][7][1], lower[i][8][1]) - (r[6][1] + r[7][1]) * 0.5
  );
  const normal = median(heights.filter((x) => x > 0.1 && x < 0.85));
  if (!normal) return data;
  for (const [i, f] of data.frames.entries()) {
    if (!f.body || !f.shoeTrust) continue;
    const b = f.body,
      r = rows[i],
      l = lower[i];
    const span = heights[i];
    if (span < normal * 0.64 || span > normal * 1.5) continue;
    const start = Math.max(0, i - window),
      end = Math.min(rows.length - 1, i + window);
    // Use the same labels as lowerTrack. A projected hip pair crosses
    // briefly during many kicks without any actual exchange of support.
    const reversed = f.turn && r[6][0] < r[7][0] !== Math.cos(f.turn.angle) < 0;
    const torso = (r[6][1] + r[7][1] - r[0][1] - r[1][1]) * 0.5;
    if (torso < span * 0.31 || torso > span * 0.96) continue;
    for (let s = 0; s < 2; s++) {
      const j = reversed ? s : 1 - s;
      const h = l[8 - s],
        a = l[7 + s],
        k = l[5 + s];
      const rise = (h[1] - a[1]) / span;
      if (rise > 0.075 && rise < 1.1 && a[2] > 1.45 && h[2] > 2.8 && k[2] > 1.4 && h[1] < 1.01) {
        const near = [];
        for (let n = start; n <= end; n++) {
          const point = lower[n][7 + s],
            base = lower[n][8 - s];
          if (
            point[2] > 1.4 &&
            base[2] > 2.5 &&
            distance(point, a) < span * 0.32 &&
            distance(h, base) < span * 0.17 &&
            base[1] - point[1] > span * 0.055
          )
            near.push(n);
        }
        if (near.length >= Math.max(2, window + 1)) {
          const up = median(near.map((n) => (lower[n][8 - s][1] - lower[n][7 + s][1]) / span));
          const x = median(
            near.map((n) => ((lower[n][7 + s][0] - rows[n][6 + s][0]) * aspect) / span)
          );
          const fold = clamp((k[1] - a[1]) / span, -0.6, 0.5);
          const weight = smoothstep(up, 0.07, 0.22);
          f.kick = { j, up: clamp(up, 0, 0.91), x: clamp(x, -0.97, 0.97), fold, weight };
          // Keep the support side intact. Only update the observed knee
          // and ankle; a hidden toe is not an independent ground contact.
          for (const [id, p] of [
            [26 - j, k],
            [28 - j, a],
          ]) {
            const v = (b[id] = b[id].slice());
            for (let n = 0; n < 2; n++) v[n] += (p[n] - v[n]) * weight;
            v[3] = Math.max(v[3], 0.66 * weight);
          }
        }
      }
      if (!hands || f.turn?.weight > 0.55) continue;
      const w = r[4 + s],
        e = r[2 + s],
        shoulder = r[s];
      const reach = distance(w, shoulder) / torso;
      if (
        w[2] < 1.95 ||
        e[2] < 1.45 ||
        reach < 0.84 ||
        reach > 1.64 ||
        distance(e, w) > torso * 0.95 ||
        distance(shoulder, e) > torso * 0.95 ||
        distance(shoulder, b[11 + s]) > torso * 0.42
      )
        continue;
      let votes = 0;
      for (let n = start; n <= end; n++) {
        const v = rows[n][4 + s];
        if (v[2] > 1.7 && distance(v, w) < torso * 0.57 && distance(v, rows[n][s]) > torso * 0.76)
          votes++;
      }
      if (votes < Math.max(2, window + 1)) continue;
      const old = b[15 + s];
      const gain = smoothstep(reach, 0.84, 1.18) * smoothstep(w[2], 1.9, 2.65);
      if (gain < 0.05 || distance(old, b[11 + s]) > distance(w, shoulder) + 0.1 * torso) continue;
      f.reaches ??= [null, null];
      f.reaches[1 - s] = {
        x: ((w[0] - shoulder[0]) * aspect) / torso,
        y: (shoulder[1] - w[1]) / torso,
        gain,
      };
      for (const k of [13 + s, 15 + s, 17 + s, 19 + s, 21 + s]) {
        const p = k === 13 + s ? e : w;
        const v = (b[k] = b[k].slice());
        for (let n = 0; n < 2; n++) {
          const target = k <= 16 ? p[n] : w[n] + v[n] - old[n];
          v[n] += gain * (target - v[n]);
          v[4 + n] +=
            gain *
            (((v[n] - b[11 + s][n]) * (n ? 1 : aspect) * 0.48) / torso +
              b[11 + s][4 + n] -
              v[4 + n]);
        }
        v[6] += gain * 0.65 * (b[11 + s][6] - v[6]);
        v[3] = Math.max(v[3], gain * 0.9);
      }
    }
  }
  // Ignore a one-frame ankle dropout between two observations of the
  // same swing. Neither a jump nor a change of foot can enter this gap.
  for (let i = 1; i < data.frames.length - 1; i++) {
    const f = data.frames[i],
      a = data.frames[i - 1].kick,
      b = data.frames[i + 1].kick;
    if (f.kick || !f.shoeTrust || !a || !b || a.j !== b.j || Math.min(a.weight, b.weight) < 0.7)
      continue;
    f.kick = {
      j: a.j,
      up: (a.up + b.up) / 2,
      x: (a.x + b.x) / 2,
      fold: (a.fold + b.fold) / 2,
      weight: Math.min(a.weight, b.weight),
    };
  }
  // Join short gaps between two consistent reach observations. Transfer
  // their direction rather than extrapolating the hand through a reversal.
  if (hands)
    for (const side of [0, 1]) {
      let prev;
      for (let i = 0; i < data.frames.length; i++) {
        const f = data.frames[i],
          reach = f.reaches?.[side];
        if (!f.body || f.turn?.weight > 0.55) {
          prev = undefined;
          continue;
        }
        if (!reach || reach.gain < 0.45) continue;
        if (prev !== undefined && i - prev <= Math.ceil(0.21 * data.fps)) {
          const first = data.frames[prev].reaches[side];
          if (Math.hypot(first.x - reach.x, first.y - reach.y) < 0.95) {
            for (let n = prev + 1; n < i; n++) {
              const at = data.frames[n];
              const t = (n - prev) / (i - prev);
              at.reaches ??= [null, null];
              at.reaches[side] = {
                x: first.x + (reach.x - first.x) * t,
                y: first.y + (reach.y - first.y) * t,
                gain: Math.min(first.gain, reach.gain) * 0.82,
              };
            }
          }
        }
        prev = i;
      }
    }
  return data;
}

// Form a swing ankle target on the measured side of the body. A short
// projected shin with the ankle above the knee points behind the thigh.
export function prepareKick(f, joints) {
  if (!f.kick || f.hidden || f.hop?.lift) return;
  const { j, up, x, fold, weight } = f.kick;
  const leg = f.legs[j],
    base = f.legs[1 - j],
    a = joints.sides[j];
  const length = a.hip.distanceTo(a.knee) + a.knee.distanceTo(a.ankle);
  const hip = a.hip.clone().sub(f.pivot).applyQuaternion(f.rotation).add(f.pivot).add(f.offset);
  const forward = new V(0, 0, 1).applyQuaternion(f.rotation).setY(0).normalize();
  const bent = smoothstep(fold, -0.28, 0.04);
  const goal = leg.goal.clone();
  // For a tucked heel, the skirt can hide the ankle entirely. Compress
  // the uncertain upper range, and let the shank extend backwards.
  const height = up - 0.58 * Math.max(0, up - 0.48) * bent;
  goal.y = length * height;
  goal.x = hip.x + x * length;
  const sideways = smoothstep(Math.abs(x), 0.25, 0.52);
  const rear = hip.z - forward.z * length * (0.26 + 0.27 * bent);
  goal.z += bent * (rear - goal.z);
  goal.z += (hip.z - goal.z) * sideways * (1 - bent) * 0.9;
  leg.goal.lerp(goal, weight);
  leg.knee.lerp(
    hip
      .clone()
      .addScaledVector(forward, length * 0.42)
      .add(new V(x * length * 0.42, -length * 0.32, 0)),
    weight * bent
  );
  leg.swing = weight;
  leg.lock *= 1 - weight;
  if (weight > 0.5) {
    leg.planted = null;
    leg.phase = "悬空";
    leg.pitch = 0;
  }
  base.support = weight;
}

// A rotating shoe turns about its forefoot. Share a short world-space
// anchor between neighbouring single-support frames; never pin a landing.
export function pinSupport(frames, points, fps) {
  const radius = Math.max(2, Math.round(fps * 0.24));
  for (const j of [0, 1]) {
    const track = frames.map((f) => {
      const l = f.legs[j];
      if (!l.support || f.hidden || f.hop?.lift) return null;
      const point = points[j][1].clone().applyQuaternion(l.facing);
      return l.goal.clone().add(point);
    });
    for (let start = 0; start < track.length; ) {
      if (!track[start]) {
        start++;
        continue;
      }
      let end = start;
      while (
        end + 1 < track.length &&
        track[end + 1] &&
        end - start < 2 * radius &&
        track[end + 1].distanceTo(track[start]) < 90
      )
        end++;
      const segment = track.slice(start, end + 1);
      const anchor = new V(median(segment.map((p) => p.x)), 0, median(segment.map((p) => p.z)));
      for (let i = start; i <= end; i++) {
        const f = frames[i],
          l = f.legs[j];
        const edge = smoothstep(Math.min(i - start + 1, end - i + 1), 0, Math.max(1, fps * 0.08));
        const gain = l.support * edge;
        if (!gain) continue;
        const diff = anchor.clone().sub(track[i]).setY(0).clampLength(0, 40);
        l.goal.addScaledVector(diff, gain);
        // Feed the same pivot to the centre-of-mass pass. Allow the sole
        // to yaw around it; balance() uses the planted forefoot.
        l.planted = l.facing.clone();
        l.pivotWeight = gain;
        l.lock = Math.max(l.lock, gain);
      }
      start = end + 1;
    }
  }
}

export function reachTarget(f, j, a, start, target) {
  const obs = f.reaches?.[j];
  if (!obs) return;
  const length = a.arm.distanceTo(a.elbow) + a.elbow.distanceTo(a.wrist);
  const view = f.rotation.clone().multiply(f.q.上半身);
  const vec = target.clone().sub(start).applyQuaternion(view);
  const reach = new V(obs.x, obs.y, 0).multiplyScalar(length * 0.79);
  reach.clampLength(0, length * 0.995);
  const z = Math.sqrt(Math.max(0, length * length - reach.lengthSq()));
  reach.z = clamp(vec.z, -z, z);
  target.lerp(reach.applyQuaternion(view.invert()).add(start), obs.gain * 0.9);
}
