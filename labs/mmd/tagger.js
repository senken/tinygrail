// Run WD SwinV2 in a worker so the camera remains responsive during inference.
const dir = "./node_modules/vision/";
async function load() {
  const ort = await import(dir + "ort.wasm.min.mjs");
  ort.env.wasm.numThreads = self.crossOriginIsolated
    ? Math.min(4, navigator.hardwareConcurrency || 2)
    : 1;
  const [session, csv] = await Promise.all([
    ort.InferenceSession.create(dir + "model.onnx", { executionProviders: ["wasm"] }),
    fetch(dir + "selected_tags.csv").then((r) => r.text()),
  ]);
  const labels = csv
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.split(",")[1]);
  if (labels.length !== session.outputMetadata[0].shape[1]) throw Error("标签数量不匹配");
  return { ort, session, labels };
}
let ready;
async function infer(image) {
  const { ort, session, labels } = await (ready ??= load());

  const n = 448,
    scale = n / Math.max(image.width, image.height);
  const w = image.width * scale,
    h = image.height * scale;
  const ctx = new OffscreenCanvas(n, n).getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, n, n);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, (n - w) / 2, (n - h) / 2, w, h);
  image.close();
  const pixels = ctx.getImageData(0, 0, n, n).data;
  // WD takes NHWC in BGR order, with unnormalized channels in [0,255].
  const data = new Float32Array(n * n * 3);
  for (let i = 0, j = 0; i < pixels.length; i += 4) {
    data[j++] = pixels[i + 2];
    data[j++] = pixels[i + 1];
    data[j++] = pixels[i];
  }
  const { output } = await session.run({ input: new ort.Tensor("float32", data, [1, n, n, 3]) });
  // A coarse center-weighted swatch histogram from the upper image.
  // Exclude the white padding and leave the source pixels inside the worker.
  const palette = {};
  for (let y = Math.ceil((n - h) / 2); y < (n - h) / 2 + h * 0.62; y += 3) {
    for (let x = Math.ceil((n - w) / 2 + w * 0.12); x < (n - w) / 2 + w * 0.88; x += 3) {
      const i = (y * n + x) * 4;
      const key = ((pixels[i] >> 4) << 8) | ((pixels[i + 1] >> 4) << 4) | (pixels[i + 2] >> 4);
      palette[key] = (palette[key] || 0) + 1;
    }
  }
  const scores = {};
  output.data.forEach((score, i) => {
    if (score > 0.015) scores[labels[i]] = score;
  });
  return { scores, palette };
}
self.onmessage = async ({ data: image }) => {
  try {
    self.postMessage(await infer(image));
  } catch (e) {
    self.postMessage({ error: e.message });
  }
};
