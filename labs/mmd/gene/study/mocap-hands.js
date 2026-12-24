import { Vector3 as V, Quaternion as Q, MathUtils } from "three";
import { palmFrame } from "./thinking.js";
import { matchHands } from "./mocap-detect.js";

const { clamp } = MathUtils;
const dir = (a, b) => b.clone().sub(a).normalize();
const z = new V(0, 0, 1);
const limit = (q, max) => new Q().rotateTowards(q, max);
function handRig(joints, side, binding) {
  const base = (name) => {
    const [x, y, z] = binding.bones.find((b) => b.id === side.name + name).origin;
    return joints.at(x * side.s, y, z);
  };
  const rest = palmFrame(side.wrist, base("中指１"), base("人指１"), base("小指１"));
  const inv = rest.clone().invert();
  const distal = dir(side.wrist, base("中指１"));
  const across = new V(0, 1, 0).applyQuaternion(rest);
  // The VRoid mesh has already been lowered from the source T pose.
  const roll = new Q().setFromAxisAngle(z, (side.s * 39 * Math.PI) / 180);
  const toInput = (q) => roll.clone().multiply(q).multiply(roll.clone().invert());
  const fingers = Array.from("親人中薬小", (label, i) => {
    const names = [0, 1, 2].map((n) => label + "指" + "０１２３"[n + (i ? 1 : 0)]);
    const [a, b, c] = names.map(base);
    return { ids: names.map((n) => side.name + n), first: dir(a, b), second: dir(b, c) };
  });
  const open = {};
  for (const [i, { ids }] of fingers.entries())
    for (const id of ids)
      open[id] = toInput(new Q().setFromAxisAngle(across, i ? -side.s * 0.105 : 0));
  function pose(hand) {
    if (!hand) return null;
    const v = hand.map((p) => new V(p[4], -p[5], -p[6]));
    const long = dir(v[0], v[9]),
      wide = dir(v[17], v[5]);
    if (
      Math.abs(long.dot(wide)) > 0.93 ||
      v[0].distanceTo(v[9]) < 0.025 ||
      v[17].distanceTo(v[5]) < 0.02
    )
      return null;
    // A monocular depth reversal can point all curled fingers through
    // the back of the hand. Reflect depth only with strong agreement,
    // preserving every projected point and the known body side.
    const normal = long.clone().cross(wide).normalize();
    const reversed = [5, 9, 13, 17].filter((k) => side.s * normal.dot(dir(v[k], v[k + 2])) < -0.36);
    if (reversed.length >= 3) for (const p of v) p.z = -p.z;
    const rotation = palmFrame(v[0], v[9], v[5], v[17]).multiply(inv).normalize();
    // Map bone directions into the target palm frame. Local angles keep the
    // target phalanx lengths; measured MCP splay is separate from flexion.
    const local = rotation.clone().invert();
    const q = {};
    // The four metacarpals are already separated on the mesh. Suppress
    // reversed splay estimates that would cross adjacent extended digits.
    const spreads = [5, 9, 13, 17].map((k) => {
      const p = dir(v[k], v[k + 1])
        .applyQuaternion(local)
        .applyQuaternion(inv);
      return clamp(Math.atan2(p.y, Math.max(0.28, p.x)), -0.47, 0.47);
    });
    for (let pass = 0; pass < 4; pass++)
      for (let i = 1; i < 4; i++) {
        const overlap = Math.max(0, spreads[i] - spreads[i - 1] + 0.012) / 2;
        spreads[i] -= overlap;
        spreads[i - 1] += overlap;
      }
    fingers.forEach(({ ids, first, second }, i) => {
      const k = 1 + 4 * i;
      const segments = [0, 1, 2].map((n) => dir(v[k + n], v[k + n + 1]).applyQuaternion(local));
      let root;
      if (i === 0) {
        // The thumb opposes the palm. Give its base two degrees of freedom
        // and measure the other joints relative to the preceding phalanx.
        root = limit(new Q().setFromUnitVectors(first, segments[0]), 1.12);
        const next = segments[1].clone().applyQuaternion(root.clone().invert());
        const middle = limit(new Q().setFromUnitVectors(second, next), 0.9);
        const end = segments[2].clone().applyQuaternion(root.clone().multiply(middle).invert());
        q[ids[1]] = toInput(middle);
        q[ids[2]] = toInput(limit(new Q().setFromUnitVectors(second, end), 1.05));
      } else {
        const p = segments[0].clone().applyQuaternion(inv);
        const spread = spreads[i - 1];
        const bend = clamp(Math.atan2(side.s * p.z, p.x), -0.16, 1.46);
        const aim = new V(
          Math.cos(bend) * Math.cos(spread),
          Math.cos(bend) * Math.sin(spread),
          side.s * Math.sin(bend)
        ).applyQuaternion(rest);
        root = new Q().setFromUnitVectors(first, aim);
        const pip = clamp(segments[0].angleTo(segments[1]) - 0.08, 0, 1.68);
        const dip = clamp(segments[1].angleTo(segments[2]) - 0.08, 0, 1.16);
        q[ids[1]] = toInput(new Q().setFromAxisAngle(across, -side.s * pip));
        q[ids[2]] = toInput(
          new Q().setFromAxisAngle(across, -side.s * (0.72 * dip + 0.28 * 0.66 * pip))
        );
      }
      q[ids[0]] = toInput(root);
    });
    return { q, rotation };
  }
  return { pose, open, distal };
}

// Only bridge short gaps with measured endpoints. Across prolonged
// occlusions decay towards the pose model's wrist and a relaxed hand.
export function fitHands(data, joints, binding, enabled) {
  const matches = data.frames.map(({ body, palms }) =>
    matchHands(body, palms, data.width, data.height)
  );
  const radius = Math.max(1, Math.round(data.fps * 0.08));
  const maxGap = Math.round(data.fps * 0.2);
  return joints.sides.map((side, j) => {
    const { pose, open, distal } = handRig(joints, side, binding);
    const valid = matches.map((pair) => pose(pair[j]));
    const raw = enabled ? valid : valid.map(() => null);
    const track = raw.slice();
    let prev = -1;
    raw.forEach((h, i) => {
      if (!h) return;
      if (prev >= 0 && i - prev - 1 <= maxGap && raw[prev].rotation.angleTo(h.rotation) < 2) {
        const a = raw[prev];
        for (let n = prev + 1; n < i; n++) {
          const t = (n - prev) / (i - prev),
            q = {};
          for (const id in open) q[id] = a.q[id].clone().slerp(h.q[id], t);
          track[n] = { q, rotation: a.rotation.clone().slerp(h.rotation, t) };
        }
      }
      prev = i;
    });
    return track.map((pose, i) => {
      const q = {},
        rotation = new Q();
      let total = 0,
        weight = 0;
      for (const id in open) q[id] = new Q();
      for (let k = Math.max(0, i - radius); k <= Math.min(track.length - 1, i + radius); k++) {
        const w = radius + 1 - Math.abs(i - k);
        total += w;
        const h = track[k];
        if (!h) continue;
        weight += w;
        rotation.slerp(h.rotation, w / weight);
        for (const id in q) q[id].slerp(h.q[id], w / weight);
      }
      const gain = weight / total;
      for (const id in q) q[id].slerp(open[id], 1 - gain);
      return {
        q,
        rotation,
        distal,
        measured: valid[i] ? matches[i][j] : null,
        weight: gain,
        status: raw[i] ? "实测" : pose ? "插值" : gain ? "过渡" : "回退",
      };
    });
  });
}
