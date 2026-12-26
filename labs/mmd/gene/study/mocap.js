import { observeMotion } from "./mocap-dynamics.js";
import { lowerTrack } from "./mocap-lower.js";
import { armReview } from "./mocap-arms.js";
import { readSample } from "./capture-sample.js";
import {
  setupLogin,
  setupDelete,
  qualityName,
  downloadVideo,
  runArmReview,
  cachedVideo,
  capture,
  videoList,
} from "./video-library.js";
import { validate } from "./capture-format.mjs";
import { shoePoints } from "./mocap-support.js";
import { Vector3, CanvasTexture, Sprite, SpriteMaterial } from "three";
import { $, download } from "./workflow.js";
import { viewer, height, scale } from "./character-model.js";
import { captureActor } from "./capture-actor.js";
import { fingers } from "./preset-body.js";
import { animateBody } from "./rig.js";
import { hairPhysics } from "./hair-physics.js";
import { clothPhysics } from "./cloth-physics.js";
import { contactGeometry } from "./mocap-contact.js";
import { cameraAngles } from "./mocap-head.js";
import { torsoAngles } from "./spine.js";
import { expressions } from "./emote.js";
import { fitBlinks } from "./mocap-blink.js";
import { fitCapture, fitLongCapture } from "./mocap-fit.js";
import { samplingRate, displayRate } from "./frame-rate.mjs";
import { loadVideo, detectVideo, region, matchHands } from "./mocap-detect.js";

const message = (s, error = false) => {
  $("status").textContent = s;
  $("status").classList.toggle("error", error);
};
const fail = (e) => message(e.message || String(e), true);
const connections = [
  [7, 5],
  [5, 0],
  [0, 2],
  [2, 8],
  [11, 12],
  [11, 23],
  [12, 24],
  [23, 24],
  ...[11, 12].flatMap((i) => [
    [i, i + 2],
    [i + 2, i + 4],
    [i + 4, i + 8],
    [i + 4, i + 6],
    [i + 6, i + 8],
    [i + 12, i + 14],
    [i + 14, i + 16],
    [i + 16, i + 18],
    [i + 18, i + 20],
    [i + 16, i + 20],
  ]),
];
function bones(ctx, pts) {
  ctx.lineCap = "round";
  ctx.lineWidth = 3;
  for (const [a, b] of connections) {
    if (!pts[a] || !pts[b]) continue;
    ctx.strokeStyle = a % 2 ? "#54ecd0" : "#ffa765";
    ctx.beginPath();
    ctx.moveTo(...pts[a]);
    ctx.lineTo(...pts[b]);
    ctx.stroke();
  }
  for (const i of new Set(connections.flat())) {
    if (!pts[i]) continue;
    ctx.beginPath();
    ctx.fillStyle = "#ecf6ff";
    ctx.arc(...pts[i], 3, 0, 2 * Math.PI);
    ctx.fill();
  }
}
const handSide = () => ["rightWrist", "leftWrist"].indexOf($("shot").value);
const handColors = ["#ffe082", "#ff9786", "#8deaff", "#9bffba", "#bbafff"];
function handBones(ctx, pts) {
  for (let j = 0; j < 5; j++) {
    const first = 1 + j * 4;
    ctx.strokeStyle = ctx.fillStyle = handColors[j];
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(...pts[0]);
    for (let n = 0; n < 4; n++) ctx.lineTo(...pts[first + n]);
    ctx.stroke();
  }
}
function sourceView(source, rect, row, matched) {
  const c = $("videoFrame"),
    ctx = c.getContext("2d");
  ctx.clearRect(0, 0, c.width, c.height);
  if (!source) {
    ctx.font = "24px system-ui";
    ctx.fillStyle = "#b3c7e9";
    ctx.textAlign = "center";
    ctx.fillText("已载入动作数据 · 无原视频", c.width / 2, c.height / 2);
    return;
  }
  const j = handSide();
  const hands = matched ?? (row?.body ? matchHands(row.body, row.palms, rect[2], rect[3]) : []);
  const closeUp = $("shot").value === "face";
  const focus =
    closeUp && row?.body
      ? [0, 1].map((k) => row.body[0][k] * 0.5 + (row.body[7][k] + row.body[8][k]) * 0.25)
      : j >= 0 && row?.body && (hands[j]?.[9] ?? row.body[16 - j]);
  const k = focus ? c.width / (rect[3] * 0.215) : Math.min(c.width / rect[2], c.height / rect[3]),
    w = k * rect[2],
    h = k * rect[3],
    x = c.width / 2 - (focus ? focus[0] : 0.5) * w,
    y = c.height / 2 - (focus ? focus[1] : 0.5) * h;
  ctx.drawImage(source, ...rect, x, y, w, h);
  if (closeUp || !$("overlay").checked || !row?.body) return;
  const xy = (p) => [x + p[0] * w, y + p[1] * h];
  if (!focus || !hands[j])
    bones(
      ctx,
      row.body.map((p) => (p[3] >= 0.28 ? xy(p) : null))
    );
  hands.forEach((p, i) => {
    if (p && (j < 0 || j === i)) handBones(ctx, p.map(xy));
  });
}
function clearRig() {
  const c = $("rigOverlay");
  c.getContext("2d").clearRect(0, 0, c.width, c.height);
}

