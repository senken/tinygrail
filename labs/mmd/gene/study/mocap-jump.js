import { MathUtils } from "three";

const { clamp, smoothstep } = MathUtils;
const gravity = 9.81;

// Projected positions are in metres, positive up. A toe pivot raises the
// ankle without lifting the sole, and a turning dancer can swap ankles.
// Look for a shared impulse in the trunk and both toes around a local peak.
export function planHops(frames, fps, scale) {
  const radius = Math.round(fps * 0.28),
    half = Math.max(1, Math.round(fps * 0.05));
  const h = frames.map((f) => f.hip.y);
  const s = frames.map((f, i) => h[i] + (f.points[11].y + f.points[12].y) * 0.5);
  const trunk = h.map((y, i) => 0.7 * y + 0.3 * s[i]);
  const peaks = [];
  for (let i = radius; i + radius < frames.length; i++) {
    const top = trunk[i];
    if (top <= trunk[i - 1] || top < trunk[i + 1]) continue;
    const pre = trunk.slice(i - radius, i),
      post = trunk.slice(i + 1, i + radius + 1);
    const low = i - radius + pre.indexOf(Math.min(...pre));
    const rise = top - trunk[low],
      fall = top - Math.min(...post);
    if (rise < 0.075 || fall < 0.03 || h[i] - h[low] < 0.06 || s[i] - s[low] < 0.045) continue;
    const speed = Math.max(...pre.map((y, k) => trunk[i - radius + k + 1] - y)) * fps;
    if (speed < 0.54) continue;
    const near = frames.slice(i - half, i + half + 1);
    const floor = frames.slice(i - radius, i - half);
    if (near.some((f) => f.soles.some((s) => s.confidence < 0.48))) continue;
    // Different ground heights are normal in a staggered stance, but
    // both toes must rise at the same time. Reject alternating steps.
    const ground = [0, 1].map((j) => Math.min(...floor.map((f) => f.soles[j].toe.y)));
    const clearance = Math.max(
      ...near.map((f) => Math.min(...f.soles.map((s, j) => s.toe.y - ground[j])))
    );
    // Leave larger, sustained jumps to the ordinary altitude track.
    if (clearance < 0.012 || clearance > 0.15) continue;
    const prev = peaks.at(-1);
    if (prev && i - prev.i < radius) {
      if (prev.rise >= rise) continue;
      peaks.pop();
    }
    peaks.push({ i, rise, clearance, speed });
  }
  for (const { i, rise, clearance, speed } of peaks) {
    // Bound a noisy toe height by the observed push-off speed. The
    // local trajectory deliberately separates leg extension from flight.
    const height = Math.min(clearance, 0.4 * rise, (speed * speed) / (2 * gravity), 0.105);
    const start = Math.max(0, i - 2 * radius),
      end = Math.min(frames.length - 1, i + 2 * radius);
    for (let k = start; k <= end; k++) {
      const f = frames[k];
      const dt = (k - i) / fps;
      const weight = 1 - smoothstep(Math.abs(k - i), radius * 0.93, 1.68 * radius);
      if (!weight) continue;
      const lift = Math.max(0, height - 0.5 * gravity * dt * dt) * scale;
      const dip = clamp(trunk[i] - trunk[k] - height - 0.018, 0, 0.15) * scale * weight;
      if (!f.hop || f.hop.weight < weight || lift > 0) f.hop = { weight, dip, lift, peak: k === i };
    }
  }
}

// Apply the shared flight component after temporal IK so a two-frame
// hop survives smoothing. A planted foot always wins over a candidate.
export function applyFlight(frames) {
  for (const f of frames) {
    const lift = f.hop?.lift;
    if (!lift || f.legs.some((l) => l.lock > 0)) continue;
    f.lift = lift;
    f.offset.y += lift;
    for (const l of f.legs) {
      l.goal.y += lift;
      l.phase = "悬空";
    }
  }
}
