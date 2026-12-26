import { readSample } from "./capture-sample.js";
import { packModel, unpackModel } from "./model-store.js";
import { $ } from "./workflow.js";
import { captureActor } from "./capture-actor.js";
import { viewer } from "./character-model.js";
import { animateBody } from "./rig.js";
import { fingers } from "./preset-body.js";
import { expressions } from "./emote.js";
import { fitCapture, fitLongCapture } from "./mocap-fit.js";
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
  input: "输入 fps",
  detect: "识别 fps",
  draw: "角色更新 fps",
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
let pending,
  session = 0;
let stats, started, elapsed, lastPresented;
function reset() {
  session++;
  pending?.image.close();
  pending = null;
  stats = { input: 0, detect: 0, draw: 0, latencies: [], sums: {}, counts: {} };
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
    input: stats.input / sec,
    detect: stats.detect / sec,
    draw: stats.draw / sec,
    p95: times[Math.ceil(times.length * 0.95) - 1],
    skip: (100 * Math.max(0, stats.input - stats.detect)) / stats.input,
  };
  const fmt = (v) => (Number.isFinite(v) ? v.toFixed(1) : "—");
  for (const k of Object.keys(metrics)) $("m-" + k).textContent = fmt(readings[k] ?? mean(k));
  $("period").textContent =
    sec.toFixed(1) + " 秒 · " + stats.draw + " / " + stats.detect + " 帧输出姿态";
  $("detail").textContent =
    "采集 " +
    fmt(mean("copy")) +
    " ms　手部 " +
    fmt(mean("hand")) +
    " ms　面部 " +
    fmt(mean("face")) +
    " ms　对照 " +
    (stats.counts.angle ?? 0) +
    " 帧　｜　青色为实时检测，金色为同时间离线检测。";
}
function pause() {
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
    add("latency", end - row.start);
    stats.latencies.push(end - row.start);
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
      reference.draw(other, offline.eyes[i]);
      if (measure) {
        add("reference", clock() - before);
        compare(row.frame, raw, sample.frame, other.frame);
      }
      trace(raw.body, true);
    }
  }
  trace(row.frame.body, false);
}

// Each result is based only on observed frames. Keep a bounded trailing
// window, never an accumulating inference queue or a precomputed live track.
function solve(row) {
  const start = clock();
  if (history.length && row.time - history.at(-1).time > 0.45) history = [];
  origin ??= (row.frame.body[23][0] + row.frame.body[24][0]) / 2;
  history.push(row);
  while (history.length > 18 || row.time - history[0].time > 0.6) history.shift();
  const delay = row.measure ? +$("delay").value / 1000 : 0;
  const index = history.findLastIndex((r) => r.time <= row.time - delay + 0.0001);
  if (index < 0 || history[index].time === lastOutput) return;
  const target = history[index];
  const fps =
    history.length > 1 ? Math.min(60, (history.length - 1) / (row.time - history[0].time)) : rate;
  const data = {
    width: rect[2],
    height: rect[3],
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
  const blink = $("face").checked ? fitBlinks(data).track[index] : null;
  lastOutput = target.time;
  if (row.measure) add("ik", clock() - start);
  current = { row: target, sample, blink };
  render(current, row.measure && target.measure && target.session === session);
}
let ready = false,
  pendingPreview = false,
  lastSubmitted = -1;
function resize() {
  const k = Math.min(1, +$("size").value / Math.max(rect[2], rect[3]));
  canvas = new OffscreenCanvas(Math.round(rect[2] * k), Math.round(rect[3] * k));
  copy = canvas.getContext("2d", { alpha: false, willReadFrequently: false });
  overlay.width = canvas.width;
  overlay.height = canvas.height;
}
function submit(time, measure, start) {
  if (!ready || video.readyState < 2) return;
  if (time <= lastSubmitted + 0.0001) return;
  lastSubmitted = time;
  const before = clock();
  copy.drawImage(video, ...rect, 0, 0, canvas.width, canvas.height);
  const image = canvas.transferToImageBitmap();
  if (measure) add("copy", clock() - before);
  pending?.image.close();
  pending = { time, epoch, session, measure, start, image };
  dispatch();
}
function dispatch() {
  if (working || !pending) return;
  working = true;
  worker.postMessage(pending, [pending.image]);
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
async function setupWorker() {
  worker?.terminate();
  working = pendingPreview = false;
  worker = new Worker(new URL("./realtime-worker.js", import.meta.url));
  await new Promise((resolve, reject) => {
    let initialized = false;
    const error = (e) => {
      working = false;
      if (initialized) {
        ready = false;
        fail(e);
      } else reject(e);
    };
    worker.onerror = (e) => error(Error(e.message || "识别线程异常"));
    worker.onmessage = ({ data }) => {
      if (data.error) return error(Error(data.error));
      if (data.ready) {
        initialized = true;
        resolve();
        return;
      }
      working = false;
      dispatch();
      if (data.epoch === epoch && data.session === session) {
        if (data.measure) {
          stats.detect++;
          add("body", data.bodyMs);
          if (data.handMs) add("hand", data.handMs);
          if (data.faceMs) add("face", data.faceMs);
        }
        if (data.frame.body) {
          try {
            solve(data);
            status(
              video.ended ? "播放结束" : video.paused ? "已暂停 · 可拖动进度条" : "实时识别中"
            );
          } catch (e) {
            fail(e);
          }
        } else status("人体暂时不可见 · 保持上次姿态");
      }
      if (pendingPreview) {
        pendingPreview = false;
        preview();
      }
    };
    worker.postMessage({
      config: { model: $("model").value, hands: $("hands").checked, face: $("face").checked },
    });
  });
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
  $("player").disabled = $("tools").disabled = true;
  status("加载识别器与视频…");
  try {
    await Promise.all([init ? setupWorker() : null, load ? readClip() : null]);
    ready = true;
    preview();
    status("已就绪 · 点击开始播放");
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
  video.volume = 0.6;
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
  $("reset").onclick = reset;
  $("clip").onchange = () => configure(true, true);
  for (const key of ["model", "face", "hands"]) $(key).onchange = () => configure(false, true);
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
