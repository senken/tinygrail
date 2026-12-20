import { Vector3 } from "three";

const deg = 180 / Math.PI;
const { max } = Math;

// Use a common physical scale along each rail. Adding more vertices
// around a kink must not make it pass the smoothness test.
function turns(points) {
  const step = 4;
  let prev = points[0],
    remaining = step;
  const sampled = [prev];
  for (let j = 1; j < points.length; j++) {
    const b = points[j];
    let span = prev.distanceTo(b);
    if (!Number.isFinite(span)) return { turn: Infinity, jump: Infinity };
    while (span >= remaining) {
      prev = prev.clone().lerp(b, remaining / span);
      sampled.push(prev);
      span -= remaining;
      remaining = step;
    }
    remaining -= span;
    prev = b;
  }
  let turn = 0,
    jump = 0,
    prior,
    dir;
  for (let j = 1; j < sampled.length; j++) {
    const next = sampled[j]
      .clone()
      .sub(sampled[j - 1])
      .normalize();
    if (dir) {
      const change = dir.clone().cross(next);
      turn = max(turn, dir.angleTo(next) * deg);
      if (prior) jump = max(jump, change.distanceTo(prior) * deg);
      prior = change;
    }
    dir = next;
  }
  return { turn, jump };
}

// Evaluate the final tessellated mesh, including the seam and the
// back of a thick leaf. Compare adjacent faces within each side,
// never across the intentionally sharp perimeter of the leaf.
export function auditTip(lock, raw, rows) {
  const surface = lock.surface,
    data = surface ? surface.trial(raw) : raw;
  const end = (surface ? surface.front / 13 : raw.length / 39) - 1;
  const steps = end / (raw.length / 39 - 1);
  const from = max(0, end - (rows + 1) * steps);
  const scale = lock.mesh.parent.scale;
  const at = (j, k, back = false) =>
    new Vector3()
      .fromArray(data, (surface ? surface.point(j, k, back) : j * 13 + k) * 3)
      .multiply(scale);
  const rails = [0, 6, 12].map((k) =>
    turns(Array.from({ length: end - from + 1 }, (_, j) => at(from + j, k)))
  );
  let fold = 0,
    peak = 0,
    where = 0;
  for (const back of surface && surface.point(1, 1, true) !== 14 ? [false, true] : [false]) {
    let prior = null,
      row = Array.from({ length: 13 }, (_, k) => at(from, k, back));
    const compare = (a, b, j) => {
      if (!a || !b) return;
      const angle = a.angleTo(b) * deg;
      if (!Number.isFinite(angle)) {
        fold++;
        return;
      }
      if (angle > peak) {
        peak = angle;
        where = j;
      }
      if (angle >= 90) fold++;
    };
    const normal = (a, b, c) => b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    for (let j = from + 1; j <= end; j++) {
      const next = Array.from({ length: 13 }, (_, k) => at(j, k, back));
      const bottom = [];
      let right = null;
      for (let k = 0; k < 12; k++) {
        const a = row[k],
          b = row[k + 1],
          c = next[k],
          d = next[k + 1];
        const alt = (j === end && k === 0) || (j === 1 && k === 11);
        const left = normal(a, c, alt ? b : d);
        const other = alt ? normal(b, c, d) : normal(a, d, b);
        const top = alt ? left : other;
        compare(prior?.[k], top, j);
        compare(left, other, j);
        compare(right, left, j);
        bottom.push(alt ? other : left);
        right = other;
      }
      row = next;
      prior = bottom;
    }
  }
  return {
    center: rails[1].turn,
    rail: max(rails[0].turn, rails[2].turn),
    jump: max(...rails.map((x) => x.jump)),
    normal: peak,
    fold,
    at: where - end,
  };
}

// Degrees. Rail changes are measured over equal four-unit chords, face
// angles on the actual mesh. A hard failure always vetoes pixel gains.
export function crease(q) {
  if (!Object.values(q).every(Number.isFinite) || q.fold) return "曲面翻折";
  if (q.normal > 22) return "相邻面突变";
  if (q.center > 20 || q.rail > 30) return "急弯";
  if (q.jump > 14) return "曲率突变";
  return null;
}
export function qualityPenalty(q) {
  return 0.055 * q.normal + 0.04 * q.rail + 0.09 * q.jump + 0.035 * q.center;
}
