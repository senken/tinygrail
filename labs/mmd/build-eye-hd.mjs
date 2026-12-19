// Offline texture bake. Use the same decoder and segmentation as the lab.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const root = join(process.env.TG3D_ROOT || "G:/models/tg3d", "astra");
const model = join(root, "RealESRGAN_x4plus_anime_6B.pth");
const sha = (b) => createHash("sha256").update(b).digest("hex");
if (
  sha(await readFile(model)) !== "f872d837d3c90ed2e05227bed711af5671a6fd1c9f7d7e91c911a61f155e99da"
)
  throw Error("Unexpected model SHA-256");
const browser = await chromium.launch({ channel: "msedge" });
try {
  const p = await browser.newPage();
  await p.goto("http://127.0.0.1:4178/eye-source.js");
  const { input, key } = await p.evaluate(async () => {
    const { extractEye } = await import("/eye-source.js");
    const file = await (await fetch("/sheet.jpg")).arrayBuffer();
    const key = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", file)), (v) =>
      v.toString(16).padStart(2, "0")
    ).join("");
    const image = new Image();
    image.src = URL.createObjectURL(new Blob([file]));
    await image.decode();
    const input = [];
    window.layers = [];
    for (const i of [0, 1]) {
      const src = extractEye(image, i);
      if (!src) throw Error("Eye extraction failed");
      const [base, ...details] = src.maps;
      window.layers.push(src.maps);
      const rgba = base.getContext("2d").getImageData(0, 0, 48, 48).data;
      // Keep RGB independent of coverage to avoid white or black halos.
      for (const { j, x, y } of src.pixels) {
        const t = j * 4;
        if (!rgba[t + 3]) {
          input.push(19, 29, 65);
          continue;
        }
        // Smooth row-fill seams around removed lights without softening the limbal ring.
        if (y > -13 && y < 4 && Math.abs(x) < 9) {
          const neighbors = src.pixels.filter(
            (p) => Math.abs(x - p.x) < 3 && Math.abs(y - p.y) < 3
          );
          for (let q = 0; q < 3; q++) {
            let sum = 0,
              weight = 0;
            for (const p of neighbors) {
              const k = Math.exp(-((p.x - x) ** 2 + (p.y - y) ** 2) / 3);
              sum += k * rgba[p.j * 4 + q];
              weight += k;
            }
            input.push(Math.round(sum / weight));
          }
        } else input.push(...rgba.slice(t, t + 3));
      }
      for (const tile of [base, ...details.slice(0, 3)]) {
        const data = tile.getContext("2d").getImageData(0, 0, 48, 48).data;
        for (let j = 3; j < data.length; j += 4) input.push(data[j], data[j], data[j]);
      }
    }
    return { input, key };
  });
  if (key !== sha(await readFile(join(root, "sheet.jpg"))))
    throw Error("Check TG3D_ROOT of running lab");
  const result = spawnSync(
    process.env.TORCH_PYTHON || "python",
    [
      "-c",
      `
import sys,torch
from spandrel import ModelLoader
weights=torch.load(sys.argv[1],map_location="cpu",weights_only=True)
net=ModelLoader().load_from_state_dict(weights).eval()
device="cuda" if torch.cuda.is_available() else "cpu"
net.to(device)
x=torch.frombuffer(bytearray(sys.stdin.buffer.read()),dtype=torch.uint8).view(10,48,48,3).permute(0,3,1,2).float().to(device)/255
with torch.inference_mode():
    y=net(x)
    assert tuple(y.shape)==(10,3,192,192)
    sys.stdout.buffer.write(y.clamp(0,1).mul(255).round().byte().permute(0,2,3,1).cpu().numpy().tobytes())
`,
      model,
    ],
    { input: Buffer.from(input), maxBuffer: 4 * 1024 * 1024 }
  );
  if (result.status !== 0) throw result.error || Error(result.stderr.toString());
  const png = await p.evaluate((encoded) => {
    const d = Uint8Array.from(atob(encoded), (v) => v.charCodeAt(0));
    const canvas = document.createElement("canvas");
    canvas.width = 768;
    canvas.height = 384;
    const g = canvas.getContext("2d"),
      n = 192 ** 2;
    for (let i = 0; i < 2; i++)
      for (let j = 0; j < 4; j++) {
        const tile = g.createImageData(192, 192);
        const src = window.layers[i][j].getContext("2d").getImageData(0, 0, 48, 48).data;
        const rgb = [0, 0, 0];
        let weight = 0;
        for (let t = 0; t < src.length; t += 4) {
          const a = (src[t + 3] / 255) ** 3 * (j === 1 ? 1 : (src[t + 1] / 255) ** 5);
          for (let q = 0; q < 3; q++) rgb[q] += a * src[t + q];
          weight += a;
        }
        for (let k = 0; k < n; k++) {
          const color = (i * 5 * n + k) * 3,
            alpha = color + (j + 1) * 3 * n;
          for (let q = 0; q < 3; q++)
            tile.data[k * 4 + q] = j ? rgb[q] / Math.max(weight, 0.0001) : d[color + q];
          const coverage = (d[alpha] + d[alpha + 1] + d[alpha + 2]) / 765;
          tile.data[k * 4 + 3] = 255 * Math.max(0, (coverage - 0.035) / 0.965);
        }
        g.putImageData(tile, j * 192, i * 192);
      }
    return canvas.toDataURL().split(",")[1];
  }, result.stdout.toString("base64"));
  const file = join(root, "eyes-" + key + ".png");
  await writeFile(file, Buffer.from(png, "base64"));
  console.log(file);
} finally {
  await browser.close();
}
