// Local, headless batch runner for the registered whale turnaround.
// One fresh page per case keeps the mask atlas and GPU caches independent.
const fs = require("node:fs/promises");
const path = require("node:path");
const assert = require("node:assert/strict");
const { chromium } = require("playwright");

async function save(p, id, file) {
  const event = p.waitForEvent("download");
  await p.click("#" + id);
  const download = await event;
  await download.saveAs(file);
}

async function run(p, job, directory, base) {
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  const resolve = (s) => path.resolve(base, s);
  if (job.control !== undefined)
    assert.ok(
      typeof job.control === "boolean" && (!job.control || job.vision),
      "固定规则对照需启用视觉评审"
    );
  if (job.vision !== undefined) assert.equal(typeof job.vision, "boolean");
  if (job.holdout !== undefined) assert.equal(typeof job.holdout, "boolean");
  if (job.six || job.sheet) {
    assert.ok(job.six && job.sheet, "需同时提供 six 与 sheet");
    for (const [name, file] of [
      ["whale-hair-six.png", job.six],
      ["sheet.jpg", job.sheet],
    ]) {
      const input = resolve(file);
      const bitmap = await fs.readFile(input);
      const size = await p.evaluate(
        async (data) => {
          const image = new Image();
          image.src = data;
          await image.decode();
          return [image.naturalWidth, image.naturalHeight];
        },
        "data:image/" +
          (name.endsWith("png") ? "png" : "jpeg") +
          ";base64," +
          bitmap.toString("base64")
      );
      assert.deepEqual(size, [1536, name.endsWith("png") ? 1024 : 1152], name + " 尺寸与模板不符");
      await p.route("**/" + name, (r) => r.fulfill({ path: input }));
    }
  }
  await p.goto(
    "http://127.0.0.1:4178/contour.html?shot=hair&yaw=180&holdStrands=" +
      (job.holdout ? 1 : 0) +
      (job.control ? "&control=1" : "")
  );
  await p.waitForFunction(() =>
    document.querySelector("#bodyInfo").textContent.match(/Gene|VRoid|VRM|已适配|预制|失败/)
  );
  assert.deepEqual(errors, []);
  assert.ok(await p.isVisible("#strandAuto"), "缺少径向发片模板");
  await p.click(job.vision ? "#strandVision" : "#strandAuto");
  await p.waitForFunction(
    () => document.querySelector("#strandAuto").textContent === "自动迭代精修",
    null,
    { timeout: 300000 }
  );
  assert.deepEqual(errors, []);
  assert.ok(await p.isEnabled("#reviewSave"), await p.innerText("#strandStatus"));
  const file = path.join(directory, "review.json");
  await save(p, "reviewSave", file);
  const report = JSON.parse(await fs.readFile(file, "utf8"));
  assert.equal(report.holdout, !!job.holdout);
  assert.equal(report.parameters.length, 46);
  assert.ok(report.passes.length > 0);
  let previous = report.initial;
  for (const { result } of report.passes) {
    assert.ok(
      Number.isFinite(result.objective) && result.objective <= previous.objective + 1e-6,
      "精修目标退化"
    );
    assert.ok(
      result.intrusion !== null && result.intrusion <= report.initial.intrusion + 0.001,
      "衣装检查未通过"
    );
    assert.ok(
      result.visible <= report.initial.visible && result.reversed <= report.initial.reversed,
      "相交或层序退化"
    );
    previous = result;
  }
  if (job.vision) {
    const v = report.vision;
    assert.ok(v && !v.error, v?.error || "没有视觉复核结果");
    assert.deepEqual(
      [...new Set(v.views.map((r) => r.i))].sort(),
      job.holdout ? [0, 2, 4, 5, 6] : [0, 1, 2, 3, 4, 5, 6]
    );
    assert.ok(v.result.objective <= previous.objective + 1e-6);
    assert.ok(
      v.result.visible <= previous.visible && v.result.intrusion <= previous.intrusion + 0.001
    );
    if (job.control) assert.equal(v.control.trials, v.trials);
    if (v.changes.length) assert.equal(v.votes.length, 2);
    await save(p, "visionSave", path.join(directory, "compare.html"));
    console.log(await p.innerText("#visionStats"));
  }
  const checkpoints = [
    ["before", 0],
    ["after", -1],
  ];
  if (job.vision) checkpoints.splice(1, 0, ["geometry", -2]);
  for (const [step, button] of checkpoints) {
    await p.locator("#reviewRounds button").nth(button).click();
    for (const [shot, angles] of [
      ["head", [0, 45, -45, 90, -90]],
      ["hair", [180]],
    ]) {
      await p.click('[data-shot="' + shot + '"]');
      for (const angle of angles) {
        await p.click('[data-yaw="' + angle + '"]');
        await p
          .locator("#hairCanvas")
          .screenshot({ path: path.join(directory, step + angle + ".png") });
      }
    }
  }
  const glb = path.join(directory, "hair.glb");
  await save(p, "reviewMesh", glb);
  const bytes = await fs.readFile(glb);
  assert.equal(bytes.toString("ascii", 0, 4), "glTF");
  assert.equal(bytes.readUInt32LE(8), bytes.length);
  const scene = JSON.parse(bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)));
  assert.equal(scene.meshes.length, 47);
  assert.ok(scene.images?.length > 0);
  assert.deepEqual(errors, []);
  return {
    name: job.name,
    holdout: report.holdout,
    trials: report.trials,
    issues: report.issues,
    before: report.initial,
    ...(job.vision
      ? {
          geometry: previous,
          visionTrials: report.vision.trials,
          controlIoU: report.vision.control?.train,
        }
      : {}),
    after: report.vision?.result ?? previous,
  };
}

async function main() {
  const [out, manifest] = process.argv.slice(2);
  assert.ok(out, "用法 node iterate-hair.cjs <新输出目录> [任务列表.json]");
  const jobs = manifest
    ? JSON.parse((await fs.readFile(manifest, "utf8")).replace(/^\uFEFF/, ""))
    : [{ name: "whale" }, { name: "holdout", holdout: true }];
  assert.ok(Array.isArray(jobs) && jobs.length);
  const directory = path.resolve(out);
  await fs.mkdir(directory);
  const browser = await chromium.launch({ channel: process.env.HAIR_BROWSER || "msedge" });
  const summary = [];
  try {
    for (const job of jobs) {
      const p = await browser.newPage({ viewport: { width: 1130, height: 960 } });
      try {
        assert.ok(
          typeof job.name === "string" && /^[\p{L}\d_-]+$/u.test(job.name),
          "任务名称应由文字、数字、短横线或下划线组成"
        );
        const folder = path.join(directory, job.name);
        await fs.mkdir(folder);
        const result = await run(
          p,
          job,
          folder,
          manifest ? path.dirname(path.resolve(manifest)) : process.cwd()
        );
        console.log(job.name, await p.innerText("#reviewInfo"));
        summary.push(result);
      } catch (error) {
        console.error(job?.name, error);
        summary.push({ name: job?.name, error: error.message });
        process.exitCode = 1;
      } finally {
        await p.close();
      }
      await fs.writeFile(path.join(directory, "summary.json"), JSON.stringify(summary, null, 2));
    }
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
