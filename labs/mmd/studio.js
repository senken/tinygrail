import { bodyClips } from "./poses.js";
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { MMDLoader } from "three/addons/loaders/MMDLoader.js";

const $ = (s) => document.querySelector(s);
const canvas = $("canvas");
const motions = {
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
const expressions = {
  微笑: "mouthSmile",
  眨眼: "まばたき",
  眨单眼: "ウィンク",
  张嘴: "jawOpen",
  抬眉: "上",
};
async function start() {
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true });
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(28, 1, 0.1, 150);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.minDistance = 7;
  controls.maxDistance = 70;
  controls.minPolarAngle = 0.85;
  controls.maxPolarAngle = 2.05;
  const views = document.querySelectorAll("nav button");
  views.forEach(
    (b, i) =>
      (b.onclick = () => {
        const [y, z] = [
          [10.15, Math.max(58, 41 / camera.aspect)],
          [14.6, 25],
          [17.6, 12],
        ][i];
        camera.position.set(0, y, z);
        controls.target.set(0, y, 0);
        controls.update();
        views.forEach((x) => x.classList.toggle("on", x === b));
      })
  );
  views[1].click();
  new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = canvas;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (views[0].classList.contains("on")) views[0].click();
  }).observe(canvas);
  const key = new T.DirectionalLight(0xfff6f3, 1.25);
  key.position.set(3, 6, 5);
  scene.add(key, new T.AmbientLight(0xffffff, 1.12));
  const manager = new T.LoadingManager();
  const loader = new MMDLoader(manager);
  const ready = new Promise((resolve, reject) => {
    manager.onLoad = resolve;
    manager.onError = (url) => reject(new Error(url));
  });
  const [model] = await Promise.all([loader.loadAsync("gene/Gene_light.pmx"), ready]);
  scene.add(model);
  const mixer = new T.AnimationMixer(model);
  const clips = await Promise.all(
    Object.values(motions).map(
      (file) =>
        new Promise((resolve, reject) =>
          loader.loadAnimation("gene/motion/" + file + ".vmd", model, resolve, undefined, reject)
        )
    )
  );
  // Bake the resting pose before layering face-only clips.
  const indices = new Set(
    Object.values(expressions).map((name) => model.morphTargetDictionary[name])
  );
  // Skip unused shape keys. Three uploads an entire position texture per key.
  for (const clip of clips) {
    clip.tracks = clip.tracks.filter((track) => {
      if (!track.name.startsWith(".morphTarget")) return true;
      if (!track.values.some(Boolean)) return false;
      indices.add(Number(track.name.match(/\d+/)[0]));
      return true;
    });
  }
  const keep = [...indices];
  const attributes = model.geometry.morphAttributes;
  attributes.position = keep.map((i) => attributes.position[i]);
  model.updateMorphTargets();
  for (const clip of clips) {
    for (const track of clip.tracks) {
      if (track.name.startsWith(".morphTarget"))
        track.name = track.name.replace(/\d+/, (n) => keep.indexOf(Number(n)));
    }
  }
  const rest = mixer.clipAction(clips[0]);
  rest.play();
  mixer.update(0);
  const pose = model.skeleton.bones.map((b) => b.quaternion.clone());
  rest.stop();
  model.skeleton.bones.forEach((b, i) => b.quaternion.copy(pose[i]));
  for (const i of [1, 7])
    clips[i].tracks = clips[i].tracks.filter((t) => t.name.includes("morphTarget"));
  const full = bodyClips(model);
  const split = clips.length;
  clips.push(...full);
  const actions = clips.map((c) => mixer.clipAction(c));
  let current;
  const showBody = (on) => {
    $("#poses").hidden = !on;
    $("#actions").hidden = on;
    $("#bodyTab").classList.toggle("on", on);
    $("#faceTab").classList.toggle("on", !on);
  };
  $("#bodyTab").onclick = () => showBody(true);
  $("#faceTab").onclick = () => showBody(false);
  const pause = $("#pause");
  pause.onclick = () => {
    mixer.timeScale = 1 - mixer.timeScale;
    pause.textContent = mixer.timeScale ? "暂停" : "继续";
  };
  const buttons = [...Object.keys(motions), ...full.map((c) => c.name)].map((name, i) => {
    const b = document.createElement("button");
    b.textContent = name;
    b.onclick = () => {
      if (!mixer.timeScale) pause.click();
      if (i >= split && (!views[0].classList.contains("on") || current === actions[i]))
        views[0].click();
      if (current && current !== actions[i]) current.fadeOut(0.25);
      current = actions[i].reset().fadeIn(0.25).play();
      if (i < split && i > 0 && views[0].classList.contains("on")) views[1].click();
      if (i && i < split) current.setLoop(T.LoopOnce, 1).clampWhenFinished = true;
      buttons.forEach((x) => x.classList.toggle("on", x === b));
    };
    $(i >= split ? "#poses" : "#actions").append(b);
    return b;
  });
  buttons[split + 1].click();
  mixer.addEventListener("finished", (e) => {
    if (e.action === current) buttons[0].click();
  });
  const sliders = Object.entries(expressions).map(([label, name]) => {
    const row = document.createElement("label");
    row.innerHTML = label + '<input type="range" value="0"><output>0</output>';
    const input = row.querySelector("input");
    input.oninput = () => (row.lastChild.value = input.value);
    $("#sliders").append(row);
    return [model.morphTargetDictionary[name], input];
  });
  $("#reset").onclick = () =>
    sliders.forEach(([, s]) => {
      s.value = 0;
      s.oninput();
    });
  const pointer = new T.Vector2(),
    gaze = new T.Vector2(),
    ray = new T.Raycaster();
  let down;
  canvas.onpointerdown = (e) => (down = [e.clientX, e.clientY]);
  function point(e) {
    const r = canvas.getBoundingClientRect();
    pointer.set((2 * (e.clientX - r.left)) / r.width - 1, 1 - (2 * (e.clientY - r.top)) / r.height);
  }
  canvas.onpointermove = point;
  canvas.onpointerleave = () => pointer.set(0, 0);
  canvas.onclick = (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
    point(e);
    ray.setFromCamera(pointer, camera);
    if (ray.intersectObject(model, false).length) {
      const choices = ($("#poses").hidden ? buttons.slice(1, split) : buttons.slice(split)).filter(
        (b) => !b.classList.contains("on")
      );
      choices[Math.floor(Math.random() * choices.length)].click();
    }
  };
  const bones = ["頭", "左目", "右目", "上半身"].map((name) => model.skeleton.getBoneByName(name));
  const saved = bones.map((b) => b.quaternion.clone());
  const weights = model.morphTargetInfluences,
    base = weights.slice();
  let last = performance.now(),
    start = last,
    frames = 0,
    t = 0;
  $("#status").remove();
  renderer.setAnimationLoop((now) => {
    const dt = Math.min(0.5, (now - last) / 1000);
    last = now;
    if (document.hidden) return;
    t += dt * mixer.timeScale;
    mixer.update(dt);
    // Procedural offsets must not accumulate on unkeyed bones or morphs.
    bones.forEach((b, i) => saved[i].copy(b.quaternion));
    weights.forEach((w, i) => (base[i] = w));
    if (!$("#look").checked) pointer.set(0, 0);
    gaze.lerp(pointer, 1 - Math.exp(-6 * dt * mixer.timeScale));
    bones.slice(0, 3).forEach((b, i) => {
      b.rotateY(gaze.x * (i ? 0.12 : 0.26));
      b.rotateX(-gaze.y * (i ? 0.08 : 0.14));
    });
    bones[3].rotateX(0.013 * Math.sin(t * 2));
    sliders.forEach(([i, s]) => (weights[i] = Math.max(weights[i], s.value / 100)));
    if ($("#blink").checked && (current === rest || full.includes(current.getClip()))) {
      const i = model.morphTargetDictionary["まばたき"];
      weights[i] = Math.max(weights[i], 1 - Math.abs((t % 3.7) - 3.4) * 8);
    }
    renderer.render(scene, camera);
    bones.forEach((b, i) => b.quaternion.copy(saved[i]));
    base.forEach((w, i) => (weights[i] = w));
    frames++;
    if (now - start > 1000) {
      $("#stats").textContent =
        Math.round((frames * 1000) / (now - start)) +
        " FPS · " +
        renderer.info.render.triangles.toLocaleString() +
        " △";
      frames = 0;
      start = now;
    }
  });
}
start().catch((e) => {
  $("#status").textContent = "加载失败，请检查 WebGL 2 与本地资源。" + e.message;
  console.error(e);
});
