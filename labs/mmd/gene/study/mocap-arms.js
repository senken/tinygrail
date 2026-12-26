import { matchHands } from "./mocap-detect.js";

// RTMW observes 2D positions only. Keep MediaPipe's depth and palm rotations
// separate. Choose one coherent elbow/wrist pair per side, never mix sides.
export function fuseArms(data, rows) {
  const aspect = data.width / data.height;
  const dist = (p, q) => Math.hypot((p[0] - q[0]) * aspect, p[1] - q[1]);
  const frames = data.frames.map((f) => (f.body ? { ...f, body: f.body.slice() } : f));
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
        candidates.push({ el, w, rt: true, cost: Math.max(-0.82, (2.35 - score) * 0.75) });
      }
      if (w[2] < 2.4 || el[2] < 2.2 || candidates.length === 1) {
        const predicted = bridge(i, scale, b);
        if (predicted) candidates.push(predicted);
      }
      const prev = paths.at(-1);
      for (const c of candidates) {
        if (palm) c.cost += Math.min(2, (dist(c.w, palm[0]) / scale) * 4);
        if (!prev?.length) continue;
        let best = Infinity;
        for (const a of prev) {
          const movement = (dist(c.w, a.w) + 0.6 * dist(c.el, a.el)) / scale;
          const v = a.cost + Math.min(3, (movement * data.fps) / 16) + (a.rt === c.rt ? 0 : 0.24);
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
  if (!/^BV[a-zA-Z0-9]{10}-\d+-q\d+$/.test(key)) return;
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
    return fuseArms(data, result.rows);
  } catch (e) {
    signal.throwIfAborted();
    console.warn("RTMW 复核不可用", e);
  }
}
