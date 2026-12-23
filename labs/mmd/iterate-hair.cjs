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

// The exporter must contain the chosen control rows, not just the
// original editor cage. Closed leaves share exactly two faces per edge.
function checkRebuild(scene, bytes, report) {
  const binary = 28 + bytes.readUInt32LE(12);
  let total = 0;
  for (const trace of report.vision.traces) {
    if (!trace.rebuilt) continue;
    const node = scene.nodes.find((v) => v.name === trace.name);
    const primitive = scene.meshes[node.mesh].primitives[0];
    const a = scene.accessors[primitive.indices];
    const view = scene.bufferViews[a.bufferView];
    const first = binary + (view.byteOffset || 0) + (a.byteOffset || 0);
    const at = (k) =>
      a.componentType === 5123
        ? bytes.readUInt16LE(first + k * 2)
        : bytes.readUInt32LE(first + k * 4);
    const n = scene.accessors[primitive.attributes.POSITION].count;
    const added = trace.new.length - trace.old.length;
    assert.equal(added, trace.rear ? 28 : 22, "末端新增控制行数不符");
    const detail = report.parameters[trace.i].detail;
    assert.ok(detail.rebuild, "重建缺少参数");
    assert.equal(scene.accessors[primitive.attributes.TEXCOORD_0].count, n);
    if (report.settings.thickness) {
      const edges = new Map();
      for (let k = 0; k < a.count; k++) {
        const u = at(k),
          v = at(k % 3 === 2 ? k - 2 : k + 1);
        assert.ok(u < n && v < n && u !== v, "局部索引异常");
        const key = Math.min(u, v) * n + Math.max(u, v);
        edges.set(key, (edges.get(key) || 0) + 1);
      }
      assert.ok(
        [...edges.values()].every((x) => x === 2),
        "卷梢网格存在开口或非流形边"
      );
      assert.equal(n - edges.size + a.count / 3, 2, "卷梢拓扑异常");
    }
    total += added;
  }
  console.log("局部叶片新增控制行", total);
}

async function run(p, job, directory, base) {
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  const resolve = (s) => path.resolve(base, s);
  if (job.curls !== undefined) {
    assert.equal(typeof job.curls, "boolean");
    if (job.curls) {
      assert.ok(!job.control, "卷梢重建与常规视觉对照需分开运行");
      job.vision = true;
    }
  }
  if (job.critic !== undefined) assert.ok(["local", "strata"].includes(job.critic));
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
    "http://127.0.0.1:4178/gene/study/hair.html?shot=hair&yaw=180&holdStrands=" +
      (job.holdout ? 1 : 0) +
      (job.control ? "&control=1" : "") +
      "&critic=" +
      (job.critic || (job.curls ? "strata" : "local"))
  );
  await p.waitForFunction(() =>
    document.querySelector("#bodyInfo").textContent.match(/Gene|VRoid|VRM|已适配|预制|失败/)
  );
  assert.deepEqual(errors, []);
  assert.ok(await p.isVisible("#strandAuto"), "缺少径向发片模板");
  await p.click(job.curls ? "#strandCurls" : job.vision ? "#strandVision" : "#strandAuto");
  await p.waitForFunction(
    () => document.querySelector("#strandAuto").textContent === "自动迭代精修",
    null,
    { timeout: 540000 }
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
    if (job.curls) {
      assert.ok(v.topology && v.traces.length && v.rounds.length === 3, "缺失卷梢匹配或迭代");
      assert.ok(v.views.every((row) => row.i === 0 || row.i === 6));
      for (const t of v.traces.filter((t) => t.rebuilt)) {
        const q = v.final.errors.find((x) => x.i === t.i).quality;
        assert.ok(
          q.fold === 0 && q.normal <= 22 && q.rail <= 30 && q.jump <= 14 && q.center <= 20,
          t.name + " 平滑性未通过"
        );
        assert.ok(
          v.final.errors.find((x) => x.i === t.i).center <= t.maxCenter,
          "局部中轴误差过大"
        );
      }
      assert.ok(v.final.center <= v.initial.center + 0.01, "卷梢中心线退化");
      assert.ok(
        v.result.train >= previous.train - 0.0018 && v.result.tail >= previous.tail - 0.002
      );
      assert.ok(v.result.hits <= previous.hits && v.result.reversed <= previous.reversed);
    } else {
      assert.deepEqual(
        [...new Set(v.views.map((r) => r.i))].sort(),
        job.holdout ? [0, 2, 4, 5, 6] : [0, 1, 2, 3, 4, 5, 6]
      );
      assert.ok(v.result.objective <= previous.objective + 1e-6);
    }
    assert.ok(
      v.result.visible <= previous.visible && v.result.intrusion <= previous.intrusion + 0.001
    );
    if (job.control) assert.equal(v.control.trials, v.trials);
    if (v.changes.length) assert.equal(v.votes.length, 2);
    await save(p, "visionSave", path.join(directory, "compare.html"));
    console.log(await p.innerText("#visionStats"));
  }
  const s = report.surface;
  assert.equal(s.initial.locks.length, 46);
  assert.equal(s.final.locks.length, 46);
  assert.ok(s.rounds.length && s.trials > 0);
  for (const stage of [...s.rounds, s.final]) {
    for (const k of ["hits", "left", "right", "back", "flagged"])
      assert.ok(stage[k] <= s.initial[k], "全片复拟退化 " + k);
    for (const q of stage.locks) {
      assert.ok(Number.isFinite(q.normal + q.rail + q.jump + q.center));
      if (q.reason) assert.ok(s.initial.locks[q.i].reason, "新折痕 " + q.name);
    }
  }
  for (const x of s.rounds) {
    assert.ok(x.result.intrusion <= previous.intrusion + 0.001);
    for (const c of x.changes)
      for (const q of c.after) assert.ok(!q.reason, "采纳未过检发片 " + q.name);
    console.log(x.pass, x.flagged, "束超限", x.hits, "处相交", x.back, x.left, x.right);
  }
  assert.ok(s.final.validation && s.initial.validation);
  assert.equal(await p.locator("#surfaceList button").count(), 46);
  await p.locator("#surfacePanel summary").click();
  await p.locator("#surfaceList button").first().click();
  assert.equal(await p.isChecked("#solo"), true);
  await p.click("#surfaceAll");
  assert.equal(await p.isChecked("#solo"), false);
  await p.locator("#surfacePanel summary").click();
  assert.match(await p.innerText("#rearCount"), /2 单位错位复测/);
  const preIndex = -1 - s.rounds.length;
  const checkpoints = [
    ["before", 0],
    ["after", -1],
  ];
  checkpoints.splice(1, 0, ["preSurface", preIndex]);
  if (job.vision) checkpoints.splice(1, 0, ["geometry", preIndex - 1]);
  for (const [step, button] of checkpoints) {
    await p.locator("#reviewRounds button").nth(button).click();
    if (step === "preSurface") await save(p, "reviewMesh", path.join(directory, "preSurface.glb"));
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
  if (job.curls) checkRebuild(scene, bytes, report);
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
          ...(job.curls
            ? {
                centerBefore: report.vision.initial.center,
                centerAfter: report.vision.final.center,
                rebuilt: report.vision.traces.filter((t) => t.rebuilt).length,
              }
            : {}),
        }
      : {}),
    preSurface: report.vision?.result ?? previous,
    surface: s.rounds.map(({ pass, trials, hits, back, left, right, flagged }) => ({
      pass,
      trials,
      hits,
      back,
      left,
      right,
      flagged,
    })),
    after: s.result,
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
