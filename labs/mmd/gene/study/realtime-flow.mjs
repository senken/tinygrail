// Wrist-centred pyramidal Lucas–Kanade. Coordinates in a tile move with the
// body wrist, so even fast arm swings leave only local motion to estimate.
const N = 96,
  mid = N / 2;
export function pyramid(gray) {
  const small = new Float32Array(mid * mid);
  for (let y = 0; y < mid; y++)
    for (let x = 0; x < mid; x++) {
      const i = 2 * (y * N + x);
      small[y * mid + x] = (gray[i] + gray[i + 1] + gray[i + N] + gray[i + N + 1]) / 4;
    }
  return [gray, small];
}
function pixel(a, w, x, y) {
  const u = x | 0,
    v = y | 0,
    i = v * w + u;
  x -= u;
  y -= v;
  return (a[i] * (1 - x) + a[i + 1] * x) * (1 - y) + (a[i + w] * (1 - x) + a[i + w + 1] * x) * y;
}
const patch = new Float32Array(49 * 3);
function step(a, b, w, x, y, dx, dy) {
  if (x < 5 || y < 5 || x >= w - 5 || y >= w - 5) return null;
  let xx = 0,
    xy = 0,
    yy = 0,
    k = 0;
  for (let v = -3; v <= 3; v++)
    for (let u = -3; u <= 3; u++) {
      const i = x + u,
        j = y + v;
      const gx = (pixel(a, w, i + 1, j) - pixel(a, w, i - 1, j)) * 0.5,
        gy = (pixel(a, w, i, j + 1) - pixel(a, w, i, j - 1)) * 0.5;
      patch[k++] = pixel(a, w, i, j);
      patch[k++] = gx;
      patch[k++] = gy;
      xx += gx * gx;
      xy += gx * gy;
      yy += gy * gy;
    }
  const det = xx * yy - xy * xy;
  if (det < 100 * (xx + yy) + 1) return null;
  let err = 0;
  for (let iter = 0; iter < 6; iter++) {
    if (x + dx < 4 || y + dy < 4 || x + dx >= w - 4 || y + dy >= w - 4) return null;
    let bx = 0,
      by = 0;
    k = err = 0;
    for (let v = -3; v <= 3; v++)
      for (let u = -3; u <= 3; u++) {
        const d = patch[k++] - pixel(b, w, x + u + dx, y + v + dy);
        bx += d * patch[k++];
        by += d * patch[k++];
        err += Math.abs(d);
      }
    const du = (bx * yy - by * xy) / det,
      dv = (by * xx - bx * xy) / det;
    dx += du;
    dy += dv;
    if (du * du + dv * dv < 0.01) break;
  }
  return err < 49 * 26 && Math.hypot(dx, dy) < 14 ? [dx, dy] : null;
}
export function flowPoint(a, b, x, y) {
  const coarse = step(a[1], b[1], mid, (x - 0.5) / 2, (y - 0.5) / 2, 0, 0);
  const f = step(a[0], b[0], N, x, y, coarse ? 2 * coarse[0] : 0, coarse ? 2 * coarse[1] : 0);
  if (!f) return null;
  const r = step(b[0], a[0], N, x + f[0], y + f[1], -f[0], -f[1]);
  return r && Math.hypot(f[0] + r[0], f[1] + r[1]) < 1.6 ? f : null;
}
function propagate(state, a, b, age) {
  if (!a || !b || age > 0.36 || Math.hypot(a.x - b.x, a.y - b.y) > N * 0.95) return null;
  const h = state.points;
  const moves = h.map((p) =>
    flowPoint(a.levels, b.levels, p[0] * a.w - a.x + mid, p[1] * a.h - a.y + mid)
  );
  const good = moves.filter(Boolean);
  if (good.length < 6 || ![0, 5, 9, 13, 17].some((k) => moves[k])) return null;
  const median = (j) => good.map((d) => d[j]).sort((x, y) => x - y)[good.length >> 1];
  const common = [median(0), median(1)];
  const scale = Math.min(
    0.009,
    Math.max(
      0.001,
      Math.hypot(h[9][4] - h[0][4], h[9][5] - h[0][5]) /
        Math.max(5, Math.hypot((h[9][0] - h[0][0]) * a.w, (h[9][1] - h[0][1]) * a.h))
    )
  );
  const points = [];
  for (let k = 0; k < 21; k++) {
    const p = h[k],
      d = moves[k] ?? common;
    const next = p.slice();
    next[0] += (b.x - a.x + d[0]) / a.w;
    next[1] += (b.y - a.y + d[1]) / a.h;
    if (!k) {
      next[0] = next[0] * 0.7 + (0.3 * b.x) / b.w;
      next[1] = next[1] * 0.7 + (0.3 * b.y) / b.h;
    } else {
      // Flow constrains projected motion only. Keep depth and bone lengths
      // from the last observed hand instead of fabricating a depth estimate.
      const parent = k % 4 === 1 ? 0 : k - 1,
        old = h[parent],
        base = points[parent];
      const dp = moves[parent] ?? common;
      const delta = [p[4] - old[4], p[5] - old[5], p[6] - old[6]];
      const length = Math.hypot(...delta);
      for (let i = 0; i < 2; i++)
        delta[i] += Math.max(-0.004, Math.min(0.004, (d[i] - dp[i]) * scale * 0.45));
      const gain = length / Math.max(1e-6, Math.hypot(...delta));
      for (let i = 0; i < 3; i++) next[i + 4] = base[i + 4] + delta[i] * gain;
    }
    points.push(next);
  }
  if (Math.hypot(points[0][0] * b.w - b.x, points[0][1] * b.h - b.y) > 14) return null;
  return { points, seed: state.seed, quality: (good.length / 21) * Math.exp(-age / 0.38) };
}

