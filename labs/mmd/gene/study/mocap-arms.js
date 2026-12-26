import { matchHands } from "./mocap-detect.js";

// RTMW observes 2D positions only. Keep MediaPipe's depth and palm rotations
// separate. Choose one coherent elbow/wrist pair per side, never mix sides.
export function fuseArms(data, rows, motion) {
  const aspect = data.width / data.height;
  const dist = (p, q) => Math.hypot((p[0] - q[0]) * aspect, p[1] - q[1]);
  const frames = data.frames.map((f) => (f.body ? { ...f, body: f.body.slice() } : f));
  // A back view sometimes flips only one detector's left/right convention.
  // Associate the complete chain (including its flow and tips) to the
  // shoulder of the fitted torso; never sort by wrist x during a crossing.
  const reversed = new Set();
  if (motion) {
    const aligned = motion.slice();
    rows = rows.map((row, i) => {
      const b = data.frames[i].body;
      if (!b) return row;
      const same = dist(row[0], b[11]) + dist(row[1], b[12]);
      const cross = dist(row[0], b[12]) + dist(row[1], b[11]);
      if (cross + 0.035 >= same || cross > 0.085) return row;
      reversed.add(i);
      const [cam, l, r] = motion[i];
      aligned[i] = [cam, [r[0], l[1], r[2], r[3]], [l[0], r[1], l[2], l[3]]];
      return [
        row[1],
        row[0],
        row[3],
        row[2],
        row[5],
        row[4],
        row[7],
        row[6],
        ...row.slice(29),
        ...row.slice(8, 29),
      ];
    });
    motion = aligned;
  }
  const turning = new Set();
  for (const i of reversed) {
    const span = Math.round(0.25 * data.fps);
    for (let n = i - span; n <= i + span; n++) turning.add(n);
  }
  const changed = new Set();
  for (const j of [0, 1]) {
    const k = 11 + j,
      hand = 8 + 21 * j;
    const paths = [];
    // Bridge brief limb swaps only when two strong observations agree.
    // The interpolated arm competes with both measurements in the same path.
    function bridge(i, scale, b) {
      const radius = Math.ceil(0.2 * data.fps);
      const anchor = (step) => {
        for (let n = 1; n <= radius; n++) {
          const a = rows[i + step * n];
          if (!a) break;
          if (a[2 + j][2] > 2.5 && a[4 + j][2] > 2.8 && dist(a[j], b[k]) < scale * 0.45)
            return { a, n };
        }
      };
      const l = anchor(-1),
        r = anchor(1);
      if (!l || !r || l.n + r.n > radius + 1) return;
      const mid = (id) => [0, 1].map((n) => (l.a[id][n] * r.n + r.a[id][n] * l.n) / (l.n + r.n));
      if (dist(l.a[4 + j], r.a[4 + j]) > scale * 0.45 || dist(l.a[2 + j], r.a[2 + j]) > scale * 0.4)
        return;
      return { w: mid(4 + j), el: mid(2 + j), rt: true, cost: -0.36 };
    }
    for (const [i, f] of data.frames.entries()) {
      const b = f.body,
        r = rows[i];
      if (!b) {
        paths.push([]);
        continue;
      }
      const scale = Math.max(0.07, (dist(b[11], b[23]) + dist(b[12], b[24])) / 2);
      const palm = matchHands(b, f.palms, data.width, data.height)[1 - j];
      const candidates = [
        { el: b[k + 2], w: b[k + 4], cost: 0.6 * (1 - b[k + 4][3]) + 0.2 * (1 - b[k + 2][3]) },
      ];
      const el = r[2 + j],
        w = r[4 + j];
      // These are SimCC peak scores from the 384x288 RTMW checkpoint,
      // not calibrated probabilities or MediaPipe visibility values.
      if (
        dist(b[k], r[j]) < scale * 0.6 &&
        el[2] > 1.1 &&
        w[2] > 1.15 &&
        dist(el, b[k]) < scale * 1.06 &&
        dist(el, w) < scale * 0.99
      ) {
        const score = Math.min(w[2], el[2] + 0.45);
        let cost = Math.max(-0.82, (2.35 - score) * 0.75);
        // Repeated support on the segmented silhouette can outweigh a
        // low peak on one blurred frame. Do not smooth the wrist itself.
        if (reversed.has(i) && motion[i][1 + j][0] > 0.4 && score < 2.8) {
          const radius = Math.max(2, Math.round(0.13 * data.fps));
          let votes = 0;
          for (let n = Math.max(0, i - radius); n <= Math.min(i + radius, rows.length - 1); n++) {
            const a = rows[n];
            if (
              n !== i &&
              a[4 + j][2] > 1.55 &&
              motion[n][1 + j][0] > 0.35 &&
              dist(a[4 + j], w) < scale * 0.22 &&
              dist(a[2 + j], el) < scale * 0.3
            )
              votes++;
          }
          if (votes >= radius) cost = Math.min(cost, -0.48);
        }
        candidates.push({ el, w, rt: true, cost });
      }
      if (w[2] < 2.4 || el[2] < 2.2 || candidates.length === 1) {
        const predicted = bridge(i, scale, b);
        if (predicted) candidates.push(predicted);
      }
      const observation = motion?.[i];
      const camera = observation?.[0];
      const transport = (p) =>
        camera
          ? [
              camera[0] * p[0] + camera[1] * p[1] + camera[2],
              camera[3] * p[0] + camera[4] * p[1] + camera[5],
            ]
          : p;
      if (observation) {
        const [rtMask, mpMask, left, right] = observation[1 + j];
        const traces = [left, right]
          .filter(Boolean)
          .map((t) => ({ el: t.slice(0, 2), w: t.slice(2, 4), age: t[4] }));
        // A stable patch on the collar can masquerade as the wrist of
        // an outstretched arm. Avoid rewarding flow pinned to the torso.
        const center = [0, 1].map((n) => (b[11][n] + b[12][n]) * 0.5);
        for (let n = traces.length - 1; n >= 0; n--) {
          const t = traces[n];
          if (dist(t.w, center) < 0.38 * scale && dist(t.el, center) < 0.58 * scale)
            traces.splice(n, 1);
        }
        // A missed mask alone cannot veto a hand, especially a white glove.
        // A reliable neighbouring track may dispute a stationary background lock.
        for (const c of candidates) {
          const prob = c.rt ? rtMask : mpMask;
          if (prob < 0.18 && traces.length) c.cost += 0.2;
          for (const t of traces) {
            const miss = (dist(c.w, t.w) + 0.5 * dist(c.el, t.el)) / scale;
            c.cost += Math.min(0.65, miss * 1.8) * Math.exp((-t.age / data.fps) * 6);
          }
        }
        const [l, r] = traces;
        const agree = r && dist(l.w, r.w) < scale * 0.32 && dist(l.el, r.el) < scale * 0.32;
        if (
          agree ||
          (l && !r && l.age <= Math.ceil(data.fps * 0.1) && (w[2] < 2.4 || rtMask < 0.25))
        ) {
          const blend = (id) =>
            agree ? l[id].map((x, n) => (x * r.age + r[id][n] * l.age) / (l.age + r.age)) : l[id];
          const wrist = blend("w"),
            elbow = blend("el");
          if (
            dist(elbow, b[k]) < scale * 1.06 &&
            dist(wrist, elbow) < scale * 0.99 &&
            candidates.every((c) => dist(c.w, wrist) > 0.06 * scale)
          )
            candidates.push({
              w: wrist,
              el: elbow,
              rt: true,
              flow: true,
              cost: agree ? -0.38 : 0.19,
            });
        }
      }
      const prev = paths.at(-1);
      for (const c of candidates) {
        if (palm) c.cost += Math.min(2, (dist(c.w, palm[0]) / scale) * 4);
        if (!prev?.length) continue;
        let best = Infinity;
        for (const a of prev) {
          const movement = (dist(c.w, transport(a.w)) + 0.6 * dist(c.el, transport(a.el))) / scale;
          const travel =
            camera && reversed.has(i)
              ? Math.min(8, (movement * data.fps) / 8)
              : Math.min(3, (movement * data.fps) / 16);
          const jump =
            camera && turning.has(i)
              ? Math.min(4, Math.max(0, (dist(c.w, transport(a.w)) / scale) * data.fps - 17) * 0.19)
              : 0;
          const v = a.cost + travel + jump + (a.rt === c.rt ? 0 : 0.24);
          if (v < best) {
            best = v;
            c.from = a;
          }
        }
        c.cost += best;
      }
      paths.push(candidates);
    }
    let pick;
    for (let i = frames.length - 1; i >= 0; i--) {
      const options = paths[i];
      if (!options.length) {
        pick = null;
        continue;
      }
      const c = pick ?? options.reduce((a, b) => (a.cost < b.cost ? a : b));
      pick = c.from;
      if (!c.rt) continue;
      if (c.flow) frames[i].flow = true;
      changed.add(i);
      const b = frames[i].body,
        r = rows[i],
        shoulder = b[k],
        old = b[k + 4];
      const unit = Math.max(0.07, dist(shoulder, b[23 + j]));
      const delta = Math.min(1, (dist(old, c.w) / unit) * 2);
      function place(id, p) {
        const v = b[id].slice();
        v[0] = p[0];
        v[1] = p[1];
        v[3] = Math.max(0.65, v[3]);
        // A stale world-space arm can still force a corrected 2D wrist
        // across the chest. Rebase on the tracked shoulder on disagreement.
        for (const n of [0, 1]) {
          const target = shoulder[4 + n] + ((p[n] - shoulder[n]) * (n ? 1 : aspect) * 0.48) / unit;
          v[n + 4] += (target - v[n + 4]) * delta;
        }
        v[6] += (shoulder[6] - v[6]) * 0.78 * delta;
        b[id] = v;
      }
      place(k + 2, c.el);
      place(k + 4, c.w);
      for (const [offset, tip] of [
        [6, 20],
        [8, 8],
        [10, 4],
      ]) {
        const p = r[hand + tip];
        const prev = b[k + offset];
        place(
          k + offset,
          p[2] > 1.4 && dist(p, c.w) < unit * 0.48
            ? p
            : [0, 1].map((n) => c.w[n] + prev[n] - old[n])
        );
      }
    }
  }
  return { original: data, enhanced: { ...data, frames }, count: changed.size };
}

