import { prepareTile } from "./realtime-crop.mjs";
import { activity, targetRate, due } from "./realtime-rate.mjs";
import { readSample } from "./capture-sample.js";
import { packModel, unpackModel } from "./model-store.js";
import { $ } from "./workflow.js";
import { captureActor } from "./capture-actor.js";
import { viewer } from "./character-model.js";
import { animateBody } from "./rig.js";
import { fingers } from "./preset-body.js";
import { expressions } from "./emote.js";
import { blendCapture, fitCapture, fitLongCapture } from "./mocap-fit.js";
import { fitBlinks } from "./mocap-blink.js";
import { region, waitVideo } from "./mocap-detect.js";
import { videoList, cachedVideo, capture } from "./video-library.js";
import { validate } from "./capture-format.mjs";
import { readTiming, displayRate } from "./frame-rate.mjs";

const video = $("input"),
  overlay = $("overlay"),
  ctx = overlay.getContext("2d");
const clock = () => performance.now();
const status = (msg, error = false) => {
  $("status").textContent = msg;
  $("status").classList.toggle("error", error);
};
const format = (t) => Math.floor(t / 60) + ":" + (t % 60).toFixed(2).padStart(5, "0");
const options = {
  depth: 0.82,
  smoothing: 0.58,
  lock: true,
  roll: true,
  joint: true,
  spine: true,
  hops: true,
  fast: true,
  head: true,
  travel: true,
  digits: true,
  framing: false,
};
const metrics = {
  raf: "浏览器回调 fps",
  input: "输入 fps",
  detect: "识别 fps",
  draw: "角色绘制 fps",
  flowCost: "光流 ms",
  fingerStep: "指关节速度 P95 °/s",
  fingerError: "指关节偏差 °",
  fingerMove: "平均指关节速度 °/s",
  fingerRef: "参考手次",
  flowShare: "光流占比 %",
  handsRateHit: "手部命中 %",
  bothRateHit: "双手命中 %",
  faceRateHit: "面部命中 %",
  handsGood: "手部有效 fps",
  faceGood: "面部有效 fps",
  handsFps: "手部 fps",
  faceFps: "面部 fps",
  smooth: "绘制间隔 P95 ms",
  hands: "手部返回 ms",
  face: "面部返回 ms",
  observed: "新姿态 fps",
  latency: "平均延迟 ms",
  p95: "P95 延迟 ms",
  skip: "跳过帧占比 %",
  body: "身体 ms",
  ik: "全身 IK ms",
  render: "实时角色 ms",
  reference: "离线角色 ms",
  distance: "关键点偏差 %",
  angle: "关节偏差 °",
};
for (const [id, title] of Object.entries(metrics)) {
  const cell = document.createElement("div");
  cell.textContent = title;
  const value = document.createElement("strong");
  value.id = "m-" + id;
  cell.append(value);
  $("metrics").append(cell);
}
let levels = { body: 1, hands: 1, face: 1 },
  activeSource,
  sourceCanvas;
const cadence = { next: -Infinity };
function hz(kind) {
  return targetRate(kind, +$(kind + "Rate").value, rate || 60, levels, $("adaptive").checked);
}
function original() {
  if ($("detailSource").value === "scaled" || (!lanes.has("hands") && !lanes.has("face"))) return;
  // Retain the selected region at 1:1 without pinning a hardware decoder surface.
  sourceCanvas ??= new OffscreenCanvas(rect[2], rect[3]);
  sourceCanvas.getContext("2d", { alpha: false }).drawImage(video, ...rect, 0, 0, rect[2], rect[3]);
  return sourceCanvas.transferToImageBitmap();
}
let pending,
  session = 0;
let stats, started, elapsed, lastPresented;
let flowThread,
  flowBusy = false,
  flowCanvas;
