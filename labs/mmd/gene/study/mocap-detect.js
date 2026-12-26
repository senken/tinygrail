import { readTiming, samplingRate, rate } from "./frame-rate.mjs";
import { Matrix4, Quaternion } from "../../node_modules/three/build/three.module.min.js";
// Keep decoding and recognition local. Each detector sees the crop only.
const base = new URL("../mocap/", import.meta.url).href;
export function waitVideo(video, event, signal) {
  return new Promise((resolve, reject) => {
    const done = (e) => {
      video.removeEventListener(event, done);
      video.removeEventListener("error", done);
      signal?.removeEventListener("abort", done);
      if (signal?.aborted) reject(signal.reason);
      else if (e.type === "error") reject(Error("浏览器无法解码，请使用 H.264 MP4 或 WebM"));
      else resolve();
    };
    video.addEventListener(event, done);
    video.addEventListener("error", done);
    signal?.addEventListener("abort", done);
  });
}
// WebM and fragmented sources may not have an MP4 sample table. Probe muted
// playback at half speed so a 60 Hz compositor can expose consecutive frames.
async function estimateFps(video) {
  if (!video.requestVideoFrameCallback) return 0;
  const intervals = [];
  let last, callback, timer;
  try {
    video.playbackRate = 0.5;
    await new Promise((resolve) => {
      timer = setTimeout(resolve, 1400);
      const sample = (_, m) => {
        if (last && m.mediaTime > last.mediaTime)
          intervals.push(
            (m.mediaTime - last.mediaTime) / (m.presentedFrames - last.presentedFrames)
          );
        last = m;
        if (intervals.length >= 12) resolve();
        else callback = video.requestVideoFrameCallback(sample);
      };
      callback = video.requestVideoFrameCallback(sample);
      video.play().catch(resolve);
    });
  } finally {
    clearTimeout(timer);
    video.cancelVideoFrameCallback(callback);
    video.pause();
    video.playbackRate = 1;
    if (video.currentTime) {
      const reset = waitVideo(video, "seeked");
      video.currentTime = 0;
      await reset;
    }
  }
  if (intervals.length < 3) return 0;
  const fps = rate(1 / intervals.sort((a, b) => a - b)[Math.floor(intervals.length / 2)]);
  return (
    [24000 / 1001, 30000 / 1001, 60000 / 1001, 24, 25, 30, 48, 50, 60].find(
      (v) => Math.abs(fps - v) < 0.01
    ) || Math.round(fps * 1000) / 1000
  );
}
export async function loadVideo(blob) {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  const ready = waitVideo(video, "loadeddata");
  video.src = URL.createObjectURL(blob);
  try {
    await ready;
    if (!Number.isFinite(video.duration) || video.duration <= 0) throw Error("视频时长无效");
    const timing = await readTiming(blob);
    video.sourceFps = timing?.fps || (await estimateFps(video));
    video.trackDuration = timing?.duration;
    return video;
  } catch (e) {
    URL.revokeObjectURL(video.src);
    throw e;
  }
}
export function region(video, crop) {
  const w = video.videoWidth,
    h = video.videoHeight;
  const x = crop === "full" ? 0 : Math.round(w * (crop === "right" ? 0.5 : 0.582));
  return [x, 0, w - x, h];
}
const round = (x) => Math.round(x * 10000) / 10000;
const point = ({ x, y, z }) => [round(x), round(y), round(z)];
export const pack = (points, world) =>
  points.map((p, i) => [...point(p), round(p.visibility ?? 1), ...point(world[i])]);