export async function armReview(key, data, signal) {
  if (!/^BV[a-zA-Z0-9]{10}-\d+(?:-q\d+)?$/.test(key)) return;
  try {
    const res = await fetch(new URL("../mocap/" + key + ".arms.json", import.meta.url), {
      signal,
      cache: "no-store",
    });
    if (!res.ok) return;
    const result = await res.json();
    if (
      ["width", "height", "fps", "crop"].some((k) => result[k] !== data[k]) ||
      result.rows?.length !== data.frames.length ||
      !result.rows.every(
        (r) => r.length === 50 && r.every((p) => p.length === 3 && p.every(Number.isFinite))
      )
    )
      return;
    const poses = result.videoPose3D;
    if (
      !Array.isArray(poses) ||
      poses.length !== data.frames.length ||
      !poses.every(
        (row) =>
          Array.isArray(row) &&
          row.length === 17 &&
          row.every((v) => Array.isArray(v) && v.length === 4 && v.every(Number.isFinite))
      )
    )
      delete result.videoPose3D;
    const dual = fuseArms(data, result.rows);
    if (
      result.lower?.length === data.frames.length &&
      result.lower.every(
        (r) => r.length === 15 && r.every((p) => p.length === 3 && p.every(Number.isFinite))
      )
    )
      dual.lower = result;
    if (result.motion?.length !== data.frames.length) return dual;
    const flow = fuseArms(data, result.rows, result.motion);
    return {
      ...flow,
      lower: dual.lower,
      dual: dual.enhanced,
      dualCount: dual.count,
      flowCount: flow.enhanced.frames.filter((f) => f.flow).length,
    };
  } catch (e) {
    signal.throwIfAborted();
    console.warn("RTMW 复核不可用", e);
  }
}
