// Speeds in torso lengths per second, independent of frame size and crop.
// Fast attack, slow release keeps sampling through motion reversals.
const groups = {
  body: [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28],
  hands: [15, 16, 17, 18, 19, 20, 21, 22],
  face: [0, 2, 5, 7, 8],
};
const threshold = { body: [0.14, 1.2], hands: [0.35, 2.2], face: [0.12, 0.75] };
export function activity(prev, body, dt, aspect, levels) {
  if (!prev || !body || dt <= 0 || dt > 0.3) return { body: 1, hands: 1, face: 1 };
  const dist = (p, q) =>
    Math.hypot((p[0] - q[0]) * aspect, p[1] - q[1], (p[2] - q[2]) * 0.16 * aspect);
  const torso = Math.max(0.1, (dist(body[11], body[23]) + dist(body[12], body[24])) / 2);
  const next = {};
  for (const [kind, indices] of Object.entries(groups)) {
    const speeds = indices
      .filter((i) => Math.min(body[i][3], prev[i][3]) > 0.35)
      .map((i) => dist(body[i], prev[i]) / (torso * dt))
      .sort((a, b) => b - a);
    const [floor, peak] = threshold[kind];
    const speed = speeds.length ? (speeds[0] + (speeds[1] ?? speeds[0])) / 2 : floor;
    next[kind] = Math.min(
      1,
      Math.max((speed - floor) / (peak - floor), levels[kind] * Math.exp(-dt / 0.19))
    );
  }
  return next;
}
export function targetRate(kind, limit, input, levels, adaptive) {
  const upper = Math.min(limit, input);
  if (!adaptive) return upper;
  const lower = Math.min(upper, { body: 15, hands: 4, face: 10 }[kind]);
  return lower + (upper - lower) * levels[kind];
}
// Keep fractional cadence on e.g. a 25 fps stream, never queue catch-up work.
export function due(lane, time, hz) {
  if (lane.busy || time + 0.001 < lane.next) return false;
  const period = 1 / hz;
  lane.next = lane.next + period > time + 0.001 ? lane.next + period : time + period;
  return true;
}
