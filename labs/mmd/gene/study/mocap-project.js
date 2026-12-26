import { Vector3 as V, Quaternion as Q, MathUtils } from "three";
const { smoothstep } = MathUtils;
const delta = (a, b, q) => b.clone().sub(a).applyQuaternion(q);
const xy = (v) => v.clone().setZ(0);

// Weak perspective in a local frame. Match the source actor's proportions
// instead of trying to stretch the avatar to the pixel length of a limb.
function arm(f, a, j, obs) {
  const p = f.arms[j],
    view = f.rotation.clone().multiply(f.q.上半身);
  const length = a.arm.distanceTo(a.elbow) + a.elbow.distanceTo(a.wrist);
  const fk = () => {
    const elbow = delta(a.arm, a.elbow, p.up).applyQuaternion(view);
    const wrist = delta(a.elbow, a.wrist, p.fore).applyQuaternion(view).add(elbow);
    return [elbow, wrist];
  };
  const target = obs.points.map((v) => v.clone().multiplyScalar(length));
  const initial = [p.up.clone(), p.fore.clone()];
  const measure = () => {
    const [e, w] = fk();
    return [target[0].clone().sub(xy(e)), target[1].clone().sub(xy(w))];
  };
  const error = ([e, w]) => Math.sqrt(0.3 * e.lengthSq() + 0.7 * w.lengthSq()) / length;
  const step = ([e, w], gain) => {
    const [elbow, wrist] = fk();
    const upper = p.up.clone(),
      fore = p.fore.clone();
    const rotate = (q, base, from, d) => {
      const next = from.clone().addScaledVector(d, gain);
      // Allow depth to shrink as a foreshortened segment straightens.
      const z = Math.sqrt(Math.max(0, from.lengthSq() - next.x ** 2 - next.y ** 2));
      next.z = Math.sign(from.z) * Math.min(Math.abs(from.z), z);
      const reach = target[1].length() / length;
      next.z *= 1 - 0.68 * gain * smoothstep(reach, 0.84, 0.99);
      if (next.length() < from.length() * 0.35) return;
      const inv = view.clone().invert();
      q.premultiply(
        new Q().setFromUnitVectors(
          from.clone().applyQuaternion(inv).normalize(),
          next.applyQuaternion(inv).normalize()
        )
      );
      q.rotateTowards(base, Math.max(0, q.angleTo(base) - 0.94 * obs.trust));
    };
    rotate(p.up, initial[0], elbow, e.clone().lerp(w, 0.33));
    rotate(
      p.fore,
      initial[1],
      wrist.sub(elbow),
      w.clone().sub(fk()[0].sub(elbow).divideScalar(gain))
    );
    return () => {
      p.up.copy(upper);
      p.fore.copy(fore);
    };
  };
  return {
    measure,
    error,
    step,
    finish() {
      if (!f.matched[j]) {
        const moved = p.fore.clone().multiply(initial[1].clone().invert()).multiply(p.palm);
        p.palm.slerp(moved, 0.75 * obs.trust);
      }
    },
  };
}

function ankle(f, a, j, obs, solveLegs) {
  const l = f.legs[j],
    length = a.hip.distanceTo(a.knee) + a.knee.distanceTo(a.ankle);
  const initial = l.goal.clone(),
    pole = l.knee.clone();
  const measure = () => {
    const q = f.rotation.clone().multiply(f.q[a.name + "足"]);
    const thigh = delta(a.hip, a.knee, q);
    const shin = thigh.clone().add(delta(a.knee, a.ankle, q.multiply(f.q[a.name + "ひざ"])));
    const height =
      shin.y + delta(f.pivot, a.hip, f.rotation).y + f.pivot.y + f.offset.y - a.ankle.y;
    return [
      new V(obs.x * length - shin.x, obs.y * length - height, 0),
      new V(obs.kx * length - thigh.x, obs.ky * length - thigh.y, 0),
    ];
  };
  const error = ([v, k]) => Math.sqrt(0.75 * v.lengthSq() + 0.25 * k.lengthSq()) / length;
  const step = ([d, k], gain) => {
    const prev = l.goal.clone(),
      last = l.knee.clone();
    const tilt = l.knee
      .clone()
      .addScaledVector(k, gain)
      .sub(pole)
      .clampLength(0, length * 0.11 * obs.trust);
    l.knee.copy(pole).add(tilt);
    const offset = l.goal
      .clone()
      .addScaledVector(d, gain)
      .sub(initial)
      .clampLength(0, length * 0.16 * obs.trust);
    l.goal.copy(initial).add(offset);
    l.goal.y = Math.max(initial.y * 0.88, l.goal.y);
    solveLegs(f);
    return () => {
      l.goal.copy(prev);
      l.knee.copy(last);
      solveLegs(f);
    };
  };
  return { measure, error, step };
}

