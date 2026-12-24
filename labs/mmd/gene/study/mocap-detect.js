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
const pack = (points, world) =>
  points.map((p, i) => [...point(p), round(p.visibility ?? 1), ...point(world[i])]);

export async function detectVideo(
  video,
  { crop = "full", fps = 25, hands = true, signal, progress = () => {} } = {}
) {
  const { FilesetResolver, PoseLandmarker, HandLandmarker } = await import(
    base + "vision_bundle.mjs"
  );
  const files = await FilesetResolver.forVisionTasks(base + "wasm");
  const options = (name) => ({
    baseOptions: { modelAssetPath: base + name + ".task" },
    runningMode: "VIDEO",
  });
  const rect = region(video, crop),
    duration = Math.min(30, video.duration);
  const canvas = document.createElement("canvas"),
    ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  const scale = Math.min(1, 960 / Math.max(rect[2], rect[3]));
  canvas.width = Math.round(rect[2] * scale);
  canvas.height = Math.round(rect[3] * scale);
  const frames = [],
    count = Math.ceil(duration * fps - 1e-6);
  let pose, hand;
  try {
    pose = await PoseLandmarker.createFromOptions(files, {
      ...options("pose_landmarker_full"),
      numPoses: 1,
      minPoseDetectionConfidence: 0.4,
      minTrackingConfidence: 0.45,
    });
    if (hands)
      hand = await HandLandmarker.createFromOptions(files, {
        ...options("hand_landmarker"),
        numHands: 2,
        minHandDetectionConfidence: 0.35,
        minHandPresenceConfidence: 0.4,
      });
    for (let i = 0; i < count; i++) {
      signal?.throwIfAborted();
      const t = i / fps;
      const ready = waitVideo(video, "seeked", signal);
      video.currentTime = Math.min(t + 0.001, duration - 0.0001);
      await ready;
      ctx.drawImage(video, ...rect, 0, 0, canvas.width, canvas.height);
      const result = pose.detectForVideo(canvas, t * 1000);
      const body = result.landmarks.length
        ? pack(result.landmarks[0], result.worldLandmarks[0])
        : null;
      const fingers = hand?.detectForVideo(canvas, t * 1000);
      const palms = fingers?.landmarks.map((pts, j) => pack(pts, fingers.worldLandmarks[j])) ?? [];
      frames.push({ body, palms });
      progress(i + 1, count, canvas, frames[i]);
    }
    if (!frames.some((f) => f.body))
      throw Error("未识别到人体，请检查裁切范围或换用清晰的全身视频");
    return { version: 1, duration, fps, crop, width: rect[2], height: rect[3], frames };
  } finally {
    hand?.close();
    pose?.close();
  }
}
