import * as T from "three";

// Gene's arms point 34° below horizontal in the PMX bind pose.
// Arm angles are absolute elevations in torso space, mirrored by side.
function rotation(x = 0, y = 0, z = 0) {
  const d = Math.PI / 180;
  return new T.Quaternion().setFromEuler(new T.Euler(x * d, y * d, z * d, "YXZ"));
}

function body({
  left,
  right,
  tilt = 0,
  turn = 0,
  lean = 0,
  head = 0,
  spread = 0,
  lift = 0,
  knee = 0,
  bend = 0,
  spin = 0,
}) {
  const q = {
    グルーブ: rotation(0, spin),
    上半身: rotation(lean, turn, tilt),
    頭: rotation(-lean * 0.65, -turn * 0.65, head),
  };
  for (const [side, sign, arm] of [
    ["左", 1, left],
    ["右", -1, right],
  ]) {
    const [upper, lower, forward = 0, wrist = 0] = arm;
    const shoulder = rotation(0, -sign * forward, sign * (upper + 34));
    const forearm = rotation(0, -sign * forward, sign * (lower + 34));
    const raise = rotation(0, 0, sign * Math.max(0, upper + 10) * 0.25);
    q[side + "肩"] = raise;
    q[side + "腕"] = raise.clone().invert().multiply(shoulder);
    q[side + "ひじ"] = shoulder.clone().invert().multiply(forearm);
    q[side + "手首"] = rotation(0, 0, sign * wrist);
    const hip = rotation(-bend - (sign === 1 ? lift : 0), 0, sign * spread);
    const shin = rotation(2 * bend + (sign === 1 ? knee : 0));
    q[side + "足"] = hip;
    q[side + "ひざ"] = shin;
    q[side + "足首"] = hip.clone().multiply(shin).invert();
  }
  return q;
}
const low = [-73, -82, 12];
const open = [2, 8, 8];
const high = [48, 62, 8];
const poses = {
  展翅: { left: open, right: open, spread: 9, turn: 15, head: -8 },
  摘星: { left: [61, 78, 9], right: [-32, -48], tilt: 9, head: -17, knee: 62, lift: 9 },
  迎宾: { left: [-30, 12, 32, 12], right: low, turn: -18, lean: 12, head: 8, spread: 6 },
  欢呼: { left: high, right: high, spread: 14, head: 9 },
  平衡: { left: [-9, -14], right: [16, 23], tilt: -8, lift: 58, knee: 84, head: 8 },
  伸展: { left: [68, 87], right: low, tilt: 24, head: -9, spread: 11 },
};
const loops = {
  挥手: (t) => ({
    left: [-10, 82 + 22 * Math.sin(3 * t), 12, 9 * Math.sin(3 * t)],
    right: low,
    tilt: 5 * Math.sin(t),
    head: -6,
    spread: 6,
  }),
  转圈: (t) => ({
    left: open,
    right: open,
    spin: (t * 180) / Math.PI,
    knee: 44,
    lift: 10,
    tilt: 4,
  }),
  深蹲: (t) => {
    const v = (1 - Math.cos(t)) / 2;
    return {
      left: [-75 + 76 * v, -78 + 91 * v, 72],
      right: [-75 + 76 * v, -78 + 91 * v, 72],
      bend: 43 * v,
      lean: 25 * v,
      spread: 5,
    };
  },
};

export const stills = Object.keys(poses);
export const cycles = Object.keys(loops);
export function samplePose(name, phase) {
  return body(loops[name] ? loops[name](phase * 2 * Math.PI) : poses[name]);
}

// Sample the same rig for held poses and cycles, using the standing leg
// to keep the sole at its bind height as the knee flexes.
export function bodyClips(model) {
  const bone = (name) => model.skeleton.getBoneByName(name);
  const thigh = bone("右ひざ").position,
    calf = bone("右足首").position;
  const center = bone("センター").position;
  const pivot = bone("下半身").position.clone().add(bone("右足").position).add(thigh).add(calf);
  return Object.entries({ ...poses, ...loops }).map(([name, pose]) => {
    const loop = typeof pose === "function";
    const count = loop ? 96 : 1;
    const times = [],
      positions = [],
      tracks = {};
    for (let i = 0; i <= count; i++) {
      const phase = i / count;
      const q = samplePose(name, phase);
      times.push(phase * 4);
      for (const [key, value] of Object.entries(q)) (tracks[key] ??= []).push(...value.toArray());
      const foot = calf.clone().applyQuaternion(q.右ひざ).add(thigh).applyQuaternion(q.右足);
      // Rotate around the support ankle, not the model origin.
      const offset = pivot.clone().sub(pivot.clone().applyQuaternion(q.グルーブ));
      positions.push(
        center.x + offset.x,
        center.y + thigh.y + calf.y - foot.y,
        center.z + offset.z + thigh.z + calf.z - foot.z
      );
    }
    const keys = Object.entries(tracks).map(
      ([key, values]) =>
        new T.QuaternionKeyframeTrack(".bones[" + key + "].quaternion", times, values)
    );
    keys.push(new T.VectorKeyframeTrack(".bones[センター].position", times, positions));
    return new T.AnimationClip(name, 4, keys);
  });
}

export const motions = {
  待机: "stand",
  开心: "01_happy",
  大笑: "02_laugh",
  惊讶: "08_surprise",
  思考: "16_thinking",
  道歉: "22_apology",
  困倦: "28_sleepy",
  生气: "33_angry",
  难过: "34_sad",
};
export const expressions = {
  微笑: "mouthSmile",
  眨眼: "まばたき",
  眨单眼: "ウィンク",
  张嘴: "jawOpen",
  抬眉: "上",
};