export function* reproject(
  frames,
  joints,
  solveLegs,
  { rows, lower, width, height, rounds, hands, report },
  fps
) {
  const aspect = width / height;
  const pairs = [];
  const tracks = [[], [], [], []];
  for (const [i, f] of frames.entries()) {
    if (f.hidden || f.hop?.lift || !f.shoeTrust) continue;
    const r = rows[i],
      l = lower[i];
    const span = Math.max(l[7][1], l[8][1]) - (r[6][1] + r[7][1]) / 2;
    const torso = (r[6][1] + r[7][1] - r[0][1] - r[1][1]) / 2;
    if (span < 0.1 || torso < span * 0.31 || torso > span * 0.96) continue;
    const add = (k, obs, solver) => {
      const item = {
        i,
        k,
        trust: obs.trust,
        marker: obs.points?.[1] ?? new V(obs.x, obs.y, 0),
        ...solver,
      };
      item.before = item.error(item.measure());
      if (item.before > 0.82 || !Number.isFinite(item.before)) return;
      tracks[k][i] = item;
    };
    for (const [j, a] of joints.sides.entries()) {
      const s = 1 - j;
      if (hands && !f.turn?.weight) {
        const sh = r[s],
          el = r[2 + s],
          w = r[4 + s];
        const point = (p) =>
          new V((p[0] - sh[0]) * aspect, sh[1] - p[1], 0).multiplyScalar(0.82 / torso);
        const e = point(el),
          v = point(w);
        const other = r[5 - s];
        // Preserve two-handed contacts, especially when only one wrist is visible.
        const apart = other[2] > 1.7 ? smoothstep(point(other).distanceTo(v), 0.11, 0.32) : 1;
        const trust =
          apart *
          smoothstep(w[2], 1.85, 2.65) *
          smoothstep(el[2], 1.38, 2.25) *
          smoothstep(v.length(), 0.51, 0.83);
        if (
          trust > 0.12 &&
          sh[2] > 1.7 &&
          e.length() < 0.78 &&
          e.distanceTo(v) < 0.75 &&
          v.length() < 1.31
        ) {
          const obs = { trust, points: [e.clampLength(0, 0.52), v.clampLength(0, 0.996)] };
          add(j, obs, arm(f, a, j, obs));
        }
      }
      if (f.kick?.j === j && f.legs[j].swing > 0.25) {
        const reversed = f.turn && r[6][0] < r[7][0] !== Math.cos(f.turn.angle) < 0;
        const side = reversed ? j : s;
        const p = l[7 + side],
          base = l[8 - side];
        const y = (base[1] - p[1]) / span,
          x = ((p[0] - r[6 + side][0]) * aspect) / span;
        if (
          p[2] < 1.8 ||
          base[2] < 2.6 ||
          Math.abs(y - f.kick.up) > 0.14 ||
          Math.abs(x - f.kick.x) > 0.16
        )
          continue;
        const knee = l[5 + side],
          hip = r[6 + side];
        if (knee[2] < 1.7) continue;
        const obs = {
          x,
          kx: ((knee[0] - hip[0]) * aspect) / span,
          ky: (hip[1] - knee[1]) / span,
          y: Math.min(0.62, y),
          trust:
            f.kick.weight * smoothstep(p[2], 1.7, 3.1) * (1 - 0.75 * smoothstep(y, 0.48, 0.73)),
        };
        add(2 + j, obs, ankle(f, a, j, obs, solveLegs));
      }
    }
  }
  // A dropped marker cannot justify a correction on its own. Taper the
  // correction at each end of a supported run and smooth residuals in time.
  const radius = Math.max(1, Math.round(fps * 0.05));
  for (const track of tracks)
    for (const item of track) {
      if (!item) continue;
      const near = track
        .slice(Math.max(0, item.i - radius), item.i + radius + 1)
        .filter((p) => p && item.marker.distanceTo(p.marker) < 0.48);
      if (near.length <= radius) continue;
      item.near = near;
      item.gain =
        item.trust * smoothstep(item.before, 0.025, 0.12) * (near.length / (2 * radius + 1));
      if (item.gain > 0.02) pairs.push(item);
    }
  const mean = () =>
    pairs.reduce((s, p) => s + p.error(p.measure()), 0) / Math.max(1, pairs.length);
  const history = [mean()];
  for (let n = 0; n < rounds && pairs.length; n++) {
    yield "骨架反投影 · " + (n + 1) + " / " + rounds;
    for (const p of pairs) p.diff = p.measure();
    for (const p of pairs) {
      const current = p.error(p.diff);
      if (current < 0.012) continue;
      const smoothed = p.diff.map((v, k) => {
        const d = v.clone().multiplyScalar(3);
        let weight = 3;
        for (const q of p.near) {
          if (p === q || !q.diff) continue;
          const w = q.trust / Math.abs(p.i - q.i);
          d.addScaledVector(q.diff[k], w);
          weight += w;
        }
        return d.divideScalar(weight);
      });
      const undo = p.step(smoothed, 0.53 * p.gain);
      if (!(p.error(p.measure()) < current)) undo();
    }
    history.push(mean());
  }
  for (const p of pairs) p.finish?.();
  return () => {
    const events = [];
    for (const p of pairs) {
      const after = p.error(p.measure());
      const unresolved = after > 0.25;
      if (p.before - after > 0.025 || unresolved)
        events.push({ i: p.i, k: p.k, before: p.before, after, unresolved });
    }
    const parts = [0, 2].map((k) => {
      const selected = pairs.filter((p) => p.k === k || p.k === k + 1);
      const avg = (fn) => selected.reduce((s, p) => s + fn(p), 0) / Math.max(1, selected.length);
      return [selected.length, avg((p) => p.before), avg((p) => p.error(p.measure()))];
    });
    report({ history, count: pairs.length, events, parts, final: mean() });
  };
}