function trackFlow(row, image) {
  if (flowBusy || !row.flow) return;
  if (!flowThread) {
    flowThread = new Worker(new URL("./realtime-flow-worker.mjs", import.meta.url), {
      type: "module",
    });
    flowThread.onmessage = ({ data }) => {
      flowBusy = false;
      if (data.epoch !== epoch || data.session !== session) return;
      const r = history.find((f) => f.time === data.time);
      if (r) r.frame.flow = data.states;
      if (data.measure) add("flowCost", data.ms);
    };
    flowThread.onerror = (e) => {
      flowThread.terminate();
      flowThread = null;
      flowBusy = false;
      fail(Error(e.message || "光流线程异常"));
    };
  }
  flowBusy = true;
  const { width, height } = image;
  flowCanvas ??= new OffscreenCanvas(192, 96);
  const tile = flowCanvas.getContext("2d", { alpha: false });
  const span = height * 0.24;
  for (const j of [0, 1]) {
    const p = row.frame.body[16 - j];
    tile.drawImage(
      image,
      p[0] * width - span / 2,
      p[1] * height - span / 2,
      span,
      span,
      j * 96,
      0,
      96,
      96
    );
  }
  const pixels = flowCanvas.transferToImageBitmap();
  flowThread.postMessage(
    {
      time: row.time,
      epoch,
      session,
      width,
      height,
      measure: row.measure,
      image: pixels,
      body: row.frame.body,
    },
    [pixels]
  );
}
let lastFinger;
const colors = {
  实测: "#63edc7",
  光流: "#55bcff",
  插值: "#bcabff",
  先验: "#ffbf64",
  过渡: "#9eb2c8",
  回退: "#51667e",
};
function handChart() {
  $("handPanel").hidden = !$("hands").checked;
  if ($("handPanel").hidden) return;
  $("handInfo").replaceChildren(
    ...Object.entries(colors).map(([key, color]) => {
      const el = document.createElement("span");
      el.style.color = color;
      el.textContent = "■ " + key + " " + (stats.handCounts?.[key] ?? 0);
      return el;
    })
  );
  const canvas = $("fingerChart"),
    w = canvas.clientWidth;
  if (!w) return;
  canvas.width = w * 2;
  canvas.height = 216;
  const c = canvas.getContext("2d");
  c.scale(2, 2);
  c.font = "12px sans-serif";
  const series = stats.series ?? [],
    end = series.at(-1)?.time ?? 0;
  for (const j of [0, 1]) {
    const y = j * 52 + 39;
    c.fillStyle = "#c7d8e8";
    c.fillText(j ? "左手" : "右手", 0, y - 10);
    c.fillStyle = "#263c58";
    c.fillRect(37, y, w - 37, 1);
    c.strokeStyle = "#bbdfff";
    c.lineWidth = 1.5;
    c.beginPath();
    let prev;
    for (const row of series) {
      const x = w + ((row.time - end) * (w - 37)) / 8;
      const v = row.values[j];
      if (!v) continue;
      const level = y - Math.min(34, v.angle * 0.65);
      if (prev && row.time - prev.time < 0.18) {
        c.fillStyle = colors[prev.kind];
        c.fillRect(prev.x, y + 4, x - prev.x + 0.5, 5);
        c.lineTo(x, level);
      } else c.moveTo(x, level);
      prev = { x, time: row.time, kind: v.kind };
    }
    c.stroke();
  }
}
function handStats(sample, target) {
  const t = target.time;
  const counts = (stats.handCounts ??= {});
  const series = (stats.series ??= []),
    entry = { time: t, values: [] };
  series.push(entry);
  while (series.length && t - series[0].time > 8) series.shift();
  const rates = (stats.speeds ??= []);
  const ref =
    $("compare").checked && offline && t < offline.data.duration
      ? offline.track.sample(Math.round(t * offline.data.fps) / offline.data.fps).frame
      : null;
  sample.sides.forEach(({ name }, j) => {
    const kind = sample.frame.handStatus[j];
    counts[kind] = (counts[kind] ?? 0) + 1;
    const ids = Object.keys(sample.q).filter((k) => k.startsWith(name) && k.includes("指"));
    if (!ids.length) return;
    entry.values.push({
      kind,
      angle:
        (ids.reduce((s, id) => s + 2 * Math.acos(Math.min(1, Math.abs(sample.q[id].w))), 0) * 180) /
        Math.PI /
        ids.length,
    });
    const diff = (q) =>
      ((ids.reduce((sum, k) => sum + sample.q[k].angleTo(q[k]), 0) / ids.length) * 180) / Math.PI;
    if (lastFinger && t > lastFinger.time && t - lastFinger.time < 0.18) {
      const speed = diff(lastFinger.q) / (t - lastFinger.time);
      rates.push(speed);
      add("fingerMove", speed);
    }
    if (ref?.handStatus[j] === "实测") add("fingerError", diff(ref.q));
  });
  lastFinger = { time: t, q: sample.q };
}
function reset() {
  lastFinger = null;
  session++;
  lastDraw = undefined;
  pending?.source?.close();
  pending?.image.close();
  pending = null;
  stats = { input: 0, detect: 0, draw: 0, latencies: [], intervals: [], sums: {}, counts: {} };
  started = video.paused ? null : clock();
  elapsed = 0;
  lastPresented = null;
  report();
}
function add(k, value) {
  if (!Number.isFinite(value)) return;
  stats.sums[k] = (stats.sums[k] ?? 0) + value;
  stats.counts[k] = (stats.counts[k] ?? 0) + 1;
}
function report() {
  const sec = (elapsed + (started === null ? 0 : clock() - started)) / 1000;
  const mean = (k) => stats.sums[k] / stats.counts[k];
  const times = stats.latencies.slice().sort((a, b) => a - b);
  const readings = {
    fingerStep: stats.speeds?.slice().sort((a, b) => a - b)[
      Math.ceil(stats.speeds.length * 0.95) - 1
    ],
    fingerRef: stats.counts.fingerError ?? 0,
    flowShare:
      (100 * (stats.handCounts?.["光流"] ?? 0)) /
      Object.values(stats.handCounts ?? {}).reduce((a, b) => a + b, 0),
    raf: (stats.callbacks ?? 0) / sec,
    input: stats.input / sec,
    detect: stats.detect / sec,
    draw: stats.draw / sec,
    handsFps: (stats.counts.hands ?? 0) / sec,
    faceFps: (stats.counts.face ?? 0) / sec,
    handsRateHit: (100 * (stats.counts.handsHit ?? 0)) / stats.counts.hands,
    bothRateHit: (100 * (stats.counts.bothHit ?? 0)) / stats.counts.hands,
    faceRateHit: (100 * (stats.counts.faceHit ?? 0)) / stats.counts.face,
    handsGood: (stats.counts.handsHit ?? 0) / sec,
    faceGood: (stats.counts.faceHit ?? 0) / sec,
    observed: times.length / sec,
    smooth: stats.intervals.slice().sort((a, b) => a - b)[
      Math.ceil(stats.intervals.length * 0.95) - 1
    ],
    p95: times[Math.ceil(times.length * 0.95) - 1],
    skip: (100 * Math.max(0, stats.input - stats.detect)) / stats.input,
  };
  const fmt = (v) => (Number.isFinite(v) ? v.toFixed(1) : "—");
  for (const k of Object.keys(metrics)) $("m-" + k).textContent = fmt(readings[k] ?? mean(k));
  $("period").textContent =
    sec.toFixed(1) + " 秒 · " + stats.draw + " / " + stats.detect + " 次绘制 / 身体识别";
  handChart();
  $("rates").textContent =
    ($("adaptive").checked ? "动态" : "固定") +
    "目标 fps　" +
    ["body", "hands", "face"]
      .map((k, i) => ["身体", "手部", "面部"][i] + " " + (lanes.has(k) ? fmt(hz(k)) : "—"))
      .join("　") +
    "　｜　手脸输入 " +
    ($("detailSource").value !== "scaled" && rect
      ? rect[2] + " × " + rect[3]
      : canvas
        ? canvas.width + " × " + canvas.height
        : "—");
  $("detail").textContent =
    "采集 " +
    fmt(mean("copy")) +
    " ms　手部命中 " +
    (stats.counts.handsHit ?? 0) +
    " / " +
    (stats.counts.hands ?? 0) +
    "　面部命中 " +
    (stats.counts.faceHit ?? 0) +
    " / " +
    (stats.counts.face ?? 0) +
    "　对照 " +
    (stats.counts.angle ?? 0) +
    " 帧　｜　青色为实时检测，金色为同时间离线检测。";
}
function pause() {
  lastDraw = undefined;
  video.pause();
  status("已暂停 · 可拖动进度条");
  if (started !== null) {
    elapsed += clock() - started;
    started = null;
  }
  $("play").textContent = "继续播放";
  report();
}
function fail(e) {
  console.error(e.stack || e);
  pause();
  status(e.message || String(e), true);
}
async function createView(id, binding, { root, hairParams, r }) {
  const view = viewer($(id)),
    params = r[2]?.params;
  const pose = animateBody(root, params, binding);
  view.mount(root, r[3]?.params, hairParams);
  const face = root.getObjectByName("Face");
  const paint = face && (await expressions(face));
  return {
    params,
    draw(s, blink) {
      const state = pose(
        {
          pose: "capture",
          strength: 100,
          phase: 0,
          skinning: "native",
          hairMotion: false,
          garmentContact: false,
        },
        s,
        undefined,
        true
      );
      state.finish();
      paint?.({ eyes: blink ?? [0, 0] });
      view.draw(+$("angle").value, "dance");
    },
  };
}
const edges = [
  [11, 12],
  [11, 23],
  [12, 24],
  [23, 24],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
  [23, 25],
  [25, 27],
  [24, 26],
  [26, 28],
  [7, 0],
  [0, 8],
];
const landmarks = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
function trace(points, offline) {
  if (!points || !$("points").checked) return;
  const xy = (p) => [p[0] * overlay.width, p[1] * overlay.height];
  ctx.strokeStyle = offline ? "#ffbf50" : "#21ffdc";
  ctx.lineWidth = offline ? 4 : 2.5;
  ctx.setLineDash(offline ? [6, 5] : []);
  ctx.beginPath();
  for (const [a, b] of edges) {
    if (points[a][3] < 0.45 || points[b][3] < 0.45) continue;
    ctx.moveTo(...xy(points[a]));
    ctx.lineTo(...xy(points[b]));
  }
  ctx.stroke();
}
function compare(frame, ref, live, other) {
  if (ref?.body) {
    let sum = 0,
      n = 0;
    for (const k of landmarks) {
      const a = frame.body[k],
        b = ref.body[k];
      if (Math.min(a[3], b[3]) < 0.5) continue;
      sum += Math.hypot(((a[0] - b[0]) * rect[2]) / rect[3], a[1] - b[1]);
      n++;
    }
    if (n >= 6) add("distance", (100 * sum) / n);
  } else return;
  let angles = 0;
  for (let j = 0; j < 2; j++) {
    const a = live.arms[j],
      b = other.arms[j];
    angles +=
      a.up.angleTo(b.up) +
      a.up.clone().invert().multiply(a.fore).angleTo(b.up.clone().invert().multiply(b.fore));
    for (const k of ["足", "ひざ"]) {
      const key = (j ? "左" : "右") + k;
      angles += live.q[key].angleTo(other.q[key]);
    }
  }
  add("angle", (angles * 180) / Math.PI / 8);
}

