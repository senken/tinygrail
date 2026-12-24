import * as T from "three";
import { MMDLoader } from "three/addons/loaders/MMDLoader.js";
import { bodyClips } from "../../poses.js";

// A single, seekable PMX instance drives both the landmark pass and the
// reference viewport. No second animation clock and no reference mesh
// attached to the character being exported.
export async function loadGene(library) {
  const manager = new T.LoadingManager();
  const loader = new MMDLoader(manager);
  const ready = new Promise((resolve, reject) => {
    manager.onLoad = resolve;
    manager.onError = (url) => reject(new Error(url));
  });
  const [model] = await Promise.all([loader.loadAsync("gene/Gene_light.pmx"), ready]);
  const clips = new Map(),
    used = new Set();
  for (const [name, file] of library.files) {
    if (!library.clips.has(name)) continue;
    const clip = loader.animationBuilder.build(file, model);
    // Same face-only exceptions and morph texture reduction as studio.js.
    clip.tracks = clip.tracks.filter((t) => {
      if (!t.name.startsWith(".morphTarget")) return !["开心", "生气"].includes(name);
      if (!t.values.some(Boolean)) return false;
      used.add(Number(t.name.match(/\d+/)[0]));
      return true;
    });
    clips.set(name, clip);
  }
  const keep = [...used],
    attrs = model.geometry.morphAttributes;
  attrs.position = keep.map((i) => attrs.position[i]);
  model.updateMorphTargets();
  for (const clip of clips.values())
    for (const t of clip.tracks)
      if (t.name.startsWith(".morphTarget"))
        t.name = t.name.replace(/\d+/, (n) => keep.indexOf(Number(n)));
  for (const clip of bodyClips(model)) clips.set(clip.name, clip);
  const mixer = new T.AnimationMixer(model);
  const bones = new Map(model.skeleton.bones.map((b) => [b.name, b]));
  const bone = (name) => bones.get(name);
  const point = (name) => new T.Vector3().setFromMatrixPosition(bone(name).matrixWorld);
  const actions = new Map();
  for (const [name, clip] of clips) {
    const action = mixer.clipAction(clip).setLoop(T.LoopOnce, 1);
    action.clampWhenFinished = true;
    actions.set(name, action);
  }
  const idle = actions.get("待机");
  if (idle) {
    idle.play();
    mixer.update(0);
    const rest = model.skeleton.bones.map((b) => b.quaternion.clone());
    idle.stop();
    model.skeleton.bones.forEach((b, i) => b.quaternion.copy(rest[i]));
  }
  let current;
  function seek(name, time) {
    const next = actions.get(name);
    if (!next) return false;
    if (next !== current) {
      current?.stop();
      current = next.reset().play();
    }
    current.time = time;
    current.paused = false;
    mixer.update(0);
    model.updateMatrixWorld(true);
    return true;
  }

  function landmarks(name, time) {
    if (!seek(name, time)) throw new Error("Gene 动作缺失");
    const chest = new T.Quaternion().setFromRotationMatrix(bone("上半身2").matrixWorld);
    return {
      chest,
      top: point("頭先"),
      head: point("頭"),
      neck: point("首"),
      sides: ["右", "左"].map((side) => ({
        clavicle: point(side + "肩"),
        shoulder: point(side + "腕"),
        elbow: point(side + "ひじ"),
        wrist: point(side + "手首"),
        index: point(side + "人指１"),
        middle: point(side + "中指１"),
        little: point(side + "小指１"),
      })),
    };
  }
  return { model, actions, seek, landmarks, point, bone };
}

export function geneViewer(canvas, source) {
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    preserveDrawingBuffer: true,
  });
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 150);
  const scene = new T.Scene(),
    light = new T.DirectionalLight(0xfff6f3, 1.25);
  scene.add(source.model, light, new T.AmbientLight(0xffffff, 1.12));
  const { point, bone } = source;
  let last;
  return (pose, time, shot, angle) => {
    const key = [pose, time, shot, angle].join("/");
    if (key === last) return;
    last = key;
    if (!source.seek(pose, time)) return;
    const torso = bone("上半身"),
      original = torso.quaternion.clone();
    torso.rotateX(0.013 * Math.sin(time * 2));
    source.model.updateMatrixWorld(true);
    const [size, y] = {
      full: [25, 10],
      bust: [13.25, 15.25],
      face: [5.4, 0],
      hair: [12, 0],
      dress: [13, 10],
      knee: [5.3, 0],
      leftElbow: [3.8, 0],
      rightElbow: [3.8, 0],
      feet: [5, 1.75],
    }[shot];
    const focus = new T.Vector3(0, y, 0);
    if (shot === "face" || shot === "hair") focus.copy(point("頭")).lerp(point("頭先"), 0.29);
    if (shot === "hair") focus.y -= 2;
    if (shot === "knee") focus.copy(point("左ひざ"));
    if (shot === "leftElbow" || shot === "rightElbow")
      focus.copy(point(shot === "leftElbow" ? "左ひじ" : "右ひじ"));
    const a = T.MathUtils.degToRad(angle),
      s = Math.sin(a),
      c = Math.cos(a);
    camera.left = camera.bottom = -(camera.right = camera.top = size / 2);
    camera.position.set(55 * s, 0, 55 * c).add(focus);
    camera.lookAt(focus);
    camera.updateProjectionMatrix();
    light.position.set(5 * s + 3 * c, 6, 5 * c - 3 * s);
    try {
      renderer.render(scene, camera);
    } finally {
      torso.quaternion.copy(original);
    }
  };
}