// Native bone matrices are in pattern coordinates, outside the rendered scene.
function rigPainter(root, camera, nodes, frame, joints) {
  const canvas = $("rigOverlay"),
    ctx = canvas.getContext("2d");
  const bones = nodes.filter((b) => /^J_Bip_[CLR]_/.test(b.name));
  const points = new Map(bones.map((b) => [b, new Vector3()]));
  const soles = ["R", "L"].map((side, i) => ({
    knee: bones.find((b) => b.name === "J_Bip_" + side + "_LowerLeg"),
    foot: bones.find((b) => b.name === "J_Bip_" + side + "_Foot"),
    offsets: shoePoints(joints, i),
  }));
  function screen(v) {
    v.project(camera);
    v.x = ((1 + v.x) * canvas.width) / 2;
    v.y = ((1 - v.y) * canvas.height) / 2;
    return v;
  }
  function link(a, b, color, width) {
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineWidth = width + 2.5;
    ctx.strokeStyle = "#142542cd";
    ctx.stroke();
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  return (legs) => {
    clearRig();
    if (!$("showSkeleton").checked) return;
    ctx.lineCap = "round";
    for (const [bone, v] of points)
      screen(
        v.setFromMatrixPosition(bone.matrixWorld).applyMatrix4(frame).applyMatrix4(root.matrixWorld)
      );
    for (const [bone, v] of points) {
      const parent = points.get(bone.parent);
      if (!parent) continue;
      const color = bone.name.startsWith("J_Bip_L_")
        ? "#54ecd0"
        : bone.name.startsWith("J_Bip_R_")
          ? "#ffa765"
          : "#8bcaff";
      const digit = /Thumb|Index|Middle|Ring|Little/.test(bone.name);
      link(parent, v, color, digit && handSide() < 0 ? 1.5 : 4);
      if (bone.name === "J_Bip_C_Head") link(v, screen(root.userData.focus.clone()), color, 4);
    }
    for (const [bone, v] of points) {
      if (/Thumb|Index|Middle|Ring|Little/.test(bone.name) && handSide() < 0) continue;
      ctx.beginPath();
      ctx.arc(v.x, v.y, 4.5, 0, 2 * Math.PI);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = "#142542";
      ctx.stroke();
    }
    soles.forEach(({ knee, foot, offsets }, i) => {
      const { phase, lock, pitch } = legs[i];
      if (phase === "膝撑" && knee) {
        const p = points.get(knee);
        ctx.beginPath();
        ctx.arc(p.x, p.y, 11, 0, 2 * Math.PI);
        ctx.strokeStyle = "#ffbc33";
        ctx.lineWidth = 4;
        ctx.stroke();
        return;
      }
      if (!foot || !phase || !lock) return;
      offsets.forEach((offset, k) => {
        if (pitch && (k === 1) !== pitch > 0) return;
        const p = screen(
          offset
            .clone()
            .applyMatrix4(foot.matrixWorld)
            .applyMatrix4(frame)
            .applyMatrix4(root.matrixWorld)
        );
        ctx.beginPath();
        ctx.arc(p.x, p.y, 10, 0, 2 * Math.PI);
        ctx.strokeStyle = "#ffbc33";
        ctx.lineWidth = 2 + lock * 2;
        ctx.stroke();
      });
    });
  };
}
function trackingStatus(frame) {
  const side = handSide();
  const measured = frame.matched?.[side];
  $("handStatus").textContent = frame.handStatus
    .map(
      (t, j) =>
        (j ? "左手" : "右手") +
        " · " +
        (frame.waist?.[j] > 0.5 ? "扶腰推断" : $("digits").checked ? t : "关闭") +
        (frame.reaches?.[j]?.gain > 0.5 ? " · 伸展" : "")
    )
    .join("　");
  if (side >= 0 && measured) {
    $("feet").textContent = (side ? "左手" : "右手") + " · 21 点";
    return;
  }
  $("feet").textContent =
    side >= 0
      ? "未检出手部 · 全身参考"
      : frame.legs
          .map((l, i) => {
            const label =
              l.pivotWeight > 0.55
                ? "前掌支撑"
                : l.swing > 0.55
                  ? "摆腿"
                  : (l.phase ?? (l.lock > 0.5 ? "锁定" : "自由"));
            return (i ? "左 · " : "右 · ") + label;
          })
          .join("　");
}
// A faint mark on the fixed floor distinguishes a short hop from
// straightening the knees. Keep it out of the rig and its physics.
function footShadows(scene) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d");
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, "#25375b");
  gradient.addColorStop(1, "#25375b00");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  const map = new CanvasTexture(canvas);
  const spots = [0, 1].map(() => {
    const shade = new Sprite(new SpriteMaterial({ map, depthWrite: false }));
    shade.scale.set(405, 51, 1);
    scene.add(shade);
    return shade;
  });
  return (sample, angle, shot, pitch) => {
    const elevation = (pitch * Math.PI) / 180;
    const depth = 320 * Math.cos(elevation);
    const a = (angle * Math.PI) / 180;
    spots.forEach((spot, j) => {
      const leg = sample.frame.legs[j];
      spot.visible = shot === "dance";
      spot.position.set(
        leg.goal.x * scale - depth * Math.sin(a),
        height(1094) - 5 - 320 * Math.sin(elevation),
        leg.goal.z * scale - depth * Math.cos(a)
      );
      spot.material.opacity = 0.31 / (1 + Math.max(0, leg.goal.y) / 35);
    });
  };
}