export function createFlow(matchHands) {
  const canvas = new OffscreenCanvas(2 * N, N),
    ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  let frames = [],
    epoch,
    session;
  function advance(i, j) {
    const prev = frames[i - 1],
      now = frames[i],
      state = prev.states[j];
    if (state && now.time - prev.time < 0.11)
      now.states[j] = propagate(state, prev.tiles[j], now.tiles[j], now.time - state.seed);
  }
  return {
    seed(data) {
      if (data.epoch !== epoch || data.session !== session) return;
      const i = frames.findIndex((f) => f.time === data.time);
      if (i < 0) return;
      const frame = frames[i];
      matchHands(frame.body, data.palms, frame.width, frame.height).forEach((points, j) => {
        if (!points) return;
        frame.states[j] = { points, seed: data.time, quality: 1 };
        for (let n = i + 1; n < frames.length; n++) {
          frames[n].states[j] = null;
          advance(n, j);
        }
      });
    },
    observe(image, body, tag) {
      if (tag.epoch !== epoch || tag.session !== session || !body) {
        frames = [];
        epoch = tag.epoch;
        session = tag.session;
      }
      if (!body) return;
      const { width, height } = tag,
        span = height * 0.24,
        w = (width * N) / span,
        h = (height * N) / span;
      ctx.drawImage(image, 0, 0);
      const tiles = [16, 15].map((k, j) => {
        const p = body[k];
        if (p[3] < 0.35) return null;

        return { x: p[0] * w, y: p[1] * h, w, h };
      });
      const pixels = ctx.getImageData(0, 0, N * 2, N).data;
      tiles.forEach((tile, j) => {
        if (!tile) return;
        const gray = new Float32Array(N * N);
        for (let y = 0; y < N; y++)
          for (let x = 0; x < N; x++) {
            const k = 4 * (y * 2 * N + j * N + x);
            gray[y * N + x] = (pixels[k] + 2 * pixels[k + 1] + pixels[k + 2]) * 0.25;
          }
        tile.levels = pyramid(gray);
      });
      const entry = { time: tag.time, body, width, height, tiles, states: [null, null] };
      frames.push(entry);
      while (frames.length > 26 || tag.time - frames[0].time > 0.42) frames.shift();
      if (frames.length > 1) for (const j of [0, 1]) advance(frames.length - 1, j);
      return entry.states;
    },
  };
}
