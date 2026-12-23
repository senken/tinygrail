import * as T from "three";
import { motions, samplePose, stills, cycles } from "../../poses.js";

export { motions, stills, cycles };
const jointNames = [
  "上半身",
  "上半身2",
  "首",
  "頭",
  "両目",
  ...["左", "右"].flatMap((side) =>
    ["肩", "腕", "ひじ", "手捩", "手首", "足", "ひざ", "足首"].map((n) => side + n)
  ),
];

// MMDLoader's interpolants preserve the source VMD Bezier curves. Only
// the requested rotations need bone names. No PMX or PMX textures loaded.
function readClip(loader, vmd) {
  const fingers = new Set(
    vmd.motions.map((m) => m.boneName).filter((n) => /^[左右][親人中薬小]指[０１２３]$/.test(n))
  );
  const bones = [...jointNames, ...fingers].map((name) => ({ name, position: new T.Vector3() }));
  const names = [...new Set(vmd.morphs.filter((m) => m.weight).map((m) => m.morphName))];
  const mesh = {
    skeleton: { bones, getBoneByName: (n) => bones.find((b) => b.name === n) },
    morphTargetDictionary: Object.fromEntries(names.map((n, i) => [n, i])),
  };
  const clip = loader.animationBuilder.build(vmd, mesh);
  const tracks = clip.tracks
    .filter((t) => !t.name.endsWith(".position"))
    .map((t) => {
      const key = t.name.split("[")[1].split("]")[0];
      return { key, facial: t.name.startsWith(".morph"), curve: t.createInterpolant() };
    });
  const sample = (time) => {
    const q = {},
      face = {};
    for (const { key, facial, curve } of tracks) {
      const value = curve.evaluate(time);
      if (facial) face[names[key]] = value[0];
      else q[key] = new T.Quaternion().fromArray(value).normalize();
    }
    return { q, face };
  };
  // Open a paused expression at a representative frame, not the neutral lead-in.
  let start = 25,
    score = 0;
  for (let i = 18; i <= 80; i++) {
    const w = sample((clip.duration * i) / 100).face;
    const energy = Object.values(w).reduce((a, b) => a + Math.abs(b), 0);
    if (energy > score + 0.01) {
      score = energy;
      start = i;
    }
  }
  return { sample, start, duration: clip.duration };
}

export async function motionLibrary() {
  const clips = new Map(),
    missing = [];
  try {
    const { MMDLoader } = await import("three/addons/loaders/MMDLoader.js");
    const loader = new MMDLoader();
    await Promise.all(
      Object.entries(motions).map(async ([name, id]) => {
        try {
          const vmd = await new Promise((resolve, reject) =>
            loader.loadVMD("gene/motion/" + id + ".vmd", resolve, undefined, reject)
          );
          clips.set(name, readClip(loader, vmd));
        } catch {
          missing.push(name);
        }
      })
    );
  } catch {
    missing.push(...Object.keys(motions));
  }
  const stand = clips.get("待机")?.sample(0).q ?? {};
  return {
    clips,
    missing,
    sample(p) {
      const name = p.pose,
        phase = p.phase / 100;
      const clip = clips.get(name);
      if (clip) {
        const { q, face } = clip.sample(phase * clip.duration);
        return { q: ["开心", "生气"].includes(name) ? stand : { ...stand, ...q }, face, vmd: true };
      }
      if (stills.includes(name) || cycles.includes(name))
        return { q: samplePose(name, phase), face: {} };
      return { legacy: true, q: {}, face: {} };
    },
  };
}
