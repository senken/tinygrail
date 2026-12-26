// Each tracker runs in its own classic worker for the local Emscripten loader.
let detailed,
  pose,
  hands,
  face,
  pack,
  stamp = 0,
  lastTime = 0;
async function init({ kind, model, delegate, native, sensitive }) {
  const base = new URL("../mocap/", self.location.href).href;
  const { FilesetResolver, PoseLandmarker, HandLandmarker, FaceLandmarker } = await import(
    base + "vision_bundle.mjs"
  );
  const shared = await import("./mocap-detect.js");
  pack = shared.pack;
  const files = await FilesetResolver.forVisionTasks(base + "wasm");
  if (kind === "hands" && native) {
    const { recognizeHands } = await import("./realtime-crop.mjs");
    const canvas = new OffscreenCanvas(288, 288);
    const trackers = [];
    for (let i = 0; i < 2; i++)
      trackers.push(
        await HandLandmarker.createFromOptions(files, {
          ...(delegate === "GPU" ? { canvas: new OffscreenCanvas(1, 1) } : {}),
          baseOptions: { delegate, modelAssetPath: base + "hand_landmarker.task" },
          runningMode: "VIDEO",
          numHands: 1,
          minHandDetectionConfidence: sensitive ? 0.08 : 0.16,
          minHandPresenceConfidence: sensitive ? 0.2 : 0.32,
          minTrackingConfidence: 0.38,
        })
      );
    detailed = (image, body, boxes, w, h) =>
      recognizeHands(trackers, canvas, image, body, boxes, w, h, stamp, pack, shared.matchHands);
  } else if (kind === "hands") hands = await shared.handCrops(files, HandLandmarker, delegate);
  else if (kind === "face") face = await shared.faceCrops(files, FaceLandmarker, delegate);
  else
    pose = await PoseLandmarker.createFromOptions(files, {
      ...(delegate === "GPU" ? { canvas: new OffscreenCanvas(1, 1) } : {}),
      baseOptions: {
        delegate,
        modelAssetPath:
          base + (model === "lite" ? "pose_landmarker_lite.task" : "pose_landmarker_full.task"),
      },
      runningMode: "VIDEO",
      numPoses: 1,
      minPoseDetectionConfidence: 0.4,
      minTrackingConfidence: 0.45,
    });
  postMessage({ ready: true });
}
self.onmessage = async ({ data }) => {
  const { config, image, body, boxes, sourceRect, ...tag } = data;
  try {
    if (config) {
      await init(config);
      return;
    }
    stamp += Math.max(4, Math.round((data.time - lastTime) * 1000));
    lastTime = data.time;
    const start = performance.now();
    if (pose) {
      const result = pose.detectForVideo(image, stamp);
      const frame = {
        body: result.landmarks.length ? pack(result.landmarks[0], result.worldLandmarks[0]) : null,
        palms: [],
      };
      postMessage({ ...tag, frame, image, bodyMs: performance.now() - start }, [image]);
    } else {
      const rect = sourceRect ?? [0, 0, image.width, image.height],
        patch = {};
      if (detailed) patch.palms = detailed(image, body, boxes, rect[2], rect[3]);
      if (hands) patch.palms = hands.detect(image, rect, body, stamp);
      if (face) patch.face = face.detect(image, rect, body, patch);
      postMessage({ ...tag, patch, ms: performance.now() - start });
    }
  } catch (e) {
    postMessage({ error: String(e.message || e) });
  } finally {
    image?.close();
  }
};