let actor,
  reference,
  binding,
  worker,
  working = false,
  epoch = 0,
  rect,
  rate,
  canvas,
  copy,
  offline,
  history = [],
  origin,
  lastOutput,
  current;
function clear() {
  epoch++;
  levels = { body: 1, hands: 1, face: 1 };
  cadence.next = -Infinity;
  displayed = null;
  previous = shown = lastDraw = lastTick = undefined;
  refIndex = -1;
  for (const l of lanes.values()) {
    l.next = -Infinity;
  }
  history = [];
  origin = lastOutput = current = undefined;
  ctx.clearRect(0, 0, overlay.width, overlay.height);
  $("liveTime").textContent = $("refTime").textContent = "—";
  $("live").hidden = $("offline").hidden = true;
  reset();
}
function render(result, measure) {
  const { row, sample, blink } = result;
  const t = row.time;
  const start = clock();
  actor.draw(sample, blink);
  const end = clock();
  $("live").hidden = false;
  $("liveTime").textContent = format(t);
  if (measure) {
    stats.draw++;
    add("render", end - start);
    if (lastDraw != null) stats.intervals.push(end - lastDraw);
    lastDraw = end;
    if (shown !== current && row.measure && row.session === session) {
      add("latency", end - row.start);
      stats.latencies.push(end - row.start);
    }
    shown = current;
  }
  ctx.clearRect(0, 0, overlay.width, overlay.height);
  if ($("compare").checked) {
    const available = offline && t < offline.data.duration;
    $("missing").hidden = !!available;
    $("offline").hidden = !available;
    $("refTime").textContent = available ? format(t) : "—";
    if (available) {
      const i = Math.min(offline.data.frames.length - 1, Math.round(t * offline.data.fps));
      $("refTime").textContent = format(i / offline.data.fps);
      const raw = offline.data.frames[i];
      const before = clock();
      const other = offline.track.sample(i / offline.data.fps);
      if (!measure || i !== refIndex) {
        reference.draw(other, offline.eyes[i]);
        refIndex = i;
        if (measure) add("reference", clock() - before);
      }
      if (measure) {
        compare(row.frame, raw, sample.frame, other.frame);
      }
      trace(raw.body, true);
    }
  }
  trace(row.frame.body, false);
}