// Match both hands at once. Do not let crossed wrists consume the same
// detection twice. All distances are fractions of the cropped frame height.
export function matchHands(body, palms, width, height) {
  const result = [null, null];
  if (!body) return result;
  const distance = (a, b) => Math.hypot(((a[0] - b[0]) * width) / height, a[1] - b[1]);
  const candidates = [];
  for (const p of palms) {
    const size = Math.max(...[5, 9, 17].map((k) => distance(p[k], p[0])));
    if (size < 0.009 || size > 0.15) continue;
    for (const j of [0, 1]) {
      const k = 16 - j,
        d = distance(p[0], body[k]);
      if (d > Math.min(0.075, 0.022 + size * 0.98)) continue;
      const cost = d + 0.28 * distance(p[5], body[k + 4]) + 0.22 * distance(p[17], body[k + 2]);
      candidates.push({ p, j, cost });
    }
  }
  for (const { p, j } of candidates.sort((a, b) => a.cost - b.cost)) {
    const other = result[1 - j];
    if (result[j] || (other && distance(p[0], other[0]) + distance(p[9], other[9]) < 0.035))
      continue;
    result[j] = p;
  }
  return result;
}

const gpuCanvas = () => new OffscreenCanvas(1, 1);
export async function handCrops(files, HandLandmarker, delegate = "CPU", createCanvas = gpuCanvas) {
  // Each moving crop has its own tracker. Reusing one video tracker for
  // alternating hands would propagate the previous hand into the other ROI.
  const trackers = [];
  const close = () => trackers.forEach((t) => t.close());
  try {
    for (let i = 0; i < 2; i++)
      trackers.push(
        await HandLandmarker.createFromOptions(files, {
          ...(delegate === "GPU" ? { canvas: createCanvas() } : {}),
          baseOptions: { delegate, modelAssetPath: base + "hand_landmarker.task" },
          runningMode: "VIDEO",
          numHands: 1,
          minHandDetectionConfidence: 0.16,
          minHandPresenceConfidence: 0.32,
          minTrackingConfidence: 0.38,
        })
      );
  } catch (e) {
    close();
    throw e;
  }
  const tile =
    typeof document === "undefined" ? new OffscreenCanvas(1, 1) : document.createElement("canvas");
  tile.width = tile.height = 288;
  const ctx = tile.getContext("2d", { alpha: false, willReadFrequently: true });
  function detect(video, [x, y, w, h], body, time, fallback = []) {
    if (!body) return [];
    const palms = [...fallback];
    const torso = Math.hypot(
      ((body[11][0] + body[12][0] - body[23][0] - body[24][0]) * w) / 2,
      ((body[11][1] + body[12][1] - body[23][1] - body[24][1]) * h) / 2
    );
    const span = Math.min(w, h * 0.52, Math.max(h * 0.15, torso * 0.82));
    for (const [j, tracker] of trackers.entries()) {
      const k = 16 - j;
      if (body[k][3] < 0.22) continue;
      const center = (n) => body[k][n] * 0.24 + (body[k + 2][n] + body[k + 4][n]) * 0.38;
      const u = Math.max(0, Math.min(w - span, center(0) * w - span / 2));
      const v = Math.max(0, Math.min(h - span, center(1) * h - span / 2));
      ctx.drawImage(video, x + u, y + v, span, span, 0, 0, tile.width, tile.height);
      let r = tracker.detectForVideo(tile, time);
      // Gloves and strong lighting often hide a palm from the colour
      // detector. Retry only missing regions with luminance as input.
      if (!r.landmarks.length && !matchHands(body, palms, w, h)[j]) {
        const pixels = ctx.getImageData(0, 0, tile.width, tile.height);
        const a = pixels.data;
        for (let i = 0; i < a.length; i += 4) {
          const l = 0.24 * a[i] + 0.67 * a[i + 1] + 0.09 * a[i + 2];
          a[i] = a[i + 1] = a[i + 2] = l;
        }
        ctx.putImageData(pixels, 0, 0);
        r = tracker.detectForVideo(tile, time + 1);
      }
      if (!r.landmarks.length) continue;
      const pts = r.landmarks[0].map((p) => ({
        x: (u + p.x * span) / w,
        y: (v + p.y * span) / h,
        z: (p.z * span) / w,
      }));
      palms.push(pack(pts, r.worldLandmarks[0]));
    }
    return matchHands(body, palms, w, h).filter(Boolean);
  }
  return { detect, close };
}

