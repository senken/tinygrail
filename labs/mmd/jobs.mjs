import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, writeFile, mkdir, readdir, stat } from "node:fs/promises";
import { join } from "node:path";

const root = process.env.TG3D_ROOT || "G:/models/tg3d";
const python =
  process.env.TG3D_PYTHON || "C:/git/ComfyUI_windows_portable/python_embeded/python.exe";
const jobs = join(root, "jobs");
const valid = /^(demo|[a-f0-9-]{36})$/;
let running;
const failures = new Map();
function available() {
  return {
    hy: existsSync(python) && existsSync(join(root, "model.fp16.safetensors")),
    sf: existsSync(python) && existsSync(join(root, "sf3d/model.safetensors")),
  };
}
function start(id, engine, target) {
  const folder = join(jobs, id);
  running = { id, engine, stage: "准备图片" };
  const task = spawn(python, ["-B", "-u", "reconstruct.py", engine, folder, String(target)], {
    windowsHide: true,
    timeout: 1200000,
    env: { ...process.env, PYTHONUTF8: "1" },
  });
  let log = "";
  task.stdout.setEncoding("utf8");
  task.stdout.on("data", (s) => {
    log += s;
    for (const line of s.split(/\r?\n/))
      if (line.startsWith("STAGE ") && running?.id === id) running.stage = line.slice(6);
  });
  task.stderr.on("data", (s) => {
    log = (log + s).slice(-32000);
  });
  task.on("error", (e) => {
    log += e.message;
  });
  task.on("close", (code) => {
    if (code !== 0) {
      const why = log.includes("out of memory")
        ? "显存不足，请释放显存后重试"
        : log.includes("No foreground")
          ? "未找到前景，请换一张图"
          : "推理未完成，请查看本地任务目录的 run.log";
      failures.set(id, why);
    }
    writeFile(join(folder, "run.log"), log).catch(() => {});
    running = null;
  });
}
export async function api(path, req, res) {
  function send(data, code = 200) {
    res
      .writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" })
      .end(JSON.stringify(data));
  }
  try {
    if (path === "jobs/status") {
      const files = (await readdir(jobs).catch(() => [])).filter((id) => valid.test(id));
      const history = [];
      for (const id of files) {
        try {
          const file = join(jobs, id, "stats.json");
          history.push({
            ...JSON.parse(await readFile(file, "utf8")),
            id,
            time: (await stat(file)).mtimeMs,
          });
        } catch {}
      }
      return send({
        available: available(),
        running,
        history: history.sort((a, b) => b.time - a.time).slice(0, 30),
      });
    }
    const [, id, file] = path.split("/");
    if (valid.test(id) && ["input.png", "cut.png", "original.glb", "reduced.glb"].includes(file)) {
      const data = await readFile(join(jobs, id, file));
      return res
        .writeHead(200, {
          "Content-Type": file.endsWith(".png") ? "image/png" : "model/gltf-binary",
          "X-Content-Type-Options": "nosniff",
        })
        .end(data);
    }
    if (valid.test(id) && file === "result") {
      if (running?.id === id) return send(running);
      if (failures.has(id)) return send({ error: failures.get(id) }, 500);
      return send({ id, ...JSON.parse(await readFile(join(jobs, id, "stats.json"), "utf8")) });
    }
    if (
      req.method !== "POST" ||
      req.headers.origin !== "http://127.0.0.1:4178" ||
      req.headers["content-type"] !== "image/png"
    )
      return send({}, 403);
    const match = /^jobs\/(hy|sf)\/(5000|10000|25000|50000)$/.exec(path);
    if (running) return send({ error: "已有任务正在运行" }, 409);
    if (!match || !available()[match[1]])
      return send({ error: "缺少对应的模型权重或 Python 环境" }, 400);
    const parts = [];
    let n = 0;
    for await (const chunk of req) {
      n += chunk.length;
      if (n > 12e6) return send({ error: "图片过大" }, 413);
      parts.push(chunk);
    }
    const data = Buffer.concat(parts);
    if (
      n < 32 ||
      data.readUInt32BE(0) !== 0x89504e47 ||
      Math.max(data.readUInt32BE(16), data.readUInt32BE(20)) > 2048
    )
      return send({ error: "图片格式异常" }, 400);
    await mkdir(jobs, { recursive: true });
    const job = randomUUID();
    await mkdir(join(jobs, job));
    await writeFile(join(jobs, job, "input.png"), data);
    if (running) return send({ error: "GPU 正在生成其他模型，请稍后再试" }, 409);
    start(job, match[1], match[2]);
    send({ id: job });
  } catch {
    send({ error: "未找到结果或无法读写本地模型目录" }, 404);
  }
}