// Each result is based only on observed frames. Keep a bounded trailing
// window, never an accumulating inference queue or a precomputed live track.
function solve(row, refresh = false) {
  const start = clock();
  if (history.length && row.time - history.at(-1).time > 0.45) history = [];
  origin ??= (row.frame.body[23][0] + row.frame.body[24][0]) / 2;
  if (!refresh) {
    const prev = history.at(-1);
    levels = activity(
      prev?.frame.body,
      row.frame.body,
      row.time - prev?.time,
      rect[2] / rect[3],
      levels
    );
    history.push(row);
  }
  while (history.length > 18 || row.time - history[0].time > 0.6) history.shift();
  const delay = row.measure ? +$("delay").value / 1000 : 0;
  const index = history.findLastIndex((r) => r.time <= row.time - delay + 0.0001);
  if (index < 0 || (!refresh && history[index].time === lastOutput)) return;
  const target = history[index];
  const fps =
    history.length > 1 ? Math.min(60, (history.length - 1) / (row.time - history[0].time)) : rate;
  const data = {
    width: rect[2],
    height: rect[3],
    times: history.map((r) => r.time),
    handMode: $("handMode").value,
    frames: history.map((r) => r.frame),
    fps,
    duration: history.length / fps,
  };
  const track = fitCapture(data, actor.params, binding, {
    ...options,
    liveOrigin: origin,
    digits: $("hands").checked,
  });
  const sample = track.sample(index / fps);
  // Ease into late detections and limit per-bone jumps on reacquisition.
  if (
    data.handMode !== "base" &&
    current &&
    target.time > current.row.time &&
    target.time - current.row.time < 0.2
  ) {
    const dt = target.time - current.row.time;
    for (const [id, q] of Object.entries(sample.q))
      if (id.includes("指")) {
        const prev = current.sample.q[id];
        const gain = Math.min(
          1 - Math.exp(-dt / 0.068),
          (dt * 3.0) / Math.max(0.001, q.angleTo(prev))
        );
        q.slerp(prev, 1 - gain);
      }
  }
  const eyeIndex = history.findLastIndex(
    (r, i) => i <= index && r.frame.eyes && target.time - r.time < 0.14
  );
  const blink = $("face").checked && eyeIndex >= 0 ? fitBlinks(data).track[eyeIndex] : null;
  lastOutput = target.time;
  if (row.measure && !refresh) {
    add("ik", clock() - start);
    if (target.measure && $("hands").checked) handStats(sample, target);
  }
  previous = refresh ? previous : current;
  current = { row: target, sample, blink, received: clock() };
  if (!video.paused && $("motion").value !== "raw") return;
  render(current, !refresh && row.measure && target.measure && target.session === session);
}
let ready = false,
  pendingPreview = false,
  lastSubmitted = -1;