// Square, unrotated head crops keep the rotation in the camera frame.
// IMAGE mode avoids feeding the last crop's tracking box into the next
// moving crop. Retain only rotation and lid measurements.
export async function faceCrops(files, FaceLandmarker, delegate = "CPU", createCanvas = gpuCanvas) {
  const tracker = await FaceLandmarker.createFromOptions(files, {
    ...(delegate === "GPU" ? { canvas: createCanvas() } : {}),
    baseOptions: { delegate, modelAssetPath: base + "face_landmarker.task" },
    runningMode: "IMAGE",
    numFaces: 1,
    outputFacialTransformationMatrixes: true,
    outputFaceBlendshapes: true,
    minFaceDetectionConfidence: 0.35,
    minFacePresenceConfidence: 0.45,
  });
  const tile =
    typeof document === "undefined" ? new OffscreenCanvas(1, 1) : document.createElement("canvas");
  tile.width = tile.height = 256;
  const ctx = tile.getContext("2d", { alpha: false, willReadFrequently: true });
  function detect(video, [x, y, w, h], p, frame = {}) {
    if (!p || p[0][3] < 0.28) return null;
    const torso = Math.hypot(
      ((p[11][0] + p[12][0] - p[23][0] - p[24][0]) * w) / 2,
      ((p[11][1] + p[12][1] - p[23][1] - p[24][1]) * h) / 2
    );
    const size = Math.min(w, h, Math.max(h * 0.14, torso * 0.86));
    const center = (k) => p[0][k] * 0.5 + (p[7][k] + p[8][k]) * 0.25;
    const u = Math.max(0, Math.min(w - size, center(0) * w - size / 2));
    const v = Math.max(0, Math.min(h - size, center(1) * h - size * 0.55));
    ctx.drawImage(video, x + u, y + v, size, size, 0, 0, 256, 256);
    const r = tracker.detect(tile);
    const m = r.facialTransformationMatrixes[0]?.data,
      nose = r.faceLandmarks[0]?.[1];
    if (
      !m ||
      !nose ||
      Math.hypot(u + size * nose.x - w * p[0][0], v + size * nose.y - h * p[0][1]) > size * 0.27
    )
      return null;
    const q = new Quaternion().setFromRotationMatrix(new Matrix4().fromArray(m)).normalize();
    if (!q.toArray().every(Number.isFinite)) return null;
    const scores = r.faceBlendshapes[0]?.categories;
    const blink = (side) => scores?.find((s) => s.categoryName === "eyeBlink" + side)?.score;
    const pts = r.faceLandmarks[0];
    const dist = (a, b) => Math.hypot(pts[a].x - pts[b].x, pts[a].y - pts[b].y);
    // Anatomical left first. Lid aperture is independent of crop scale.
    const eyes = [
      blink("Left"),
      blink("Right"),
      dist(386, 374) / dist(362, 263),
      dist(159, 145) / dist(33, 133),
    ];
    if (eyes.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)) frame.eyes = eyes.map(round);
    return q.toArray().map(round);
  }
  return { detect, close: () => tracker.close() };
}

