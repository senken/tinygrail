import * as T from "three";
import { blendIK } from "./gene-ik.js";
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
// the requested rotations need bone names for the fallback retargeter.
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
  return { sample, duration: clip.duration };
}

// Blend from the visible VMD pose during live switches. Never modify
// cached stand quaternions or leave the fade in an exported still.
function fade(from, to, weight) {
  if (weight >= 1) return to;
  const q = {},
    face = {};
  const identity = new T.Quaternion();
  for (const key of new Set([...Object.keys(from.q), ...Object.keys(to.q)]))
    q[key] = (from.q[key] ?? identity).clone().slerp(to.q[key] ?? identity, weight);
  for (const key of new Set([...Object.keys(from.face), ...Object.keys(to.face)]))
    face[key] = T.MathUtils.lerp(from.face[key] ?? 0, to.face[key] ?? 0, weight);
  return {
    q,
    face,
    vmd: true,
    ik: from.ik && to.ik ? blendIK(from.ik, to.ik, weight) : to.ik,
    cuff: T.MathUtils.lerp(from.cuff, to.cuff, weight),
    breath: T.MathUtils.lerp(from.breath, to.breath, weight),
  };
}

export async function motionLibrary() {
  const files = new Map(),
    clips = new Map(),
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
          files.set(name, vmd);
        } catch {
          missing.push(name);
        }
      })
    );
    // 16_thinking keys the arms in the PMX bind pose at frame zero.
    // Start these tracks at Gene's relaxed stance so the hands don't sweep
    // out into an A pose on their way up. Preserve the authored Bezier data.
    const rest = new Map(
      files
        .get("待机")
        ?.motions.filter((m) => !m.frameNum)
        .map((m) => [m.boneName, m.rotation])
    );
    // Keep the original keyframes intact for PMX playback and IK targets.
    const thinking = files.get("思考");
    const corrected = thinking?.motions.map((key) => {
      if (
        key.frameNum === 0 &&
        /^[左右](腕|ひじ|手首)$/.test(key.boneName) &&
        rest.has(key.boneName)
      )
        return { ...key, rotation: rest.get(key.boneName).slice() };
      return key;
    });
    for (const [name, vmd] of files) {
      try {
        clips.set(name, readClip(loader, vmd === thinking ? { ...vmd, motions: corrected } : vmd));
      } catch {
        missing.push(name);
      }
    }
  } catch {
    missing.push(...Object.keys(motions));
  }
  const stand = clips.get("待机")?.sample(0).q ?? {};
  return {
    clips,
    files,
    missing,
    sample(p, previous) {
      const name = p.pose,
        phase = p.phase / 100;
      const clip = clips.get(name);
      if (clip) {
        const time = phase * clip.duration;
        const { q, face } = clip.sample(time);
        const target = {
          q: ["开心", "生气"].includes(name) ? stand : { ...stand, ...q },
          face,
          ik: +p.geneIK ? this.fit?.(name, time) : undefined,
          vmd: true,
          cuff: name === "思考" ? 1 : 0,
          // Keep the subtle torso motion on expression-only clips too.
          // One complete cycle per 4 s so idle loops without a seam.
          breath: 0.013 * Math.sin((time * Math.PI) / 2),
        };
        if (!previous?.vmd || time >= 0.6) return target;
        // Allow more time to lower a raised arm than to change expression.
        // Measure against rest so the incoming animation cannot shift the fade duration.
        const swing = Math.max(
          ...["左ひじ", "右ひじ"].map((key) =>
            stand[key] && previous.q[key] ? stand[key].angleTo(previous.q[key]) : 0
          )
        );
        const duration = T.MathUtils.clamp(swing / 3.2, 0.25, 0.6);
        return fade(previous, target, T.MathUtils.smoothstep(time, 0, duration));
      }
      if (stills.includes(name) || cycles.includes(name))
        return { q: samplePose(name, phase), face: {} };
      return { legacy: true, q: {}, face: {} };
    },
  };
}