function resize() {
  sourceCanvas = null;
  const k = Math.min(1, +$("size").value / Math.max(rect[2], rect[3]));
  canvas = new OffscreenCanvas(Math.round(rect[2] * k), Math.round(rect[3] * k));
  copy = canvas.getContext("2d", { alpha: false, willReadFrequently: false });
  overlay.width = canvas.width;
  overlay.height = canvas.height;
}
function submit(time, measure, start) {
  if (!ready || video.readyState < 2) return;
  if (time <= lastSubmitted || (measure && !due(cadence, time, hz("body")))) return;
  lastSubmitted = time;
  const before = clock();
  const source = original();
  copy.drawImage(video, ...rect, 0, 0, canvas.width, canvas.height);
  const image = canvas.transferToImageBitmap();
  if (measure) add("copy", clock() - before);
  pending?.image.close();
  pending?.source?.close();
  pending = {
    time,
    epoch,
    session,
    measure,
    start,
    image,
    source,
    flow: $("hands").checked && ["flow", "both"].includes($("handMode").value),
  };
  dispatch();
}
function dispatch() {
  if (working || !pending || !worker) return;
  working = true;
  const { source, ...task } = pending;
  activeSource = source;
  worker.postMessage(task, [task.image]);
  pending = null;
}
function preview() {
  if (working) pendingPreview = true;
  else submit(video.currentTime, false, clock());
}
function onFrame(now, meta) {
  video.requestVideoFrameCallback(onFrame);
  if (!ready || video.paused || video.seeking || started === null) return;
  stats.input += lastPresented === null ? 1 : Math.max(1, meta.presentedFrames - lastPresented);
  lastPresented = meta.presentedFrames;
  $("seek").value = meta.mediaTime;
  $("clock").value = format(meta.mediaTime) + " / " + format(video.duration);
  submit(meta.mediaTime, true, now);
}
const lanes = new Map();
let gpuName = "";
function device() {
  $("device").textContent =
    [...lanes]
      .map(
        ([k, l]) =>
          ({ body: "全身", hands: "手部", face: "面部" })[k] +
          " " +
          l.delegate +
          (l.fallback ? "（回退）" : "")
      )
      .join("　") +
    "　" +
    gpuName;
}
async function launch(kind, delegate) {
  const w = new Worker(new URL("./realtime-worker.js", import.meta.url));
  const lane = {
    w,
    delegate,
    busy: true,
    next: -Infinity,
    fallback: delegate !== $("backend").value,
  };
  lanes.set(kind, lane);
  try {
    await new Promise((resolve, reject) => {
      let initialized = false;
      const fault = (e) => {
        if (lanes.get(kind) !== lane) return;
        w.terminate();
        if (!initialized) return reject(e);
        if (kind === "body") {
          working = false;
          activeSource?.close();
          activeSource = null;
          worker = null;
        }
        if (delegate === "GPU") {
          console.warn(kind, e);
          launch(kind, "CPU")
            .then(() => {
              if (kind === "body") {
                worker = lanes.get(kind).w;
                dispatch();
                if (video.paused && !working) {
                  lastSubmitted = -1;
                  preview();
                }
              }
            })
            .catch(fail);
        } else {
          ready = false;
          fail(e);
        }
      };
      w.onerror = (e) => fault(Error(e.message || "识别线程异常"));
      w.onmessage = ({ data }) => {
        if (data.error) return fault(Error(data.error));
        if (data.ready) {
          lane.busy = false;
          initialized = true;
          resolve();
          return;
        }
        lane.busy = false;
        const source = kind === "body" ? activeSource : null;
        if (kind === "body") {
          activeSource = null;
          working = false;
          dispatch();
        }
        if (data.epoch !== epoch || data.session !== session) {
          source?.close();
          data.image?.close();
          if (kind === "body" && pendingPreview) {
            pendingPreview = false;
            preview();
          }
          return;
        }
        if (kind !== "body") {
          const target = history.find((r) => r.time === data.time);
          if (target) Object.assign(target.frame, data.patch);
          if (target?.flow && data.patch.palms?.length)
            flowThread?.postMessage({
              seed: true,
              epoch,
              session,
              time: data.time,
              palms: data.patch.palms,
            });
          if (data.measure) {
            add(kind, clock() - data.start);
            if (data.patch.palms?.length === 2) add("bothHit", 1);
            if (data.patch.face || data.patch.palms?.length) add(kind + "Hit", 1);
          }
          if (target && video.paused && target === history.at(-1)) solve(target, true);
          return;
        }
        const { image, ...row } = data;
        try {
          if (row.measure) {
            stats.detect++;
            add("body", row.bodyMs);
          }
          if (row.frame.body) {
            solve(row);
            details(row, image, source);
            trackFlow(row, image);
            status(
              video.ended ? "播放结束" : video.paused ? "已暂停 · 可拖动进度条" : "实时识别中"
            );
          } else status("人体暂时不可见 · 保持上次姿态");
        } catch (e) {
          fail(e);
        } finally {
          source?.close();
          image.close();
        }
        if (pendingPreview) {
          pendingPreview = false;
          preview();
        }
      };
      w.postMessage({
        config: {
          kind,
          sensitive: $("sensitive").checked,
          native: $("detailSource").value !== "scaled",
          model: $("model").value,
          delegate,
        },
      });
    });
    device();
  } catch (e) {
    w.terminate();
    if (delegate === "CPU") throw e;
    console.warn(kind, e);
    await launch(kind, "CPU");
  }
}
function details(row, image, source) {
  for (const kind of ["hands", "face"]) {
    const lane = lanes.get(kind);
    if (!lane || !due(lane, row.time, hz(kind))) continue;
    lane.busy = true;
    const {
      image: tile,
      sourceRect,
      boxes,
    } = prepareTile(
      lane,
      kind,
      source ?? image,
      row.frame.body,
      !!source,
      $("detailSource").value === "turned"
    );
    lane.w.postMessage(
      {
        time: row.time,
        start: row.start,
        session,
        epoch,
        measure: row.measure,
        body: row.frame.body,
        boxes,
        sourceRect,
        image: tile,
      },
      [tile]
    );
  }
}
async function setupWorker() {
  for (const l of lanes.values()) l.w.terminate();
  activeSource?.close();
  activeSource = null;
  lanes.clear();
  working = pendingPreview = false;
  await Promise.all(
    ["body", "hands", "face"]
      .filter((k) => k === "body" || $(k).checked)
      .map((k) => launch(k, $("backend").value))
  );
  worker = lanes.get("body").w;
}
let previous,
  shown,
  lastDraw,
  lastTick,
  refIndex = -1,
  deadline = 0,
  timer,
  displayed;