export async function detectVideo(video, settings = {}) {
  const { device = "cpu", onDevice = () => {}, signal } = settings;
  if (device !== "cpu") {
    const contexts = [];
    try {
      const names = new Set();
      const createCanvas = () => {
        const canvas = gpuCanvas();
        const gl = canvas.getContext("webgl2", {
          powerPreference: device,
          failIfMajorPerformanceCaveat: true,
        });
        if (!gl) throw Error("WebGL 2 不可用");
        contexts.push(gl);
        const ext = gl.getExtension("WEBGL_debug_renderer_info");
        const name = gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
        if (/swiftshader|llvmpipe|software rasterizer/i.test(name)) throw Error("仅有软件渲染器");
        names.add(name || "浏览器未提供设备名");
        return canvas;
      };
      let retry = true;
      try {
        return await recognize(
          video,
          settings,
          "GPU",
          createCanvas,
          (inference) => {
            retry = inference;
            if (!inference && contexts.some((gl) => gl.isContextLost())) {
              retry = true;
              throw Error("GPU 上下文已丢失");
            }
          },
          () => onDevice("GPU · " + [...names].join(" / "))
        );
      } catch (e) {
        if (!retry || signal?.aborted) throw e;
        onDevice("GPU 失败，改用 CPU 重新识别 · " + e.message);
      }
    } finally {
      for (const gl of contexts) gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  } else onDevice("CPU");
  return recognize(video, settings);
}

async function recognize(
  video,
  {
    crop = "full",
    fps = 0,
    limit = 0,
    hands = true,
    faces = true,
    signal,
    progress = () => {},
  } = {},
  delegate = "CPU",
  createCanvas,
  stage = () => {},
  readyDevice = () => {}
) {
  fps = samplingRate(video.sourceFps, fps);
  const { FilesetResolver, PoseLandmarker, HandLandmarker, FaceLandmarker } = await import(
    base + "vision_bundle.mjs"
  );
  const files = await FilesetResolver.forVisionTasks(base + "wasm");
  const options = (name) => ({
    ...(delegate === "GPU" ? { canvas: createCanvas() } : {}),
    baseOptions: { delegate, modelAssetPath: base + name + ".task" },
    runningMode: "VIDEO",
  });
  const rect = region(video, crop),
    duration = Math.min(limit || 900, 900, video.duration, video.trackDuration || Infinity);
  const canvas = document.createElement("canvas"),
    ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  const scale = Math.min(1, 960 / Math.max(rect[2], rect[3]));
  canvas.width = Math.round(rect[2] * scale);
  canvas.height = Math.round(rect[3] * scale);
  const frames = [],
    count = Math.ceil(duration * fps - 1e-6);
  let pose, hand, crops, face;
  try {
    pose = await PoseLandmarker.createFromOptions(files, {
      ...options("pose_landmarker_full"),
      numPoses: 1,
      minPoseDetectionConfidence: 0.4,
      minTrackingConfidence: 0.45,
    });
    if (faces) face = await faceCrops(files, FaceLandmarker, delegate, createCanvas);
    if (hands) {
      crops = await handCrops(files, HandLandmarker, delegate, createCanvas);
      hand = await HandLandmarker.createFromOptions(files, {
        ...options("hand_landmarker"),
        numHands: 2,
        minHandDetectionConfidence: 0.35,
        minHandPresenceConfidence: 0.4,
      });
    }
    stage(false);
    readyDevice();
    for (let i = 0; i < count; i++) {
      signal?.throwIfAborted();
      const t = i / fps;
      const ready = waitVideo(video, "seeked", signal);
      video.currentTime = Math.min(t + 0.001, duration - 0.0001);
      await ready;
      ctx.drawImage(video, ...rect, 0, 0, canvas.width, canvas.height);
      stage(true);
      const result = pose.detectForVideo(canvas, t * 1000);
      const body = result.landmarks.length
        ? pack(result.landmarks[0], result.worldLandmarks[0])
        : null;
      const fingers = hand?.detectForVideo(canvas, t * 1000);
      const palms = fingers?.landmarks.map((pts, j) => pack(pts, fingers.worldLandmarks[j])) ?? [];
      const frame = { body, palms: crops ? crops.detect(video, rect, body, t * 1000, palms) : [] };
      frame.face = face?.detect(video, rect, body, frame);
      stage(false);
      frames.push(frame);
      progress(i + 1, count, canvas, frames[i]);
    }
    if (!frames.some((f) => f.body))
      throw Error("未识别到人体，请检查裁切范围或换用清晰的全身视频");
    return { version: 1, duration, fps, crop, width: rect[2], height: rect[3], frames };
  } finally {
    face?.close();
    crops?.close();
    hand?.close();
    pose?.close();
  }
}
