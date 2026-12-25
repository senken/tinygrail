import { Quaternion as Q, Euler, MathUtils } from "three";

const identity = new Q();
const { smoothstep, radToDeg } = MathUtils;

export function cameraAngles(q) {
  const { x, y, z } = new Euler().setFromQuaternion(q, "YXZ");
  return [y, x, z].map(radToDeg);
}

// A back-facing interval can cover more than half a revolution. Use
// unwrapped shoulder heading to choose the arc rather than the shortest
// quaternion path, which would turn the face through the camera.
function bridgeTurn(frames, views, a, b) {
  const heading = (i) =>
    new Euler().setFromQuaternion(frames[i].rotation.clone().multiply(frames[i].q.上半身), "YXZ").y;
  let travel = 0;
  for (let i = a + 1; i <= b; i++) {
    const d = heading(i) - heading(i - 1);
    travel += Math.atan2(Math.sin(d), Math.cos(d));
  }
  if (Math.abs(travel) < Math.PI || Math.abs(travel) > 2 * Math.PI) return;
  const from = new Euler().setFromQuaternion(views[a], "YXZ");
  const to = new Euler().setFromQuaternion(views[b], "YXZ");
  const dy = to.y - from.y + 2 * Math.PI * Math.round((travel - to.y + from.y) / (2 * Math.PI));
  if (Math.abs(dy - travel) > 1.65 || Math.abs(to.z - from.z) > 1.1) return;
  for (let i = a + 1; i < b; i++) {
    const t = (i - a) / (b - a);
    views[i] = new Q().setFromEuler(
      new Euler(
        MathUtils.lerp(from.x, to.x, t),
        from.y + dy * t,
        MathUtils.lerp(from.z, to.z, t),
        "YXZ"
      )
    );
    frames[i].headTurn = true;
  }
}

// Fit in the camera frame. Smoothing neck angles against a moving chest
// would move the face even when the dancer is looking straight ahead.
export function headTrack(data, frames, smoothing) {
  const fps = data.fps;
  const raw = data.frames.map(({ face }) => (face ? new Q().fromArray(face).normalize() : null));
  const views = raw.map((q, i) => {
    const a = raw[i - 1],
      b = raw[i + 1];
    if (q && a && b && a.angleTo(b) < 0.25 && q.angleTo(a) > 0.45 && q.angleTo(b) > 0.45)
      return null;
    return q;
  });
  // Fill short dropouts; only infer longer gaps for a verified turn.
  let last = -1;
  for (let i = 0; i < views.length; i++) {
    if (!views[i]) continue;
    if (
      last >= 0 &&
      i - last - 1 <= Math.round(fps * 0.16) &&
      views[last].angleTo(views[i]) < 0.85
    ) {
      for (let k = last + 1; k < i; k++)
        views[k] = views[last].clone().slerp(views[i], (k - last) / (i - last));
    } else if (last >= 0 && i - last <= fps && i - last > 1) bridgeTurn(frames, views, last, i);
    last = i;
  }
  const sigma = Math.max(0.1, smoothing * fps * 0.05);
  const radius = Math.ceil(2 * sigma);
  frames.forEach((f, i) => {
    if (!views[i]) return;
    const q = views[i].clone();
    let total = 1;
    for (const sign of [-1, 1]) {
      for (let k = 1; k <= radius; k++) {
        const v = views[i + sign * k];
        if (!v) break;
        const w = Math.exp(-0.5 * (k / sigma) ** 2);
        total += w;
        q.slerp(v, w / total);
      }
    }
    f.headView = q;
    f.headMeasured = !!raw[i] && views[i] === raw[i];
    f.headWeight = 1;
    const fade = Math.max(1, Math.round(fps * 0.16));
    for (let k = 1; k <= fade; k++) {
      if (views[i - k] === null || views[i + k] === null) {
        f.headWeight = smoothstep(k, 0, fade + 1);
        break;
      }
    }
  });
}

export function aimHead(f) {
  if (!f.headView) return;
  const chest = f.rotation.clone().multiply(f.q.上半身);
  const local = chest.invert().multiply(f.headView);
  // Reject impossible face/body associations. Let the pose track take
  // over if a face is still visible while the body labels flip sides.
  const angle = local.angleTo(identity);
  const weight = f.headTurn ? 0.86 : f.headWeight * (1 - smoothstep(angle, 1.25, 1.85));
  local.rotateTowards(identity, Math.max(0, angle - (f.headTurn ? 1.17 : 1.35)));
  f.q.頭.slerp(local, weight);
  f.headWeight = weight;
}