function onDisplay(now) {
  requestAnimationFrame(onDisplay);
  if (started !== null) {
    stats.callbacks = (stats.callbacks ?? 0) + 1;
    if ($("motion").value === "vsync") tick(now);
  }
}
function schedule() {
  clearTimeout(timer);
  if (started === null || video.paused || ["raw", "vsync"].includes($("motion").value)) return;
  const now = clock();
  if (now >= deadline - 0.5) {
    deadline = Math.max(deadline + 1000 / 60, now + 5);
    tick(now);
  }
  timer = setTimeout(schedule, Math.max(0, deadline - clock() - 1));
}
function tick(now) {
  if (!ready || video.paused || !current || $("motion").value === "raw" || started === null) return;
  if ($("motion").value === "vsync" && lastTick != null && now - lastTick < 15) return;
  lastTick = now;
  if (!current.row.measure || current.row.session !== session) return;
  const gap = clock() - current.received;
  if (gap > 160 && shown === current) return;
  let sample = current.sample;
  if (previous) {
    const dt = current.row.time - previous.row.time;
    if (dt > 0 && dt < 0.2) {
      // Blend out the previous pose over one measured sample interval,
      // then use bounded angular velocity to bridge late observations.
      const age = (clock() - current.received) / 1000;
      const lead = $("motion").value !== "smooth" ? Math.min(0.045, dt * 0.72) : 0;
      const t = Math.min(1 + lead / dt, (age + lead) / dt);
      sample = blendCapture(previous.sample, current.sample, t);
    }
  }
  if (displayed && gap < 200 && lastDraw != null && clock() - lastDraw < 80) {
    const gain = 1 - Math.exp(-Math.max(5, clock() - lastDraw) / 12);
    sample = blendCapture(displayed, sample, gain);
  }
  displayed = sample;
  render({ ...current, sample }, true);
}
async function readClip() {
  const option = $("clip").selectedOptions[0],
    key = option.value;
  let blob, raw;
  if (option.item) {
    const item = option.item;
    [blob, raw] = await Promise.all([
      cachedVideo(key),
      item.track ? capture(key).then((r) => r.data) : null,
    ]);
  } else {
    ({ blob, raw } = await readSample(key));
  }
  if (raw) validate(raw);
  if (video.src) URL.revokeObjectURL(video.src);
  const loaded = waitVideo(video, "loadeddata");
  video.src = URL.createObjectURL(blob);
  await loaded;
  rate = (await readTiming(blob))?.fps || raw?.fps || 25;
  rect = region(video, raw?.crop ?? (key.startsWith("BV1KzUDzbEiu-") ? "right" : "full"));
  $("source").textContent = rect[2] + " × " + rect[3] + " · " + displayRate(rate) + " fps";
  $("crop").style.setProperty("--ratio", rect[2] / rect[3]);
  video.style.width = (100 * video.videoWidth) / rect[2] + "%";
  video.style.left = (-100 * rect[0]) / rect[2] + "%";
  $("seek").max = video.duration;
  $("seek").value = 0;
  $("clock").value = format(0) + " / " + format(video.duration);
  resize();
  offline = null;
  if (raw) {
    status("准备离线对照…");
    const track = await fitLongCapture(raw, actor.params, binding, options, null, (s) =>
      status("离线对照 · " + s)
    );
    offline = { data: raw, track, eyes: fitBlinks(raw).track };
  }
  layout();
}
function layout() {
  $("ref").hidden = !$("compare").checked;
  $("panes").classList.toggle("pair", !$("compare").checked);
}
function resetTrack() {
  lastSubmitted = -1;
  pendingPreview = false;
  clear();
}
async function configure(load, init) {
  pause();
  ready = false;
  resetTrack();
  $("handMode").disabled = !$("hands").checked;
  $("sensitive").disabled = $("detailSource").value === "scaled" || !$("hands").checked;
  $("player").disabled = $("tools").disabled = true;
  status("加载识别器与视频…");
  try {
    await Promise.all([init ? setupWorker() : null, load ? readClip() : null]);
    ready = true;
    status("预热识别器和角色绘制…");
    preview();
    const timeout = clock() + 30000;
    while (ready && (working || [...lanes.values()].some((l) => l.busy)) && clock() < timeout)
      await new Promise((r) => setTimeout(r, 40));
    if (ready) status("已就绪 · 点击开始播放");
  } catch (e) {
    fail(e);
  } finally {
    $("player").disabled = !ready;
    $("tools").disabled = false;
  }
}
async function play() {
  try {
    if (video.ended) {
      video.currentTime = 0;
      resetTrack();
    }
    if (!ready) return;
    await video.play();
    if (video.paused) return;
    started = clock();
    deadline = started;
    schedule();
    lastPresented = null;
    $("play").textContent = "暂停";
    status("实时识别中");
  } catch (e) {
    fail(e);
  }
}
async function main() {
  reset();
  if (!video.requestVideoFrameCallback || !window.OffscreenCanvas)
    throw Error("请使用支持视频帧回调和离屏画布的浏览器");
  binding = await fingers();
  const model = await captureActor();
  const packed = await packModel(model.root);
  const copyRoot = await unpackModel(packed);
  model.root = await unpackModel(packed);
  actor = await createView("live", binding, model);
  reference = await createView("offline", binding, { ...model, root: copyRoot });
  const gl = $("live").getContext("webgl2");
  const info = gl?.getExtension("WEBGL_debug_renderer_info");
  if (info) gpuName = gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
  const volume = $("volume");
  video.volume = 0.2;
  volume.value = "20";
  volume.oninput = () => {
    video.volume = +volume.value / 100;
    $("level").value = volume.value + "%";
    if (video.volume > 0) {
      video.muted = false;
      $("sound").checked = true;
    }
  };
  requestAnimationFrame(onDisplay);
  video.requestVideoFrameCallback(onFrame);
  video.onended = () => {
    pause();
    $("play").textContent = "重播";
    status("播放结束");
  };
  $("play").onclick = () => (video.paused ? play() : pause());
  $("restart").onclick = () => {
    pause();
    resetTrack();
    video.currentTime = 0;
    play();
  };
  $("seek").oninput = () => {
    pause();
    resetTrack();
    video.currentTime = +$("seek").value;
    $("clock").value = format(video.currentTime) + " / " + format(video.duration);
  };
  video.onseeked = () => {
    if (ready && video.paused) preview();
  };
  $("sound").onchange = () => (video.muted = !$("sound").checked);
  for (const id of ["handMode", "adaptive", "bodyRate", "handsRate", "faceRate"])
    $(id).onchange = () => {
      resetTrack();
      if (video.paused) preview();
    };
  $("reset").onclick = reset;
  $("motion").onchange = () => {
    reset();
    deadline = clock();
    schedule();
  };
  $("clip").onchange = () => configure(true, true);
  for (const key of ["backend", "model", "face", "hands", "detailSource", "sensitive"])
    $(key).onchange = () => configure(false, true);
  $("size").onchange = () => {
    resize();
    configure(false, true);
  };
  $("delay").onchange = () => {
    resetTrack();
    if (video.paused) preview();
  };
  $("compare").onchange = () => {
    layout();
    reset();
    if (current) render(current, false);
  };
  for (const key of ["angle", "points"])
    $(key).onchange = () => {
      if (current) render(current, false);
    };
  setInterval(report, 400);
  const list = document.createElement("select");
  videoList(list)
    .then(() => {
      const group = document.createElement("optgroup");
      group.label = "B 站视频库";
      for (const option of [...list.options].slice(1)) {
        const q = option.item.quality;
        option.textContent = option.textContent.replace(
          /^原画/,
          { 32: "480p", 64: "720p", 80: "1080p", 116: "1080p60", 120: "4K", 74: "720p60" }[q] ??
            "Q" + q
        );
        group.append(option);
      }
      if (group.children.length) $("clip").append(group);
    })
    .catch(() => {});
  await configure(true, true);
}
main().catch(fail);
