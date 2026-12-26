// Classic worker so MediaPipe can import its local Emscripten loader.
let pose,
  hands,
  face,
  pack,
  stamp = 0,
  lastTime = 0;
async function init(config) {
  const base = new URL("../mocap/", self.location.href).href;
  const { FilesetResolver, PoseLandmarker, HandLandmarker, FaceLandmarker } = await import(
    base + "vision_bundle.mjs"
  );
  const shared = await import("./mocap-detect.js");
  pack = shared.pack;
  const files = await FilesetResolver.forVisionTasks(base + "wasm");
  pose = await PoseLandmarker.createFromOptions(files, {
    baseOptions: {
      modelAssetPath:
        base +
        (config.model === "lite" ? "pose_landmarker_lite.task" : "pose_landmarker_full.task"),
    },
    runningMode: "VIDEO",
    numPoses: 1,
    minPoseDetectionConfidence: 0.4,
    minTrackingConfidence: 0.45,
  });
  if (config.hands) hands = await shared.handCrops(files, HandLandmarker);
  if (config.face) face = await shared.faceCrops(files, FaceLandmarker);
  postMessage({ ready: true });
}
self.onmessage = async ({ data }) => {
  const { config, image, ...tag } = data;
  try {
    if (config) {
      await init(config);
      return;
    }
    // VIDEO timestamps must keep increasing even after a seek or replay.
    stamp += Math.max(4, Math.round((data.time - lastTime) * 1000));
    lastTime = data.time;
    const start = performance.now();
    const result = pose.detectForVideo(image, stamp);
    const body = result.landmarks.length
      ? pack(result.landmarks[0], result.worldLandmarks[0])
      : null;
    const rect = [0, 0, image.width, image.height];
    const bodyEnd = performance.now();
    const frame = { body, palms: hands?.detect(image, rect, body, stamp) ?? [] };
    const handEnd = performance.now();
    if (face) frame.face = face.detect(image, rect, body, frame);
    postMessage({
      ...tag,
      frame,
      bodyMs: bodyEnd - start,
      handMs: hands ? handEnd - bodyEnd : 0,
      faceMs: face ? performance.now() - handEnd : 0,
    });
  } catch (e) {
    postMessage({ error: String(e.message || e) });
  } finally {
    image?.close();
  }
};