async function character(framing) {
  const { root, hairParams, r } = await captureActor();
  const view = viewer($("dancer")),
    binding = await fingers(),
    params = r[2]?.params;
  const surface = contactGeometry(root, params, binding);
  let drawRig;
  const pose = animateBody(root, params, binding, (...args) => {
      drawRig = rigPainter(root, view.camera, ...args);
    }),
    cloth = clothPhysics(root),
    hair = hairPhysics(root);
  const dynamics = {
    bend: 0.45,
    gravity: 1,
    fold: 0.5,
    fabric: 1,
    fabricDrag: 0.95,
    inertia: 1,
    stiffness: 1,
    drag: 0.85,
    collisions: true,
    wind: 0,
  };
  let last;
  function availability() {
    for (const [id, solver] of [
      ["hairMotion", hair],
      ["clothMotion", cloth],
    ]) {
      if (!solver) {
        $(id).checked = false;
        $(id).disabled = true;
        $(id).parentElement.title = "当前模型没有兼容的发片或裙摆网格";
      }
    }
  }
  availability();
  view.mount(root, r[3]?.params, hairParams);
  const face = root.getObjectByName("Face");
  const paint = face && (await expressions(face));
  const shadows = footShadows(root.parent);
  $("modelName").textContent = r[1]?.params.name || "鲸蓝";
  return {
    params,
    binding,
    surface,
    availability,
    invalidate() {
      last = undefined;
    },
    draw(sample, angle, playing, fps, render = true) {
      // Use clip time, not the browser clock. Redrawing a paused frame or
      // orbiting the camera must not inject velocity into the simulation.
      if (last !== sample.index) {
        const simulate =
          last !== undefined &&
          sample.index > last &&
          sample.index - last <= Math.max(1, fps * (playing ? 0.3 : 0.15));
        const hairMotion = $("hairMotion").checked && !!hair;
        const clothMotion = $("clothMotion").checked && !!cloth;
        dynamics.hairSwing = +$("hairSwing").value / 100;
        dynamics.clothSwing = +$("clothSwing").value / 100;
        dynamics.hairSpread = +$("hairSpread").value / 100;
        dynamics.hemWave = +$("hemWave").value / 100;
        dynamics.hairGravity = +$("hairGravity").value / 100;
        dynamics.xpbd = $("xpbd").checked;
        dynamics.selfCollision = $("selfCollision").checked;
        const state = pose(
          {
            pose: "capture",
            strength: 100,
            phase: 0,
            skinning: "native",
            hairMotion,
            hairCollision: true,
            garmentContact: $("contact").checked && $("garmentContact").checked,
          },
          sample,
          undefined,
          playing
        );
        cloth?.capture(state.chestQ, state.reuseDrape && simulate, dynamics);
        if (!simulate || !hairMotion) hair?.reset(0);
        if (!simulate || !clothMotion) cloth?.reset(0);
        const ms = (1000 * sample.index) / fps;
        const clothMoving = clothMotion && cloth.advance(ms, 0, dynamics);
        state.finish(
          clothMotion && $("handCloth").checked
            ? (probes, push) => cloth.press(probes, push, ms, dynamics)
            : undefined
        );
        const hairMoving = hairMotion && hair.advance(ms, 0, dynamics, state.capsules);
        $("physics").textContent =
          [
            hairMotion && hair.count + " 束" + (hairMoving ? "摆动中" : "就绪"),
            clothMotion &&
              (cloth.apron ? "裙摆与围裙" : "裙摆") + (clothMoving ? "摆动中" : "就绪"),
          ]
            .filter(Boolean)
            .join(" · ") || "骨骼跟随";
        last = sample.index;
      }
      if (render) {
        paint?.({ eyes: sample.blink ?? [0, 0] });
        shadows(sample, angle, $("shot").value, framing.pitch);
        view.draw(angle, $("shot").value, false, framing);
        drawRig(sample.frame.legs);
      }
    },
  };
}
function dbAction(mode, run) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("astra-motion", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("captures", { autoIncrement: true });
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result,
        tx = db.transaction("captures", mode);
      const result = run(tx.objectStore("captures"));
      tx.oncomplete = () => {
        db.close();
        resolve(result.result);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}
async function list() {
  const select = $("saved");
  select.length = 1;
  await dbAction("readonly", (store) => {
    const req = store.openCursor(null, "prev");
    req.onsuccess = () => {
      const c = req.result;
      if (c) {
        select.add(new Option(c.value.name, c.key));
        c.continue();
      }
    };
    return req;
  });
}
async function start() {
  const framing = { pitch: 0, zoom: 1, panX: 0, panY: 0 };
  const model = await character(framing);
  const sampleModes = {
    "#sd": "example",
    "#hd": "exampleHD",
    "#full": "exampleFull",
    "#4k": "example4K",
    "#mix": "exampleMix",
  };
  let activeVideo,
    video,
    intro,
    data,
    review,
    fit,
    blinks,
    playing = false,
    raf,
    time = 0,
    controller,
    clock = 0,
    previous = -1;
  const options = () => ({
    smoothing: +$("smooth").value / 100,
    depth: +$("depth").value / 100,
    lock: $("lock").checked,
    fast: $("fast").checked,
    digits: $("digits").checked,
    contact: $("contact").checked,
    garmentContact: $("garmentContact").checked,
    handCloth: $("handCloth").checked,
    roll: $("roll").checked,
    framing: $("framing").checked,
    joint: $("joint").checked,
    spine: $("spine").value === "ik",
    hops: $("hops").checked,
    head: $("head").checked,
    blink: $("blink").checked,
    hairMotion: $("hairMotion").checked,
    clothMotion: $("clothMotion").checked,
    hairSwing: +$("hairSwing").value / 100,
    clothSwing: +$("clothSwing").value / 100,
    hairSpread: +$("hairSpread").value / 100,
    hemWave: +$("hemWave").value / 100,
    hairGravity: +$("hairGravity").value / 100,
    xpbd: $("xpbd").checked,
    selfCollision: $("selfCollision").checked,
    travel: $("travel").checked,
  });
  const presets = { swing: ["hairSwing", "clothSwing"], response: ["hairSpread", "hemWave"] };
  const physicsIds = [...Object.values(presets).flat(), "hairGravity"];
  function updateSwing() {
    for (const id of physicsIds) {
      $(id + "Val").textContent = $(id).value + "%";
      $(id).disabled = !$(id.startsWith("hair") ? "hairMotion" : "clothMotion").checked;
    }
    $("garmentContact").disabled = !$("contact").checked;
    $("handCloth").disabled =
      $("garmentContact").disabled || !$("garmentContact").checked || !$("clothMotion").checked;
    $("xpbd").disabled = !$("clothMotion").checked;
    $("selfCollision").disabled = $("xpbd").disabled || !$("xpbd").checked;
    for (const el of document.querySelectorAll("[data-solver]")) {
      const enabled = el.dataset.solver === "natural";
      const match =
        $("xpbd").checked === enabled &&
        (!enabled || $("selfCollision").checked) &&
        +$("hairGravity").value === (enabled ? 100 : 0);
      el.setAttribute("aria-pressed", String(match));
    }
    for (const [name, ids] of Object.entries(presets)) {
      const current = ids.map((id) => $(id).value).join(",");
      for (const el of document.querySelectorAll("[data-" + name + "]"))
        el.setAttribute("aria-pressed", String(el.dataset[name] === current));
    }
  }
  function busy(on) {
    for (const e of document.querySelectorAll("button,select,input"))
      if (e.id !== "cancel") e.disabled = on;
    if (!on) {
      model.availability();
      updateSwing();
      $("nextHop").disabled = !fit?.frames.some((f) => f.lift && f.hop.peak);
      $("nextBlink").disabled = !fit || !blinks.peaks.length;
      $("nextHand").disabled = !fit || !fit.frames.some((f) => f.matched.some(Boolean));
      $("roll").disabled = !$("lock").checked;
      $("detect").disabled = !video;
      updateSound();

      for (const id of ["play", "prev", "next", "seek", "refit", "store", "export"])
        $(id).disabled = !fit;
    }
  }
  function show(t, force = false) {
    if (!fit) return;
    time = Math.max(0, Math.min(data.duration, t));
    const index = Math.min(data.frames.length - 1, Math.floor(time * data.fps + 1e-6));
    if (!force && previous === index && time < data.duration) return;
    previous = index;
    const sample = fit.sample(index / data.fps);
    const angle = +$("angle").value;
    $("seek").value = time;
    $("chapter").value = String(Math.floor(index / data.fps / 60) * 60);
    const lids = blinks.track[index];
    if ($("blink").checked) sample.blink = lids;
    const label = !blinks.available
      ? "无眼部数据"
      : !$("blink").checked
        ? "已关闭"
        : data.frames[index].eyes
          ? "闭合度"
          : lids.some(Boolean)
            ? "短时插值"
            : "未检出";
    $("blinkStatus").textContent =
      label +
      (sample.blink && blinks.available
        ? "　左眼 " + Math.round(lids[0] * 100) + "%　右眼 " + Math.round(lids[1] * 100) + "%"
        : "");
    $("time").textContent = time.toFixed(2) + " / " + data.duration.toFixed(2) + " s";
    const source = intro && time < intro.duration ? intro : video;
    sourceView(
      source,
      source && region(source, data.crop),
      data.frames[sample.index],
      sample.frame.matched
    );
    trackingStatus(sample.frame);
    if (sample.frame.lift && handSide() < 0) $("feet").textContent += "　· 短跳";
    const f = sample.frame;
    const body = data.frames[index].body;
    if (handSide() < 0 && (!body || [27, 28, 31, 32].every((k) => body[k][3] < 0.28)))
      $("feet").textContent = body ? "脚部不可见 · 估计" : "身体未检出 · 插值";
    if (handSide() < 0 && f.hidden > 0.01)
      $("feet").textContent =
        f.kneel > 0.95
          ? "双膝支撑 · 推断"
          : f.kneel > 0
            ? "跪姿过渡 · 推断"
            : "近景 · 下肢估计，暂停位移";
    if (handSide() < 0 && f.turn?.weight > 0.5 && !f.hidden)
      $("feet").textContent += Math.cos(f.turn.angle) < -0.5 ? "　· 背身推断" : "　· 转向推断";
    const camera = f.rotation.clone().multiply(f.q.上半身).multiply(f.q.頭);
    const status = !$("head").checked
      ? "旧版 · 身体关键点"
      : !f.headWeight
        ? "身体估计"
        : f.headTurn
          ? "转身推断"
          : f.headWeight < 0.99
            ? "过渡"
            : f.headMeasured
              ? "面部识别"
              : "短时插值";
    $("headStatus").textContent =
      status +
      "　" +
      cameraAngles(camera)
        .map((v, j) => ["水平", "俯仰", "侧倾"][j] + " " + v.toFixed(1) + "°")
        .join("　");
    const { input, output } = torsoAngles(sample.frame, fit.joints);
    $("torso").textContent =
      "识别估计 → 模型　" +
      ["髋倾", "侧弯", "扭转"]
        .map((name, k) => name + " " + input[k].toFixed(1) + "° → " + output[k].toFixed(1) + "°")
        .join("　");
    model.draw(sample, angle, playing, data.fps);
  }
  function updateSound() {
    $("sound").disabled = !video;
    $("volume").disabled = !video || !$("sound").checked;
    if (!video) return;
    video.muted = !$("sound").checked;
    video.volume = Number($("volume").value) / 100;
  }
  $("sound").onchange = updateSound;
  $("volume").oninput = updateSound;

  // Only the full video supplies sound and drives the motion clock.
  // The optional higher resolution opening is a muted reference layer.
  function syncIntro(t, play) {
    if (!intro) return;
    if (t >= intro.duration) {
      intro.pause();
      return;
    }
    if (!play || Math.abs(intro.currentTime - t) > 0.065) intro.currentTime = t;
    if (play && intro.paused)
      intro.play().catch((e) => {
        if (e.name !== "AbortError") fail(e);
      });
  }
  function stop() {
    playing = false;
    video?.pause();
    intro?.pause();
    cancelAnimationFrame(raf);
    $("play").textContent = "播放";
  }
  function seek(t, step = false) {
    stop();
    if (!fit) return;
    if (!step) model.invalidate();
    const target = Math.max(0, Math.min(t, data.duration));
    if (video) video.currentTime = Math.min(target + 0.0001, video.duration - 0.0001);
    syncIntro(target + 0.0001, false);
    show(target, true);
  }
  function tick(now) {
    if (!playing) return;
    const t = video ? video.currentTime : time + (now - clock) * 0.001 * +$("speed").value;
    clock = now;
    if (t >= data.duration || video?.ended) {
      if (!$("loop").checked) {
        seek(data.duration);
        return;
      }
      if (video) {
        video.currentTime = 0;
        syncIntro(0, true);
        video.play().catch(fail);
      }
      show(0, true);
    } else {
      syncIntro(t, true);
      show(t);
    }
    raf = requestAnimationFrame(tick);
  }
  $("play").onclick = async () => {
    if (playing) {
      stop();
      return;
    }
    if (time >= data.duration - 0.002) seek(0);
    try {
      if (video) {
        video.playbackRate = +$("speed").value;
        if (intro) intro.playbackRate = video.playbackRate;
        const current = video;
        await current.play();
        if (current !== video || current.paused) return;
        syncIntro(current.currentTime, true);
      }
      playing = true;
      clock = performance.now();
      $("play").textContent = "暂停";
      raf = requestAnimationFrame(tick);
    } catch (e) {
      stop();
      fail(e);
    }
  };
  $("speed").onchange = () => {
    if (video) video.playbackRate = +$("speed").value;
    if (intro) intro.playbackRate = +$("speed").value;
  };
  $("chapter").onchange = (e) => seek(+e.target.value);
  $("seek").oninput = (e) => seek(+e.target.value);
  $("prev").onclick = () => seek((previous - 1) / data.fps);
  $("next").onclick = () => seek((previous + 1) / data.fps, true);
  function replaceVideo(next) {
    selectVideo(null);
    stop();
    if (video && video !== next) {
      video.onseeked = null;
      URL.revokeObjectURL(video.src);
    }
    if (intro) {
      intro.onseeked = null;
      URL.revokeObjectURL(intro.src);
      intro = null;
    }
    for (const id of Object.values(sampleModes)) $(id).setAttribute("aria-pressed", "false");
    $("detect").title = "";
    sampleName = null;
    $("turnExample").hidden = $("hipExamples").hidden = true;
    video = next;
    updateSound();
    if (video)
      video.onseeked = () => {
        if (!playing && !controller && fit) show(time, true);
      };
  }
  function reportProjection({ history, count, events, parts, final }) {
    const el = $("projectEvents");
    $("projectSummary").hidden = false;
    $("projectStats").textContent = count
      ? "反投影 · " +
        count +
        " 个肢体帧 · 平均偏差占肢长 " +
        history.map((x) => (x * 100).toFixed(1) + "%").join(" → ") +
        " · 接触修正后 " +
        (100 * final).toFixed(1) +
        "%"
      : "未发现连续可信的偏差";
    $("projectStats").title = parts
      .map(
        ([n, b, a], j) =>
          (j ? "腿" : "臂") +
          " · " +
          n +
          " 个肢体帧 · " +
          (b * 100).toFixed(1) +
          "% → " +
          (a * 100).toFixed(1) +
          "%"
      )
      .join(" / ");
    el.length = 0;
    el.add(new Option("定位修正 / 待复查片段", ""));
    const peaks = [];
    for (const ev of events.sort((a, b) => b.before - b.after - (a.before - a.after))) {
      if (
        peaks.some(
          (p) =>
            p.k === ev.k && p.unresolved === ev.unresolved && Math.abs(ev.i - p.i) < data.fps * 0.65
        )
      )
        continue;
      peaks.push(ev);
    }
    for (const p of peaks.sort((a, b) => a.i - b.i)) {
      const t = p.i / data.fps;
      el.add(
        new Option(
          t.toFixed(2) +
            " s · " +
            ["右臂", "左臂", "右腿", "左腿"][p.k] +
            " " +
            Math.round(p.before * 100) +
            "% → " +
            Math.round(p.after * 100) +
            (p.unresolved ? "% · 待复查" : "%"),
          t
        )
      );
    }
    el.hidden = !peaks.length;
  }
  $("projectEvents").onchange = ({ target }) => {
    if (target.value) {
      stop();
      seek(+target.value);
      target.value = "";
    }
  };
  $("temporal").onchange = $("rounds").onchange = () => refit();
  async function refit() {
    updateSwing();
    $("roll").disabled = !$("lock").checked;
    if (!data) return;
    stop();
    model.invalidate();
    $("projectSummary").hidden = true;
    const config = options();
    const rounds = +$("rounds").value;
    if (!$("temporalOption").hidden && $("temporal").checked)
      config.temporal = {
        ...review.lower,
        fps: data.fps,
        width: data.width,
        height: data.height,
        hands: config.fast && $("armFusion").checked,
      };
    if (rounds && !$("projectOption").hidden)
      config.projection = {
        ...review.lower,
        width: data.width,
        height: data.height,
        rounds,
        hands: config.fast && $("armFusion").checked,
        report: reportProjection,
      };
    if (data.frames.length > 1500) {
      busy(true);
      try {
        fit = await fitLongCapture(
          data,
          model.params,
          model.binding,
          config,
          model.surface,
          (stage) => message(stage + " · " + data.frames.length + " 帧")
        );
        message("已就绪 · " + $("clipName").value);
      } catch (e) {
        fail(e);
        if (!fit) throw e;
        return;
      } finally {
        busy(false);
      }
    } else fit = fitCapture(data, model.params, model.binding, config, model.surface);
    $("nextHop").disabled = !fit.frames.some((f) => f.lift && f.hop.peak);
    show(time, true);
  }
  async function activate(raw, name, source, settings, arms) {
    validate(raw);
    if (settings) {
      $("head").checked = settings.head === true;
      $("blink").checked = settings.blink !== false;
      $("hops").checked = settings.hops === true;
      $("spine").value = settings.spine ? "ik" : "legacy";
      for (const [id, key] of [
        ["smooth", "smoothing"],
        ["depth", "depth"],
      ]) {
        $(id).value = settings[key] * 100;
        $(id + "Val").textContent = $(id).value + "%";
      }
      for (const id of physicsIds)
        $(id).value = Number.isFinite(settings[id]) ? settings[id] * 100 : $(id).defaultValue;
      for (const id of ["lock", "travel", "fast"]) $(id).checked = !!settings[id];
      for (const id of [
        "roll",
        "framing",
        "joint",
        "hairMotion",
        "clothMotion",
        "digits",
        "contact",
        "garmentContact",
        "handCloth",
        "xpbd",
        "selfCollision",
      ])
        $(id).checked = settings[id] !== false;
      model.availability();
    }
    replaceVideo(source);
    fit = null;
    review = arms;
    $("armOption").hidden = !review;
    $("flowOption").hidden = !review?.dual;
    $("flowFusion").checked = true;
    $("armFusion").checked = true;
    $("legOption").hidden = !arms?.lower;
    $("legFusion").checked = true;
    $("power").checked = true;
    data = reviewedMotion(arms?.enhanced ?? raw);
    blinks = fitBlinks(raw);
    $("chapter").hidden = data.duration <= 60;
    $("chapter").length = 0;
    for (let s = 0; s < data.duration; s += 60)
      $("chapter").add(new Option(Math.floor(s / 60) + ":00", s));
    time = 0;
    $("detect").textContent = "重新识别";
    $("clipName").value = name;
    $("seek").max = data.duration;
    // Keep the user’s auto/manual preference when switching clips.
    $("crop").value = data.crop;
    $("credit").hidden = !source || !name.startsWith("舞蹈 · 右侧全身");
    $("dancer").style.visibility = "";
    await refit();
    updateCounts();
    seek(0);
    message("已就绪 · " + name);
  }
  function updateCounts() {
    const counts = fit.frames.map((f) => f.matched.filter(Boolean).length);
    $("info").textContent =
      data.width +
      " × " +
      data.height +
      "　/　" +
      sourceLabel(video) +
      " · 采样 " +
      displayRate(data.fps) +
      " fps　/　身体 " +
      data.frames.filter((f) => f.body).length +
      " / " +
      data.frames.length +
      " 帧　/　面部 " +
      data.frames.filter((f) => f.face).length +
      " 帧　/　闭眼 " +
      blinks.peaks.length +
      " 处　/　手部与腕点匹配 " +
      counts.filter(Boolean).length +
      " 帧　/　双手 " +
      counts.filter((n) => n === 2).length +
      " 帧" +
      (review && $("armFusion").checked
        ? "　/　RTMW 手臂复核 " +
          (review.dual && !$("flowFusion").checked ? review.dualCount : review.count) +
          " 帧"
        : "") +
      (review?.dual && $("armFusion").checked && $("flowFusion").checked
        ? "　/　光流补点 " + review.flowCount + " 帧"
        : "") +
      (data.lowerReview ? "　/　腿部与转身复核" : "");
  }
  let sampleName;
  async function example(mode = "example") {
    const previousTime = sampleName && video ? time : 0;
    const mix = mode === "exampleMix",
      full4K = mode === "example4K",
      full = mode === "exampleFull" || mix || full4K,
      hd = mode === "exampleHD";
    const filename = full4K ? "kz-full-4k" : full ? "kz-full" : hd ? "kz30-hd" : "kz30";
    stop();
    busy(true);
    message(full ? "读取完整舞蹈与动作缓存…" : "读取本机样片…");
    let opening;
    try {
      const [{ raw, blob }, first] = await Promise.all([
        readSample(filename),
        mix ? readSample("kz30-hd") : null,
      ]);
      if (first) {
        // Both crops store normalized image points and metric world points.
        if (
          first.raw.fps !== raw.fps ||
          first.raw.duration >= raw.duration ||
          Math.abs(first.raw.width / first.raw.height - raw.width / raw.height) > 0.01
        )
          throw Error("开场与全片机位不匹配");
        opening = await loadVideo(first.blob);
        if (Math.abs(opening.duration - first.raw.duration) > 0.01)
          throw Error("开场时长与动作缓存不匹配");
        raw.frames.splice(0, first.raw.frames.length, ...first.raw.frames);
      }
      const name = full4K
        ? "完整版 · 全程 4K 源"
        : mix
          ? "完整版 · 前 30 秒 4K 源，后续 480p"
          : full
            ? "完整版 · 480p"
            : hd
              ? "30s · 4K 源"
              : "30s · 480p";
      await activate(raw, "舞蹈 · 右侧全身 " + name, await loadVideo(blob));
      if (opening) {
        intro = opening;
        opening = null;
        intro.onseeked = video.onseeked;
        $("detect").title = "重新识别将使用完整的 480p 视频";
      }
      sampleName = filename;
      $(mode).setAttribute("aria-pressed", "true");
      $("turnExample").hidden = $("hipExamples").hidden = false;
      seek(previousTime < raw.duration ? previousTime : 0);
    } catch (e) {
      fail(e);
    } finally {
      if (opening) URL.revokeObjectURL(opening.src);
      busy(false);
    }
  }
  for (const id of Object.values(sampleModes)) $(id).onclick = () => example(id);
  const library = $("videoLibrary");
  setupLogin($, fail);
  const refreshLibrary = () => videoList(library, activeVideo?.key);
  setupDelete(
    $,
    async (item) => {
      if (activeVideo?.key === item.key) {
        replaceVideo(null);
        review = data = fit = blinks = null;
        $("biliUrl").value = "";
        await example();
      }
      await refreshLibrary();
      message("已删除 " + qualityName(item.quality) + " 缓存 · " + item.title);
    },
    fail
  );
  const defaultCredit = $("credit").href,
    defaultLabel = $("credit").textContent;
  function selectVideo(item) {
    activeVideo = item;
    $("reviewSaved").hidden = !item || !fit || !!(review?.dual && review.lower);
    library.value = item?.key ?? "";
    $("credit").href = item?.link ?? defaultCredit;
    $("credit").textContent = item ? "B 站原视频 ↗" : defaultLabel;
    if (item) {
      $("credit").hidden = false;
      $("biliUrl").value = item.link;
      $("credit").textContent =
        qualityName(item.quality) +
        " · " +
        video.videoWidth +
        " × " +
        video.videoHeight +
        " · B 站原视频 ↗";
    }
  }
  function sourceLabel(v) {
    return !v
      ? "动作数据"
      : v.sourceFps
        ? "源 " + displayRate(v.sourceFps) + " fps"
        : "源帧率未知（自动按 30 fps）";
  }
  function previewVideo(next, name, crop) {
    replaceVideo(next);
    $("projectSummary").hidden =
      $("temporalOption").hidden =
      $("projectOption").hidden =
      $("powerOption").hidden =
      $("legOption").hidden =
      $("armOption").hidden =
      $("flowOption").hidden =
        true;
    review = null;
    data = fit = blinks = null;
    $("chapter").hidden = true;
    $("blinkStatus").textContent = "";
    time = 0;
    $("credit").hidden = true;
    $("clipName").value = name.slice(0, 60);
    $("crop").value = crop;
    $("info").textContent =
      "选择裁切范围并开始识别 · " +
      video.videoWidth +
      " × " +
      video.videoHeight +
      " · " +
      sourceLabel(video);
    $("seek").value = 0;
    $("time").textContent = "0.00 s";
    $("detect").textContent = "开始识别";
    clearRig();
    $("dancer").style.visibility = "hidden";
    $("headStatus").textContent = $("feet").textContent = $("handStatus").textContent = "";
    sourceView(video, region(video, crop));
    message(name);
  }
  $("syncVideos").onclick = () => refreshLibrary().catch(fail);
  $("biliForm").onsubmit = (e) => {
    e.preventDefault();
    runCapture({ url: $("biliUrl").value });
  };
  library.onchange = () => {
    const item = library.selectedOptions[0]?.item;
    if (item) runCapture({ item });
    else library.value = activeVideo?.key ?? "";
  };
  $("source").onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    stop();
    busy(true);
    try {
      previewVideo(await loadVideo(file), file.name, "full");
    } catch (e) {
      fail(e);
    } finally {
      busy(false);
      e.target.value = "";
    }
  };
  $("crop").onchange = () => {
    if (video) {
      stop();
      sourceView(video, region(video, $("crop").value));
      message("裁切预览 · 重新识别后生效");
    }
  };
  function reviewedMotion(raw) {
    const use = review?.lower && $("legFusion").checked;
    $("powerOption").hidden = !use || !$("joint").checked;
    $("projectOption").hidden = $("powerOption").hidden || !$("power").checked;
    $("temporalOption").hidden = $("projectOption").hidden || !review?.lower?.videoPose3D;
    if (!use) return raw;
    const legs = lowerTrack(raw, review.lower);
    return $("power").checked && $("joint").checked
      ? observeMotion(legs, review.lower, $("armFusion").checked && $("fast").checked)
      : legs;
  }
  $("power").onchange =
    $("joint").onchange =
    $("fast").onchange =
    $("legFusion").onchange =
    $("armFusion").onchange =
    $("flowFusion").onchange =
      async () => {
        if (!review) return refit();
        $("flowOption").hidden = !review.dual || !$("armFusion").checked;
        data = !$("armFusion").checked
          ? review.original
          : review.dual && !$("flowFusion").checked
            ? review.dual
            : review.enhanced;
        data = reviewedMotion(data);
        await refit();
        updateCounts();
      };
  const command = $("edgeCommand");
  if (/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(location.origin)) {
    command.value =
      'msedge.exe --user-data-dir="%LOCALAPPDATA%\\TinyGrail\\MocapEdge" --force-high-performance-gpu --no-first-run --app=' +
      location.origin +
      "/gene/study/mocap.html";
    command.onclick = () => command.select();
  } else $("gpuHelp").hidden = true;
  const device = $("compute");
  try {
    const saved = localStorage.getItem("mocap.device");
    if ([...device.options].some((o) => o.value === saved)) device.value = saved;
  } catch {}
  device.onchange = () => {
    try {
      localStorage.setItem("mocap.device", device.value);
    } catch {}
    $("computeState").textContent = "待识别 · " + device.selectedOptions[0].text;
  };
  $("detect").onclick = () => runCapture({});
  $("reviewSaved").onclick = () =>
    runCapture({ item: library.selectedOptions[0]?.item ?? activeVideo, manual: true });
  async function runCapture({ url, item, manual = false }) {
    if (controller) return;
    stop();
    busy(true);
    controller = new AbortController();
    const { signal } = controller;
    const settings = {
      crop: $("crop").value,
      fps: +$("fps").value,
      hands: $("hands").checked,
      faces: $("faces").checked,
      limit: +$("clipLimit").value,
    };
    $("cancel").hidden = $("progress").hidden = false;
    $("progress").removeAttribute("value");
    let next, warning;
    async function reviewCached(key, raw, auto) {
      const previous = await armReview(key, raw, signal);
      if ((!manual && (!auto || !$("autoArms").checked)) || (previous?.dual && previous.lower))
        return previous;
      try {
        message("主机正在加载 RTMW 和人物分割模型…");
        $("progress").value = 0;
        await runArmReview(key, signal, ({ frame, total }) => {
          $("progress").value = frame / total;
          message("全身复核 · RTMW 与光流 " + frame + " / " + total + " 帧");
        });
        const result = await armReview(key, raw, signal);
        if (!result) throw Error("结果与视频不匹配");
        if (!result.dual) warning = "已完成 RTMW 复核，主机缺少分割模型";
        return result;
      } catch (e) {
        signal.throwIfAborted();
        warning = "自动复核未完成，已保留原识别 · " + e.message;
        return previous;
      }
    }
    try {
      if (url) {
        message("正在解析 B 站视频…");
        item = await downloadVideo(
          url,
          $("biliQuality").value === "fast" ? "fast" : +$("biliQuality").value,
          signal,
          ({ bytes, total, quality }) => {
            if (total) $("progress").value = bytes / total;
            message(
              qualityName(quality) +
                " 下载中 · " +
                (bytes / 1048576).toFixed(1) +
                " MB" +
                (total ? " / " + (total / 1048576).toFixed(1) + " MB" : "")
            );
          }
        );
        await refreshLibrary();
      }
      if (item) {
        message("读取缓存 · " + qualityName(item.quality) + " · " + item.title);
        next = await loadVideo(await cachedVideo(item.key, signal));
        signal.throwIfAborted();
        settings.fps = samplingRate(next.sourceFps || item.sourceFps, settings.fps);
        const saved = item.track;
        if (saved && (!url || Object.keys(settings).every((k) => settings[k] === saved[k]))) {
          message("恢复已识别动作…");
          const record = await capture(item.key, signal);
          validate(record.data);
          if (record.data.duration > next.duration + 0.05) throw Error("识别时长与视频不匹配");
          $("hands").checked = record.hands;
          $("faces").checked = record.faces;
          $("clipLimit").value = record.limit;
          const arms = await reviewCached(item.key, record.data, !!url);
          $("cancel").hidden = $("progress").hidden = true;
          await activate(record.data, item.title.slice(0, 60), next, undefined, arms);
          selectVideo(item);
          if (warning) message(warning, true);
          return;
        }
        previewVideo(next, item.title, settings.crop);
        selectVideo(item);
        if (!url) {
          message("已缓存 · 选择裁切范围后开始识别");
          return;
        }
      }
      settings.fps = samplingRate(video.sourceFps, settings.fps);
      $("progress").value = 0;
      message("加载本地识别模型…");
      $("computeState").textContent = "初始化 · " + device.selectedOptions[0].text;
      const raw = await detectVideo(video, {
        ...settings,
        device: device.value,
        onDevice: (name) => {
          $("computeState").textContent = "最近识别设备 · " + name;
        },
        signal,
        progress: (i, n, c, row) => {
          $("progress").value = i / n;
          message("正在识别 " + i + " / " + n + " 帧 · " + displayRate(settings.fps) + " fps");
          sourceView(c, [0, 0, c.width, c.height], row);
        },
      });
      signal.throwIfAborted();
      const current = activeVideo;
      if (current) {
        message("保存识别结果…");
        try {
          await capture(current.key, signal, { ...settings, data: raw });
          await refreshLibrary();
        } catch (e) {
          warning = "识别完成，缓存保存失败 · " + e.message;
        }
      }
      signal.throwIfAborted();
      const arms = current && !warning && (await reviewCached(current.key, raw, true));
      $("cancel").hidden = $("progress").hidden = true;
      await activate(raw, $("clipName").value, video, undefined, arms);
      if (current) selectVideo(current);

      if (warning) message(warning, true);
    } catch (e) {
      if (fit) seek(time);
      else if (video) {
        video.currentTime = 0;
        sourceView(video, region(video, $("crop").value));
      }
      if (e.name === "AbortError")
        message(activeVideo ? "已取消 · 视频缓存已保留" : url ? "已取消下载" : "已取消识别");
      else fail(e);
    } finally {
      if (next && next !== video) URL.revokeObjectURL(next.src);
      library.value = activeVideo?.key ?? "";
      controller = null;
      $("cancel").hidden = $("progress").hidden = true;
      busy(false);
    }
  }
  $("cancel").onclick = () => controller?.abort();
  let currentShot;
  function updateShot() {
    if (currentShot !== $("shot").value) {
      currentShot = $("shot").value;
      Object.assign(framing, { zoom: 1, panX: 0, panY: 0 });
    }
    const face = $("shot").value === "face";
    $("faceShot").textContent = face ? "返回全身" : "头部特写";
    $("faceShot").setAttribute("aria-pressed", String(face));
    refreshCamera();
  }
  $("showSkeleton").onchange = $("overlay").onchange = $("shot").onchange = updateShot;
  $("faceShot").onclick = () => {
    $("shot").value = $("shot").value === "face" ? "dance" : "face";
    updateShot();
  };
  $("turnExample").onclick = () => {
    $("shot").value = "face";
    updateShot();
    seek(2.16);
  };
  $("head").onchange = refit;
  $("blink").onchange = () => show(time, true);
  $("nextBlink").onclick = () => {
    const i = blinks.peaks.find((i) => i > previous) ?? blinks.peaks[0];
    $("shot").value = "face";
    updateShot();
    seek(i / data.fps);
    message("闭眼定位 · " + (blinks.peaks.indexOf(i) + 1) + " / " + blinks.peaks.length);
  };
  $("nextHand").onclick = () => {
    if (!fit) return;
    const j = handSide(),
      { frames } = fit;
    const visible = (i) => (j < 0 ? frames[i].matched.some(Boolean) : !!frames[i].matched[j]);
    // Prefer the middle of a sustained detection over a single noisy tip.
    const runs = [];
    for (let i = 0; i < frames.length; ) {
      if (!visible(i)) {
        i++;
        continue;
      }
      const from = i;
      while (i < frames.length && visible(i)) i++;
      runs.push({ length: i - from, index: Math.floor((from + i - 1) / 2) });
    }
    if (runs.length) {
      const good = runs.filter((r) => r.length >= Math.max(2, Math.round(data.fps * 0.12)));
      const list = good.length ? good : runs;
      const t = (list.find((r) => r.index > previous) ?? list[0]).index / data.fps;
      seek(t);
      message("手势定位 · " + t.toFixed(2) + " s");
      return;
    }
    message("当前侧未检出手部，请切换左右手或重新识别");
  };
  $("refit").onclick = refit;
  $("spine").onchange = refit;
  $("hops").onchange = refit;
  $("nextHop").onclick = () => {
    const peaks = fit.frames.flatMap((f, i) => (f.lift && f.hop.peak ? [i] : []));
    if (peaks.length) seek((peaks.find((i) => i > previous) ?? peaks[0]) / data.fps);
  };
  for (const button of document.querySelectorAll("[data-beat]"))
    button.onclick = () => seek(+button.dataset.beat);
  for (const id of ["smooth", "depth"]) {
    $(id).oninput = () => ($(id + "Val").textContent = $(id).value + "%");
    $(id).onchange = refit;
  }
  for (const id of ["lock", "travel", "roll", "framing", "digits", "contact"])
    $(id).onchange = refit;
  // During playback the next sample reads the new range without
  // dropping velocity. When paused, replay a short lead-in in clip
  // time so both settings can be compared on exactly the same pose.
  function previewSwing() {
    if (playing || !fit || previous < 0) return;
    model.invalidate();
    const start = Math.max(0, previous - Math.ceil(data.fps * 0.4));
    for (let i = start; i < previous; i++)
      model.draw(fit.sample(i / data.fps), 0, false, data.fps, false);
    show(time, true);
  }
  for (const id of physicsIds) {
    $(id).oninput = updateSwing;
    $(id).onchange = previewSwing;
  }
  for (const [name, ids] of Object.entries(presets))
    for (const el of document.querySelectorAll("[data-" + name + "]"))
      el.onclick = () => {
        const values = el.dataset[name].split(",");
        ids.forEach((id, i) => ($(id).value = values[i]));
        updateSwing();
        previewSwing();
      };
  for (const el of document.querySelectorAll("[data-solver]"))
    el.onclick = () => {
      const enabled = el.dataset.solver === "natural";
      $("xpbd").checked = enabled;
      $("selfCollision").checked = true;
      $("hairGravity").value = enabled ? 100 : 0;
      updateSwing();
      previewSwing();
    };
  for (const id of ["xpbd", "selfCollision", "garmentContact", "handCloth"])
    $(id).onchange = () => {
      updateSwing();
      previewSwing();
    };
  for (const id of ["hairMotion", "clothMotion"])
    $(id).onchange = () => {
      updateSwing();
      model.invalidate();
      show(time, true);
    };
  const canvas = $("dancer");
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  function refreshCamera(yaw = +$("angle").value) {
    $("angle").value = yaw;
    $("degrees").textContent =
      $("angle").value +
      "° · 俯仰 " +
      Math.round(framing.pitch) +
      "° · " +
      Math.round(framing.zoom * 100) +
      "%";
    show(time, true);
  }
  function resetCamera(yaw) {
    Object.assign(framing, { pitch: 0, zoom: 1, panX: 0, panY: 0 });
    refreshCamera(yaw);
  }
  $("angle").oninput = () => refreshCamera();
  $("resetCamera").onclick = () => resetCamera(0);
  for (const el of document.querySelectorAll("[data-view]"))
    el.onclick = () => resetCamera(+el.dataset.view);

  // object-fit: contain can leave horizontal gutters outside the rendered image.
  function viewportHeight() {
    return Math.min(canvas.clientHeight, (canvas.clientWidth * canvas.height) / canvas.width);
  }
  let drag;
  canvas.oncontextmenu = (e) => e.preventDefault();
  canvas.onpointerdown = (e) => {
    if (drag || (e.button !== 0 && e.button !== 2)) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      pan: e.button === 2,
      yaw: +$("angle").value,
    };
    canvas.style.cursor = drag.pan ? "move" : "grabbing";
  };
  canvas.onlostpointercapture = (e) => {
    if (drag?.id !== e.pointerId) return;
    drag = null;
    canvas.style.cursor = "";
  };
  canvas.onpointermove = (e) => {
    if (drag?.id !== e.pointerId) return;
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    drag.x = e.clientX;
    drag.y = e.clientY;
    const h = viewportHeight();
    if (drag.pan) {
      framing.panX += (dx * canvas.height) / (h * canvas.width);
      framing.panY += dy / h;
    } else {
      drag.yaw -= dx;
      if (Math.abs(drag.yaw) > 180) drag.yaw = ((((drag.yaw + 180) % 360) + 360) % 360) - 180;
      framing.pitch = clamp(framing.pitch + (dy * 150) / h, -85, 85);
    }
    refreshCamera(drag.yaw);
  };
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const box = canvas.getBoundingClientRect(),
        h = viewportHeight();
      const x = ((e.clientX - box.left - box.width / 2) * canvas.height) / (h * canvas.width);
      const y = (e.clientY - box.top - box.height / 2) / h;
      const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? h : 1);
      const zoom = clamp(framing.zoom * Math.exp(-delta * 0.0015), 0.25, 8);
      const ratio = zoom / framing.zoom;
      framing.panX = x + (framing.panX - x) * ratio;
      framing.panY = y + (framing.panY - y) * ratio;
      framing.zoom = zoom;
      refreshCamera();
    },
    { passive: false }
  );
  const record = () => ({
    name: $("clipName").value.trim() || "未命名动作",
    settings: options(),
    data,
  });
  $("store").onclick = async () => {
    try {
      const r = record();
      await dbAction("readwrite", (s) => s.add(r));
      await list();
      message("已保存到本机动作库 · " + r.name);
    } catch (e) {
      fail(e);
    }
  };
  $("export").onclick = () =>
    download(
      "astra-motion.json",
      new Blob([JSON.stringify(record())], { type: "application/json" })
    );
  async function restore(promise) {
    stop();
    busy(true);
    try {
      const r = await promise;
      await activate(r.data, String(r.name), null, r.settings);
    } catch (e) {
      fail(e);
    } finally {
      busy(false);
      $("saved").value = "";
    }
  }
  $("saved").onchange = (e) => {
    if (e.target.value) restore(dbAction("readonly", (s) => s.get(+e.target.value)));
  };
  $("import").onchange = (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (file)
      restore(
        file.size > 256 * 1024 * 1024
          ? Promise.reject(Error("动作文件过大"))
          : file.text().then(JSON.parse)
      );
  };
  const query = new URLSearchParams(location.search);
  const shot = query.get("hand");
  if (shot === "right" || shot === "left") $("shot").value = shot + "Wrist";
  const shotName = query.get("shot");
  if (["face", "hair", "dress"].includes(shotName)) $("shot").value = shotName;
  if (query.get("head") === "0") $("head").checked = false;
  updateShot();
  if (query.get("hops") === "0") $("hops").checked = false;
  if (query.get("spine") === "legacy") $("spine").value = "legacy";
  refreshLibrary().catch(() => {
    library.options[0].textContent = "视频缓存暂不可用";
  });
  await example(sampleModes[location.hash]);
  const at = Number(query.get("t"));
  if (fit && Number.isFinite(at) && at > 0) seek(at);
  await list();
}
start().catch(fail);
