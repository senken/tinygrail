// Usage: node verify-mocap.cjs [lab origin] [optional short uncropped test video] [--hd] [--full] [--4k] [--bili-cache] [--fast-clip] [--mang] [--snow] [--auto-arms] [--legs] [--power] [--project] [--temporal] [--device] [--discrete]
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const origin = new URL(process.argv[2] ?? "http://127.0.0.1:4178").origin;
async function verify(p) {
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  // Compare actual local tip and hem displacement with the same
  // skinned pose, excluding root travel and camera movement.
  await p.route("**/mocap.js", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      body: (await response.text())
        // Run the same observations in audit-only mode for the baseline.
        .replace(
          "report: reportProjection,",
          "report: result=>{window.audit=result;reportProjection(result)},"
        )
        .replace(/if\s*\(rounds\s*&&/, process.argv.includes("--project") ? "if (true &&" : "$&")
        .replace(
          "function stop() {",
          "window.getReview=()=>review.lower;window.rawCapture = () => data;window.media = () => [video, intro]; function stop() {"
        )
        .replace(
          "view.mount(root",
          "window.cam=view.camera;window.actor=root;window.surface=surface;view.mount(root"
        )
        .replace("fit = fitCapture", "fit = window.track = fitCapture")
        .replace("fit = await fitLongCapture", "fit = window.track = await fitLongCapture"),
    });
  });
  await p.route("**/mocap-contact.js", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      body: (await response.text()) + "\nwindow.inspection={probe,offsets,endpoints};",
    });
  });
  await p.goto(origin + "/gene/study/action.html");
  await p.waitForSelector("#saveStep:enabled");
  await p.click('a[href$="mocap.html"]');
  await p
    .waitForFunction(
      () => document.querySelector("#status")?.textContent.includes("已就绪"),
      null,
      { timeout: 90000 }
    )
    .catch(async (e) => {
      console.error(await p.innerText("#status"), errors);
      throw e;
    });
  if (process.argv.includes("--device")) {
    for (const device of ["high-performance", "low-power", "cpu", "default"]) {
      await p.selectOption("#compute", device);
      const result = await p.evaluate(async (device) => {
        const { detectVideo } = await import("/gene/study/mocap-detect.js");
        const v = window.media()[0],
          names = [];
        const orig = OffscreenCanvas.prototype.getContext;
        if (device === "default")
          OffscreenCanvas.prototype.getContext = function (type, ...args) {
            return type === "webgl2" && args[0]?.powerPreference === "default"
              ? null
              : orig.call(this, type, ...args);
          };
        try {
          const capture = await detectVideo(v, {
            device,
            crop: window.rawCapture().crop,
            limit: 0.35,
            fps: 10,
            onDevice: (s) => names.push(s),
          });
          return { names, frames: capture.frames.filter((f) => f.body).length };
        } finally {
          OffscreenCanvas.prototype.getContext = orig;
        }
      }, device);
      console.log(device, result);
      assert.ok(result.frames > 0);
      if (device === "cpu") assert.deepEqual(result.names, ["CPU"]);
      if (device === "default") assert.match(result.names.at(-1), /改用 CPU/);
    }
    assert.deepEqual(errors, []);
    return;
  }
  if (process.argv.includes("--auto-arms")) {
    const key = "BV1KzUDzbEiu-1";
    await p.waitForSelector('#videoLibrary option[value="' + key + '"]', { state: "attached" });
    const item = await p
      .locator('#videoLibrary option[value="' + key + '"]')
      .evaluate((o) => o.item);
    // Replay the cache hit, without a network download or changing the stored capture.
    await p.route("**/bili/import", (r) =>
      r.fulfill({ contentType: "application/x-ndjson", body: JSON.stringify({ item }) + "\n" })
    );
    await p.route("**/" + key + ".arms.json", (r) => r.fulfill({ status: 404 }), { times: 1 });
    await p.route("**/" + key + "/track", (r) =>
      r.request().method() === "POST" ? r.abort() : r.continue()
    );
    let launched = false;
    p.on("response", (r) => {
      if (r.url().endsWith("/arms") && r.ok()) launched = true;
    });
    await p.fill("#biliUrl", item.link);
    await p.selectOption("#crop", item.track.crop);
    await p.selectOption("#fps", String(item.track.fps));
    await p.selectOption("#clipLimit", String(item.track.limit));
    await p.click("#biliRun");
    await p.waitForSelector("#biliRun:enabled", { timeout: 120000 });
    console.log(await p.innerText("#status"), await p.innerText("#info"), errors);
    assert.ok(launched && (await p.isVisible("#flowFusion")));
    assert.deepEqual(errors, []);
    return;
  }
  async function report() {
    const { frames, joints } = window.track;
    const { shoePoints } = await import("/gene/study/mocap-support.js");
    const { cameraAngles } = await import("/gene/study/mocap-head.js");
    const wrists = [];
    const tips = [];
    const { rows, lower, width, height } = window.getReview();
    const aspect = width / height;
    const metrics = [[], [], []];
    const all = frames.map((f, i) => {
      wrists[i] = [];
      tips[i] = [];
      const soles = joints.sides.map((a, j) => {
        const q = f.rotation.clone();
        const hip = a.hip.clone().sub(f.pivot).applyQuaternion(q).add(f.pivot).add(f.offset);
        const knee = a.knee
          .clone()
          .sub(a.hip)
          .applyQuaternion(q.multiply(f.q[a.name + "足"]))
          .add(hip);
        const ankle = a.ankle
          .clone()
          .sub(a.knee)
          .applyQuaternion(q.multiply(f.q[a.name + "ひざ"]))
          .add(knee);
        const r = rows[i],
          l = lower[i],
          s = 1 - j,
          base = l[8 - s],
          p = l[7 + s],
          span = Math.max(p[1], base[1]) - (r[6][1] + r[7][1]) / 2;
        if (!f.turn && p[2] > 2 && base[2] > 2.7 && span > 0.15 && base[1] - p[1] > span * 0.17) {
          const len = a.hip.distanceTo(a.knee) + a.knee.distanceTo(a.ankle);
          metrics[1].push([
            i,
            j,
            Math.hypot(
              (ankle.x - hip.x) / len - ((p[0] - r[6 + s][0]) * aspect) / span,
              (ankle.y - a.ankle.y) / len - (base[1] - p[1]) / span
            ),
          ]);
        }
        q.multiply(f.q[a.name + "足首"]);
        tips[i][j] = shoePoints(joints, j)[1].applyQuaternion(q).add(ankle).setY(0);
        return Math.min(...shoePoints(joints, j).map((p) => p.applyQuaternion(q).y + ankle.y));
      });
      return [
        i,
        Math.round(Math.min(...soles)),
        Math.round(f.lift || 0),
        Math.round(cameraAngles(f.rotation)[0]),
        Math.round(f.offset.y),
        f.hidden || 0,
        Math.round(Math.max(...soles)),
        ...joints.sides.map((a, j) => {
          const pose = f.arms[j];
          const v = a.elbow
            .clone()
            .sub(a.arm)
            .applyQuaternion(pose.up)
            .add(a.wrist.clone().sub(a.elbow).applyQuaternion(pose.fore))
            .applyQuaternion(f.q.上半身)
            .applyQuaternion(f.rotation);
          const r = rows[i],
            s = 1 - j,
            w = r[4 + s],
            sh = r[s],
            torso = (r[6][1] + r[7][1] - r[0][1] - r[1][1]) / 2;
          const dx = (w[0] - sh[0]) * aspect,
            dy = sh[1] - w[1],
            d = Math.hypot(dx, dy);
          const before = rows[Math.max(0, i - 1)][4 + s],
            after = rows[Math.min(rows.length - 1, i + 1)][4 + s];
          const speed = Math.hypot((after[0] - before[0]) * aspect, after[1] - before[1]) / torso;
          if (
            !f.turn &&
            w[2] > 2 &&
            sh[2] > 2 &&
            torso > 0.09 &&
            d > torso * 0.86 &&
            speed > 0.13 &&
            speed < 0.8
          ) {
            const len = a.arm.distanceTo(a.elbow) + a.elbow.distanceTo(a.wrist),
              scale = Math.min(0.82 / torso, 1 / d);
            metrics[0].push([i, j, Math.hypot(v.x / len - dx * scale, v.y / len - dy * scale)]);
          }
          if (j === 0 && f.turn?.weight > 0.45 && torso > 0.1 && Math.min(r[0][2], r[1][2]) > 2) {
            const x = a.arm
              .clone()
              .set(1, 0, 0)
              .applyQuaternion(f.q.上半身)
              .applyQuaternion(f.rotation).x;
            metrics[2].push([
              i,
              j,
              Math.abs(
                x - Math.max(-1, Math.min(1, ((r[0][0] - r[1][0]) * aspect) / torso / 0.51))
              ),
            ]);
          }
          wrists[i][j] = v;
          return Math.round(v.y);
        }),
      ];
    });
    const yawTravel = (start, end) =>
      all
        .slice(start + 1, end + 1)
        .reduce((v, a) => v + ((a[3] - all[a[0] - 1][3] + 540) % 360) - 180, 0);
    return {
      samples: metrics,
      metrics: metrics.map((m) => [m.length, (100 * m.reduce((s, a) => s + a[2], 0)) / m.length]),
      wristBursts: wrists
        .slice(1)
        .reduce(
          (count, p, i) => count + p.filter((v, j) => v.distanceTo(wrists[i][j]) > 100).length,
          0
        ),
      toeSlip: [1717, 2676, 2712, 2987, 3245, 3536].map((i) => {
        const j = i === 3245 ? 1 : 0;
        let distance = 0;
        for (let k = i - 2; k <= i + 3; k++) distance += tips[k][j].distanceTo(tips[k - 1][j]);
        return Math.round(distance);
      }),
      kick: [913, 1404, 1717, 2676, 2712, 2987, 3245, 3536].map((i) => all[i][6]),
      reach: [144, 888, 3931, 4003].map((i) => all[i][7]),
      revolution: yawTravel(2586, 2622),
      real: [2646, 2951].map((i) => all[i][1]),
      max: all
        .slice()
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4),
      off: [5, 15, 35, 70].map((v) => all.filter((a) => a[1] > v).length),
      hops: all.filter((a) => a[2]).length,
      hidden: all.filter((a) => a[5]).length,
      turn: [1290, 2092, 2164, 2602, 3573].map((i) => all[i][3]),
      back: all.filter((a) => Math.abs(a[3]) > 120).length,
      spin: all.reduce(
        (v, a, i) => (i ? Math.max(v, 180 - Math.abs(Math.abs(a[3] - all[i - 1][3]) - 180)) : 0),
        0
      ),
    };
  }
  const temporal = process.argv.includes("--temporal");
  const project = process.argv.includes("--project");
  const power = temporal || project || process.argv.includes("--power");
  if (power || process.argv.includes("--legs")) {
    await p.selectOption("#videoLibrary", "BV149CjzpEih-1-q64");
    await p.waitForSelector("#biliRun:enabled", { timeout: 120000 });
    if (temporal) {
      assert.ok(await p.isVisible("#temporal"));
      await p.check("#temporal");
    }
    if (project || temporal) assert.equal(await p.inputValue("#rounds"), "6");
    await p.waitForSelector("#biliRun:enabled", { timeout: 120000 });
    const stats = {};
    const audits = {};
    let sample = [];
    for (const mode of ["new", "old"]) {
      if (mode === "old") {
        if (temporal) await p.uncheck("#temporal");
        else if (project) await p.selectOption("#rounds", "0");
        else await p.uncheck(power ? "#power" : "#legFusion");
        await p.waitForSelector("#biliRun:enabled", { timeout: 120000 });
      }
      if (project) audits[mode] = await p.evaluate(() => window.audit);
      if (project)
        console.log(
          mode,
          await p.innerText("#projectStats"),
          await p.getAttribute("#projectStats", "title")
        );
      if (project && mode === "new") {
        const events = await p.locator("#projectEvents option").evaluateAll((els) =>
          els
            .slice(1)
            .map((el) => ({
              i: Math.round(el.value * 29.997),
              label: el.text,
              delta: parseFloat(el.text.split(" ")[4]) - parseFloat(el.text.split(" ")[6]),
            }))
            .sort((a, b) => b.delta - a.delta)
        );
        const top = ["臂", "腿"].flatMap((s) =>
          events.filter((e) => e.label.includes(s)).slice(0, 5)
        );
        sample = top.map((e) => e.i);
        assert.equal(sample.length, 10);
        const t = await p.locator("#projectEvents option").nth(1).getAttribute("value");
        await p.selectOption("#projectEvents", t);
        assert.ok(Math.abs(+(await p.inputValue("#seek")) - Number(t)) < 0.05);
        console.log(top.map((e) => e.i + " " + e.label));
      }
      stats[mode] = await p.evaluate(report);
      const { samples, ...summary } = stats[mode];
      console.log(mode, summary, errors);
      for (const i of temporal
        ? [776, 778, 779, 2049, 2676, 2757, 2277, 914, 2079, 2236, 3558, 2602]
        : project
          ? [144, 2676, 2759, 1532, ...sample]
          : power
            ? [144, 888, 913, 1404, 1717, 2676, 2712, 2987, 3245, 3536, 3931, 4003]
            : [1200, 1290, 1565, 1951, 2092, 2164, 2602, 2646, 2951, 3573, 3615, 3750]) {
        await p.locator("#seek").evaluate((el, i) => {
          el.value = i / 29.997 + 0.003;
          el.dispatchEvent(new Event("input"));
        }, i);
        await p.waitForTimeout(150);
        await p.locator("#panes").screenshot({
          path:
            process.env.TEMP +
            (temporal ? "/temporal-" : project ? "/project-" : power ? "/power-" : "/legs-") +
            mode +
            i +
            ".png",
        });
      }
    }
    assert.deepEqual(errors, []);
    assert.ok(stats.new.off[2] <= stats.old.off[2] * 0.2 && stats.new.spin < 45);
    assert.ok(stats.new.turn.slice(1).every((a) => Math.abs(a) > 115));
    assert.ok(stats.new.real.every((y) => y > 5));
    assert.ok(Math.abs(stats.new.revolution) > 290);
    if (temporal) {
      assert.deepEqual(stats.new.toeSlip, stats.old.toeSlip);
      assert.deepEqual(stats.new.real, stats.old.real);
      assert.ok(stats.new.wristBursts <= stats.old.wristBursts);
      assert.ok(stats.new.kick[3] > stats.old.kick[3]);
      assert.ok(Math.abs(stats.new.revolution - stats.old.revolution) < 5);
      for (const [k, list] of stats.old.samples.entries()) {
        // Compare identical frame/side pairs, independent of the solver's own
        // changing set of reprojection candidates.
        assert.ok(list.length > 300);
        assert.deepEqual(
          stats.new.samples[k].map((v) => v.slice(0, 2)),
          list.map((v) => v.slice(0, 2))
        );
        assert.ok(stats.new.metrics[k][1] < stats.old.metrics[k][1]);
        const diff = list
          .map(([i, j, v], n) => [i, j, Math.round((v - stats.new.samples[k][n][2]) * 100)])
          .sort((a, b) => b[2] - a[2]);
        console.log(k, diff.slice(0, 5), diff.slice(-3));
      }
      return;
    }
    if (project) {
      const { history, parts, count, final } = audits.new;
      assert.ok(count === audits.old.count && count > 1500);
      assert.ok(history.length === 7 && history.slice(1).every((v, i) => v <= history[i]));
      assert.ok(
        final < audits.old.final * 0.85 && parts.every((p, k) => p[2] < audits.old.parts[k][2])
      );
      assert.ok(stats.new.reach[0] > stats.old.reach[0] + 10);
      assert.deepEqual(stats.new.toeSlip, stats.old.toeSlip);
      assert.deepEqual(stats.new.real, stats.old.real);
      assert.ok(stats.new.wristBursts <= stats.old.wristBursts + 2);
      return;
    }
    if (power) {
      const total = (values) => values.reduce((sum, x) => sum + x, 0);
      assert.ok(
        stats.new.reach[0] > stats.old.reach[0] + 80 && stats.new.reach[2] > stats.old.reach[2] + 70
      );
      assert.ok(
        stats.new.kick[3] > stats.old.kick[3] + 20 && stats.new.kick[6] > stats.old.kick[6] + 70
      );
      assert.ok(total(stats.new.toeSlip) < total(stats.old.toeSlip));
    }
    return;
  }
  if (process.argv.includes("--snow")) {
    assert.ok(!(await p.isVisible("#armFusion")));
    await p.selectOption("#videoLibrary", "BV149CjzpEih-1-q64");
    await p.waitForSelector("#biliRun:enabled", { timeout: 120000 });
    console.log(await p.innerText("#info"), errors);
    assert.ok(await p.isVisible("#armFusion"));
    assert.ok(await p.isChecked("#armFusion"));
    const sample = () =>
      p.evaluate(() =>
        [1, 20, 36, 43].map((t) => {
          const v = window.track.frames[t * 30].points;
          return [15, 16].map((k) => v[k].y - v[k - 4].y);
        })
      );
    if (await p.isVisible("#legFusion")) {
      await p.uncheck("#legFusion");
      await p.waitForSelector("#biliRun:enabled", { timeout: 120000 });
    }
    const raised = () =>
      p.evaluate(() =>
        [2092, 2602].map((i) => {
          const p = window.track.frames[i].points;
          return Math.min(p[15].y - p[11].y, p[16].y - p[12].y);
        })
      );
    const corrected = await raised();
    console.log("Back view wrist heights", corrected);
    const now = await sample();
    assert.ok(await p.isChecked("#autoArms"));
    assert.ok(await p.isChecked("#flowFusion"));
    assert.match(await p.innerText("#info"), /光流补点 [1-9]/);
    for (const mode of ["after", "dual", "before"]) {
      if (mode === "dual") {
        await p.uncheck("#flowFusion");
        await p.waitForSelector("#biliRun:enabled", { timeout: 120000 });
        assert.ok(!(await p.innerText("#info")).includes("光流补点"));
        const baseline = await raised();
        console.log("Dual wrist heights", baseline);
        assert.ok(corrected.every((y, i) => y > 0.12 && y > baseline[i] + 0.12));
      }
      if (mode === "before") {
        await p.uncheck("#armFusion");
        await p.waitForSelector("#biliRun:enabled", { timeout: 120000 });
      }
      for (const t of [1, 20, 36, 43, 69.75, 86.75, 119.1]) {
        await p.locator("#seek").evaluate((el, t) => {
          el.value = t;
          el.dispatchEvent(new Event("input"));
        }, t);
        await p.waitForTimeout(250);
        await p
          .locator("#panes")
          .screenshot({ path: process.env.TEMP + "/snow-" + mode + t + ".png" });
      }
    }
    const old = await sample();
    console.log(now, old);
    assert.ok(now[0].every((y) => y < -0.24) && now[2].every((y) => y > 0.15));
    assert.ok(now[2][1] - old[2][1] > 0.25 && now[0][0] < old[0][0] - 0.12);
    assert.ok(now[3][0] > 0.25 && now[1][1] < 0.24);
    assert.deepEqual(errors, []);
    return;
  }
  if (process.argv.includes("--mang")) {
    await p.selectOption("#videoLibrary", "BV1sJ411P7CF-1-q80");
    await p.waitForSelector("#biliRun:enabled", { timeout: 120000 });
    console.log(await p.innerText("#status"), errors);
    const stats = () =>
      p.evaluate(() => {
        const frames = window.track.frames;
        const span = (a, b) => {
          const range = frames.slice(a * 24, b * 24);
          return ["x", "y", "z"].map((k) =>
            Math.round(
              Math.max(...range.map((f) => f.offset[k])) -
                Math.min(...range.map((f) => f.offset[k]))
            )
          );
        };
        const steps = frames.slice(1).map((f, i) => f.offset.distanceTo(frames[i].offset));
        return {
          bend: ["左", "右"].map((side) => 2 * Math.acos(Math.abs(frames[0].q[side + "ひざ"].w))),
          kneeling: [0, 5, 8, 13].map((t) => frames[t * 24].legs.every((l) => l.phase === "膝撑")),
          upper: frames[456].q.上半身.angleTo(frames[499].q.上半身),
          count: frames.length,
          y: Math.round(frames[0].offset.y),
          opening: span(0, 9),
          close: span(19, 22),
          second: span(81, 84),
          all: span(0, 105),
          peak: Math.max(...steps),
          at: steps.indexOf(Math.max(...steps)) / 24,
          hop: frames.filter((f) => f.lift).length,
        };
      });
    const result = await stats();
    console.log(result);
    assert.ok(result.bend.every((angle) => angle > Math.PI / 2));
    assert.ok(Number.isFinite(result.peak));
    assert.deepEqual(result.kneeling, [true, true, true, false]);
    assert.ok(result.y < -220 && result.upper > 0.01);
    for (const [x, , z] of [result.opening, result.close, result.second]) assert.ok(x < 1 && z < 1);
    for (const [n, t, yaw] of [
      [0, 0, 0],
      [1, 0, 90],
      [2, 5, 0],
      [3, 11, 90],
      [4, 20, 0],
      [5, 37, 0],
      [6, 83, 0],
      [7, 96, 0],
    ]) {
      await p.locator("#seek").evaluate((el, t) => {
        el.value = t;
        el.dispatchEvent(new Event("input"));
      }, t);
      await p.click('[data-view="' + yaw + '"]');
      await p.setChecked("#showSkeleton", n === 1);
      await p.locator("#panes").screenshot({ path: process.env.TEMP + "/mang-check" + n + ".png" });
    }
    await p.uncheck("#framing");
    await p.waitForSelector("#framing:enabled", { timeout: 120000 });
    const baseline = await stats();
    console.log("baseline", baseline);
    assert.ok(baseline.close[0] > result.close[0] && baseline.y > result.y);
    assert.deepEqual(errors, []);
    return;
  }
  if (process.argv.includes("--fast-clip")) {
    assert.equal(await p.inputValue("#fps"), "0");
    assert.equal(await p.inputValue("#biliQuality"), "0");
    await p.selectOption("#biliQuality", "fast");
    await p.setInputFiles("#source", process.argv[3]);
    await p.waitForFunction(() =>
      document.querySelector("#info").textContent.includes("源 60 fps")
    );
    await p.uncheck("#hands");
    await p.uncheck("#faces");
    for (const mode of ["0", "30"]) {
      await p.selectOption("#fps", mode);
      await p.click("#detect");
      await p.waitForSelector("#detect:enabled", { timeout: 150000 });
      const stats = await p.evaluate(() => {
        const { fps, frames, duration } = window.rawCapture();
        const t = window.track,
          angles = [];
        for (let i = 1; i < frames.length; i++)
          for (const side of [0, 1]) {
            const q = t.frames[i].arms[side].fore;
            angles.push((q.angleTo(t.frames[i - 1].arms[side].fore) * 180) / Math.PI);
          }
        angles.sort((a, b) => a - b);
        return {
          fps,
          seconds: duration,
          raw: frames.length,
          detected: frames.filter((f) => f.body).length,
          poses: t.frames.length,
          uniqueSamples: new Set(frames.map((_, i) => t.sample(i / fps).index)).size,
          p95: angles[Math.floor(angles.length * 0.95)],
          peak: angles.at(-1),
          airborne: t.frames.filter((f) => f.lift).length,
        };
      });
      console.log(JSON.stringify(stats));
      assert.equal(stats.fps, mode === "0" ? 60 : 30);
      assert.equal(stats.raw, Math.ceil(stats.seconds * stats.fps - 1e-6));
      assert.equal(stats.raw, stats.poses);
      assert.equal(stats.raw, stats.uniqueSamples);
      await p.click("#next");
      assert.ok(Math.abs(+(await p.inputValue("#seek")) - 1 / stats.fps) < 0.001);
    }
    assert.deepEqual(errors, []);
    return;
  }
  if (process.argv.includes("--bili-cache")) {
    // Local fixture: the full BV1KzUDzbEiu source in both qualities.
    assert.equal(await p.inputValue("#biliQuality"), "0");
    for (const [key, width, height] of [
      ["BV1KzUDzbEiu-1-q120", 3840, 2160],
      ["BV1KzUDzbEiu-1", 1280, 720],
    ]) {
      await p.selectOption("#videoLibrary", key);
      await p.waitForFunction(() => !document.querySelector("#biliRun").disabled, null, {
        timeout: 90000,
      });
      const size = await p.evaluate(() => {
        const [v] = window.media();
        return [v.videoWidth, v.videoHeight];
      });
      console.log(key, size, await p.innerText("#credit"));
      assert.deepEqual(size, [width, height]);
      assert.ok((await p.innerText("#credit")).includes(width + " × " + height));
    }
    assert.deepEqual(errors, []);
    return;
  }
  const seek = async (n) => {
    await p.locator("#seek").evaluate((e, n) => {
      e.value = n;
      e.dispatchEvent(new Event("input"));
    }, n);
    await p.waitForFunction(
      (n) => document.querySelector("#time").textContent.startsWith(n.toFixed(2)),
      n
    );
  };
  const pixel = () => p.locator("#dancer").evaluate((c) => c.toDataURL());
  const change = async (n) => {
    await seek(n);
    return pixel();
  };
  const first = await pixel();
  assert.equal(await p.locator("#panes article").count(), 2);
  const videoBox = await p.locator("#videoFrame").boundingBox();
  const dancerBox = await p.locator("#dancer").boundingBox();
  assert.ok(videoBox.x + videoBox.width <= dancerBox.x);
  for (const key of ["width", "height", "y"])
    assert.ok(Math.abs(videoBox[key] - dancerBox[key]) < 1);
  assert.deepEqual(await p.locator("#rigOverlay").boundingBox(), dancerBox);
  const visibleRig = () =>
    p.locator("#rigOverlay").evaluate((c) =>
      c
        .getContext("2d")
        .getImageData(0, 0, c.width, c.height)
        .data.some((x) => x !== 0)
    );
  assert.equal(await visibleRig(), false);
  await p.check("#showSkeleton");
  assert.equal(await visibleRig(), true);
  const rigImage = () => p.locator("#rigOverlay").evaluate((c) => c.toDataURL());
  const projection = () =>
    p.evaluate(() => [...window.cam.matrixWorld.elements, ...window.cam.projectionMatrix.elements]);
  const frontCamera = await projection();
  const frontRig = await rigImage();
  const cx = dancerBox.x + dancerBox.width / 2,
    cy = dancerBox.y + dancerBox.height / 2;
  const dragCamera = async (button, dx, dy) => {
    await p.mouse.move(cx, cy);
    await p.mouse.down({ button });
    await p.mouse.move(cx + dx, cy + dy);
    await p.mouse.up({ button });
  };
  await dragCamera("left", 0, 65);
  const tilted = await rigImage();
  assert.ok(tilted !== frontRig && (await pixel()) !== first);
  assert.equal(await p.inputValue("#angle"), "0");
  await dragCamera("right", 40, -20);
  const shifted = await rigImage();
  assert.ok(shifted !== tilted);
  await p.mouse.wheel(0, -200);
  await p.waitForFunction(() => document.querySelector("#degrees").textContent.includes("135%"));
  assert.ok((await rigImage()) !== shifted);
  await p.click("#resetCamera");
  assert.deepEqual(await projection(), frontCamera);
  await p.uncheck("#showSkeleton");
  assert.equal(await visibleRig(), false);
  // A dropout must not be interpreted as either an eyelid or a wink.
  const synthetic = await p.evaluate(async () => {
    const { fitBlinks } = await import("/gene/study/mocap-blink.js");
    const closed = { eyes: [0.85, 0.85, 0.05, 0.05], face: [0, 0, 0, 1] };
    const wink = { ...closed, eyes: [0.85, 0.03, 0.05, 0.4] };
    const profile = { ...closed, face: [0, 0.6, 0, 0.8] };
    return fitBlinks({
      fps: 25,
      frames: [{}, closed, {}, closed, {}, {}, {}, {}, wink, wink, {}, profile, {}, wink, {}],
    });
  });
  assert.deepEqual(synthetic.peaks, [1, 8]);
  assert.deepEqual(synthetic.track[2], [1, 1]);
  assert.deepEqual(synthetic.track[8], [1, 0]);
  for (const i of [0, 4, 5, 6, 7, 10, 11, 12, 13]) assert.deepEqual(synthetic.track[i], [0, 0]);
  // Read the actual head pivot after skinning. A plausible face overlay
  // is not sufficient if the rotation never reaches the rendered model.
  const checkHead = async (hd) => {
    if (!(await p.evaluate(() => window.track.frames.some((f) => f.headMeasured)))) return;
    if (await p.isEnabled("#nextBlink")) {
      await seek(1.4);
      await p.click("#nextBlink");
      assert.equal(await p.inputValue("#shot"), "face");
      const peak = +(await p.inputValue("#seek"));
      assert.ok(peak >= 1.6 && peak <= 1.72);
      await seek(1.68);
      const closed = await pixel();
      assert.match(await p.innerText("#blinkStatus"), /左眼 100%.*右眼 100%/);
      await p.uncheck("#blink");
      assert.notEqual(await pixel(), closed);
      await p.check("#blink");
      assert.equal(await pixel(), closed);
      await seek(4.8);
      assert.match(await p.innerText("#blinkStatus"), /左眼 0%.*右眼 0%/);
    }
    await p.click("#turnExample");
    assert.equal(await p.inputValue("#shot"), "face");
    const heading = () =>
      p.evaluate(async () => {
        const { Euler, Quaternion } = await import("three");
        const face = actor.getObjectByName("Face");
        const orientation = face.parent.getWorldQuaternion(new Quaternion());
        return new Euler()
          .setFromQuaternion(orientation, "YXZ")
          .toArray()
          .slice(0, 3)
          .map((x) => (x * 180) / Math.PI);
      });
    const current = await heading(),
      fitted = await pixel();
    await p.uncheck("#head");
    const previous = await heading();
    assert.equal(await p.inputValue("#seek"), "2.16");
    assert.notEqual(await pixel(), fitted);
    await p.check("#head");
    assert.equal(await pixel(), fitted);
    console.log("2.16s head pitch, yaw, roll", previous, current);
    assert.ok(current[1] < -14 && Math.abs(current[2]) < 7 && current[1] < previous[1] - 5);
    await seek(4.8);
    assert.match(await p.innerText("#headStatus"), /转身推断/);
    assert.ok(Math.abs((await heading())[1]) > 140);
    if (hd) {
      await seek(7.36);
      assert.ok((await heading())[0] > 14);
      await seek(7.88);
      assert.ok((await heading())[2] < -10);
    }
    await p.click("#faceShot");
    await seek(0);
  };
  await checkHead(false);
  assert.equal(await p.inputValue("#spine"), "ik");
  await p.click('[data-beat="9.52"]');
  const hip = await pixel();
  await p.selectOption("#spine", "legacy");
  assert.equal(await p.inputValue("#seek"), "9.52");
  assert.notEqual(await pixel(), hip);
  await p.selectOption("#spine", "ik");
  assert.equal(await pixel(), hip);
  await seek(0);
  // Inspect the rendered hand, not just the IK target: the wrist can be
  // outside the dress while the fingers still cut through the apron.
  const palmCenter = () =>
    p.evaluate(() => {
      const pos = actor.getObjectByName("VRoidHands").geometry.attributes.position;
      let x = 0,
        z = 0,
        count = 0;
      for (let i = 0; i < pos.count; i++)
        if (pos.getX(i) > 0) {
          x += pos.getX(i);
          z += pos.getZ(i);
          count++;
        }
      return [(x * 500) / count, (z * 500) / count];
    });
  const checkWaist = async () => {
    await seek(0);
    assert.match(await p.innerText("#handStatus"), /左手 · 扶腰推断/);
    const [x, z] = await palmCenter();
    await p.uncheck("#contact");
    const [ox, oz] = await palmCenter();
    assert.ok(x > ox + 20 && z < oz - 15, "palm stays in front of apron");
    await p.check("#contact");
    assert.deepEqual(await palmCenter(), [x, z]);
    // Check the achieved poses after clamping reach, not the requested
    // targets. The hand on the belt uses actual side panels instead of
    // the conservative convex clearance checked for free gestures.
    const clearance = await p.evaluate(() => {
      const { probe, offsets, endpoints } = window.inspection;
      const { joints, frames } = window.track;
      const surface = window.surface;
      let gap = Infinity,
        residual = 0;
      for (const f of frames) {
        surface.fingers.update(f.q, 1);
        const palms = joints.sides.map((a, j) => {
          const { wrist } = endpoints(a, f.arms[j]);
          const cloud = offsets(surface, a, f, j);
          if (f.waist[j] <= 0.5)
            residual = Math.max(residual, probe(surface, joints, f, cloud, wrist).depth);
          return cloud.map((v) => v.add(wrist));
        });
        if (palms[0][0].distanceTo(palms[1][0]) < 220)
          for (const a of palms[0]) for (const b of palms[1]) gap = Math.min(gap, a.distanceTo(b));
      }
      return { gap, residual };
    });
    console.log("Palm samples and free hand clearance", clearance);
    assert.ok(clearance.gap > 4 && clearance.residual < 0.15);
    await seek(1.24);
    assert.doesNotMatch(await p.innerText("#handStatus"), /扶腰/);
    await seek(10.8);
    assert.match(await p.innerText("#handStatus"), /左手 · 扶腰推断/);
  };
  await checkWaist();
  await p.click('[data-beat="23.4"]');
  const airborne = await pixel();
  await p.uncheck("#hops");
  assert.ok(await p.isDisabled("#nextHop"));
  assert.equal(await p.inputValue("#seek"), "23.4");
  assert.notEqual(await pixel(), airborne);
  await p.check("#hops");
  assert.equal(await pixel(), airborne);
  await p.click("#nextHop");
  assert.match(await p.innerText("#feet"), /短跳/);
  await seek(0);
  assert.equal(await p.inputValue("#hairSwing"), "165");
  assert.equal(await p.inputValue("#clothSwing"), "190");
  await seek(4.68);
  const points = () =>
    p.evaluate(() => {
      const tips = [],
        hem = [];
      actor.traverseVisible((m) => {
        const pos = m.geometry?.attributes.position;
        if (m.name === "Skirt") {
          hem.push(...pos.array.slice(-181 * 3));
        } else if (m.geometry?.attributes.hairFlow && m.name.includes("后发外层")) {
          const tip = ((pos.count - 2) / 24) * 13 + 6;
          tips.push(pos.getX(tip), pos.getY(tip), pos.getZ(tip));
        }
      });
      return [tips, hem];
    });
  const rest = await points();
  const amplitude = async (preset) => {
    await p.click('[data-swing="' + preset + '"]');
    assert.equal(await p.inputValue("#seek"), "4.68");
    return (await points()).map((a, k) => Math.hypot(...a.map((v, i) => v - rest[k][i])));
  };
  const standard = await amplitude("100,100"),
    dance = await amplitude("165,190");
  console.log(
    "Swing ratios",
    dance.map((v, i) => v / standard[i])
  );
  for (let i = 0; i < 2; i++) assert.ok(standard[i] > 0 && dance[i] > 1.1 * standard[i]);
  const width = ([tips]) => {
    const x = tips.filter((_, i) => i % 3 === 0);
    return Math.max(...x) - Math.min(...x);
  };
  const response = async (value) => {
    await p.click('[data-response="' + value + "," + value + '"]');
    return points();
  };
  const oldTurn = await response(0);
  const open = await response(100);
  assert.equal(await p.inputValue("#seek"), "4.68");
  assert.equal(await p.inputValue("#hairSwing"), "165");
  assert.equal(await p.inputValue("#clothSwing"), "190");
  // A uniform translation or lift should not pass as a travelling wave.
  const lifts = open[1].map((v, i) => v - oldTurn[1][i]).filter((_, i) => i % 3 === 1);
  const liftRange = Math.max(...lifts) - Math.min(...lifts);
  console.log(
    "Rest, original turn, spread, hem lift range",
    width(rest),
    width(oldTurn),
    width(open),
    liftRange
  );
  assert.ok(width(open) > 1.2 * width(oldTurn) && width(open) > 1.1 * width(rest));
  assert.ok(liftRange > 0.005);
  await p.locator("#hairSpread").fill("0");
  const waveOnly = await points();
  assert.deepEqual(waveOnly[0], oldTurn[0]);
  assert.deepEqual(waveOnly[1], open[1]);
  await seek(6.4);
  const closed = await response(100);
  assert.ok(Math.abs(width(closed) - width(rest)) < 0.1 * width(rest));
  await seek(4.68);
  const solver = async (name) => {
    await p.click('[data-solver="' + name + '"]');
    return points();
  };
  const prev = await solver("legacy");
  assert.ok(await p.isDisabled("#selfCollision"));
  const next = await solver("natural");
  assert.notDeepEqual(prev[1], next[1]);
  await p.uncheck("#selfCollision");
  assert.notDeepEqual((await points())[1], next[1]);
  await p.check("#selfCollision");
  assert.deepEqual(await points(), next);
  await p.click('[data-beat="6.6"]');
  assert.equal(await p.inputValue("#seek"), "6.6");
  // Measure the free part of the eight long locks in world space, not
  // in the rolling head frame. Keep the motion and hem settings fixed.
  const lean = () =>
    p.evaluate(async () => {
      const T = await import("three");
      const d = new T.Vector3();
      actor.traverseVisible((m) => {
        if (!m.name.includes("后发外层")) return;
        const pos = m.geometry.attributes.position;
        const last = (pos.count - 2) / 24;
        const at = (j) =>
          new T.Vector3().fromBufferAttribute(pos, 13 * j + 6).applyMatrix4(m.matrixWorld);
        d.add(at(last).sub(at(Math.floor(0.35 * last))));
      });
      return (Math.atan2(Math.hypot(d.x, d.z), -d.y) * 180) / Math.PI;
    });
  await seek(7.52);
  await solver("legacy");
  const beforeTilt = await lean();
  await solver("natural");
  const afterTilt = await lean();
  console.log("Rear hair tilt from vertical at 7.52 s", beforeTilt, afterTilt);
  assert.ok(afterTilt < 0.7 * beforeTilt);
  await seek(4.68);
  await p.locator("#clothSwing").fill("250");
  assert.equal(await p.inputValue("#hairSwing"), "165");
  assert.equal(await p.locator("[data-swing][aria-pressed=true]").count(), 0);
  await p.click('[data-swing="165,190"]');
  const mid = await change(14.4);
  assert.ok(mid !== first);
  if (process.argv.includes("--hd")) {
    await p.click("#exampleHD");
    await p.waitForFunction(
      () =>
        document.querySelector("#info").textContent.includes("1600 × 2160") &&
        !document.querySelector("#play").disabled
    );
    assert.equal(await p.inputValue("#seek"), "14.4");
    assert.ok((await pixel()) !== mid);
    await checkHead(true);
    await checkWaist();
    await seek(14.4);
    await p.click("#example");
    await p.waitForFunction(
      () =>
        document.querySelector("#status").textContent.includes("480p") &&
        !document.querySelector("#play").disabled
    );
    assert.equal(await p.inputValue("#seek"), "14.4");
    assert.ok((await pixel()) === mid);
  }
  for (const shot of ["leftWrist", "rightWrist"]) {
    await p.selectOption("#shot", shot);
    await p.click("#nextHand");
    assert.match(await p.innerText("#feet"), /21 点/);
    const measured = await pixel();
    await p.uncheck("#digits");
    assert.ok((await pixel()) !== measured);
    await p.check("#digits");
    assert.ok((await pixel()) === measured);
  }
  await p.selectOption("#shot", "dance");
  await seek(14.4);
  await p.click('[data-view="90"]');
  assert.ok((await pixel()) !== mid);
  await p.click('[data-view="0"]');
  assert.ok((await pixel()) === mid);
  await p.click("#next");
  assert.ok((await pixel()) !== mid);
  await p.click("#prev");
  assert.ok((await pixel()) === mid);
  assert.match(await p.innerText("#feet"), /右 · .*左 · /);
  for (const id of ["joint", "roll"]) {
    await p.click("#" + id);
    assert.notEqual(await pixel(), mid);
    await p.click("#" + id);
    assert.equal(await pixel(), mid);
  }
  // The same timeline sample should be visually different with each
  // simulator running. Camera changes must not advance either simulation.
  for (const id of ["hairMotion", "clothMotion"]) {
    const other = id === "hairMotion" ? "clothMotion" : "hairMotion";
    await p.uncheck("#" + other);
    await seek(2.8);
    for (let k = 0; k < 9; k++) await p.locator("#next").evaluate((e) => e.click());
    assert.match(await p.innerText("#physics"), /摆动中/);
    const active = await pixel();
    await p.click('[data-view="45"]');
    await p.click('[data-view="0"]');
    assert.equal(await pixel(), active);
    await p.uncheck("#" + id);
    assert.notEqual(await pixel(), active);
    await p.check("#" + id);
    await p.check("#" + other);
  }
  await seek(14.4);
  await p.click("#play");
  await p.waitForFunction(() => +document.querySelector("#seek").value > 15.1);
  await p.click("#play");
  await p.click("#lock");
  await p.click("#lock");
  await p.locator("#hairSwing").fill("155");
  await p.locator("#clothSwing").fill("215");
  await p.locator("#hairSpread").fill("125");
  await p.locator("#hemWave").fill("65");
  await p.locator("#hairGravity").fill("110");
  await p.uncheck("#selfCollision");
  await p.click("#store");
  await p.waitForFunction(() => document.querySelector("#saved").options.length === 2);
  await p.click('[data-swing="100,100"]');
  await p.click('[data-response="0,0"]');
  await p.click('[data-solver="legacy"]');
  await p.selectOption("#spine", "legacy");
  await p.selectOption("#saved", { index: 1 });
  await p.waitForFunction(
    () => document.querySelector("#detect").disabled && !document.querySelector("#play").disabled
  );
  assert.equal(await p.inputValue("#hairSwing"), "155");
  assert.equal(await p.inputValue("#clothSwing"), "215");
  assert.equal(await p.inputValue("#hairSpread"), "125");
  assert.equal(await p.inputValue("#hemWave"), "65");
  assert.equal(await p.inputValue("#hairGravity"), "110");
  assert.ok(await p.isChecked("#xpbd"));
  assert.ok(!(await p.isChecked("#selfCollision")));
  await p.click('[data-solver="natural"]');
  assert.ok((await change(14.4)) === mid);
  const [out] = await Promise.all([p.waitForEvent("download"), p.click("#export")]);
  const path = await out.path();
  const data = JSON.parse(await require("fs/promises").readFile(path, "utf8"));
  assert.equal(data.settings.hairSwing, 1.55);
  assert.equal(data.settings.clothSwing, 2.15);
  assert.equal(data.settings.hairSpread, 1.25);
  assert.equal(data.settings.hemWave, 0.65);
  assert.equal(data.settings.hairGravity, 1);
  assert.ok(data.settings.xpbd && data.settings.selfCollision);
  assert.equal(data.data.frames.length, 750);
  assert.equal(data.data.duration, 30);
  assert.equal(data.settings.contact, true);
  assert.equal(data.settings.spine, true);
  assert.equal(data.settings.hops, true);
  assert.equal(data.settings.head, true);
  assert.equal(data.settings.blink, true);
  if (await p.isEnabled("#nextBlink")) assert.equal(data.data.frames[42].eyes.length, 4);
  if (data.data.frames.some((f) => f.face))
    assert.ok(data.data.frames.filter((f) => f.face?.length === 4).length > 600);
  await p.setInputFiles("#import", path);
  await p.waitForFunction(() => +document.querySelector("#seek").value === 0);
  assert.ok((await pixel()) === first);
  for (const clip of process.argv.includes("--hd") ? ["kz30", "kz30-hd"] : ["kz30"]) {
    const stats = await p.evaluate(async (clip) => {
      const { fitCapture } = await import("/gene/study/mocap-fit.js"),
        { fingers } = await import("/gene/study/preset-body.js"),
        { anchors } = await import("/gene/study/rig.js");
      const original = await (await fetch("/gene/mocap/" + clip + ".json")).json();
      const detail = await fetch("/gene/mocap/" + clip + "-detail.json");
      const raw = detail.ok ? await detail.json() : original;
      const cache = await fetch("/gene/mocap/" + clip + "-face.json");
      if (cache.ok) {
        const { faces } = await cache.json();
        raw.frames.forEach((f, i) => (f.face = faces[i]));
      }
      const b = await fingers(),
        joints = anchors({});
      const options = { smoothing: 0.58, depth: 0.82, lock: true, travel: true, fast: true };
      const { shoePoints } = await import("/gene/study/mocap-support.js");
      const { massCenter } = await import("/gene/study/mocap-ik.js");
      const track = fitCapture(raw, {}, b, options);
      const legacy = fitCapture(raw, {}, b, { ...options, spine: false });
      const { torsoAngles } = await import("/gene/study/spine.js");
      const { solvePose } = await import("/gene/study/rig.js");
      const errors = (t) => {
        const sum = [0, 0, 0];
        let count = 0;
        for (const [i, f] of t.frames.entries()) {
          const p = f.points;
          if (
            ![11, 23].every(
              (k) =>
                p[k]
                  .clone()
                  .sub(p[k + 1])
                  .normalize().x > 0.7
            )
          )
            continue;
          const { input, output } = torsoAngles(f, joints);
          const pose = solvePose(joints, { strength: 100, phase: 0 }, t.sample(i / raw.fps));
          if (f.spine) {
            if (
              !pose.spine ||
              pose.chest.elements.some((v, n) => Math.abs(v - f.spine.chest.elements[n]) > 1e-6)
            )
              throw Error("spine sample drift");
            for (const [pivot, a, b] of [
              [joints.waist, pose.spine.lumbar, pose.spine.thorax],
              [joints.upperChest, pose.spine.thorax, pose.chest],
            ])
              if (pivot.clone().applyMatrix4(a).distanceTo(pivot.clone().applyMatrix4(b)) > 1e-5)
                throw Error("detached spine");
          }
          output.forEach((v, j) => (sum[j] += Math.abs(v - input[j])));
          count++;
        }
        if (count < 400) throw Error("too few frontal samples");
        return sum.map((v) => v / count);
      };
      const torsoBefore = errors(legacy),
        torsoAfter = errors(track);
      if (clip === "kz30-hd") {
        for (const [i, k] of [
          [238, 0],
          [363, 1],
          [550, 2],
        ]) {
          const { input, output } = torsoAngles(track.frames[i], joints);
          if (!(output[k] / input[k] > 0.7 && output[k] / input[k] < 1.3))
            throw Error("missing accent " + i);
        }
      }
      const baseline = fitCapture(raw, {}, b, { ...options, roll: false, joint: false });
      const phases = new Set();
      const count = (t) => t.frames.filter((f) => f.matched.some(Boolean)).length;
      const measured = count(track);
      const initial = count(fitCapture(original, {}, b, options));
      if (detail.ok && measured <= initial) throw Error("no gain in hand coverage");
      if (cache.ok) {
        const bodyOnly = fitCapture(raw, {}, b, { ...options, head: false });
        let fitErr = 0,
          oldErr = 0,
          step = 0;
        const head = (f) => f.rotation.clone().multiply(f.q.上半身).multiply(f.q.頭);
        for (const [i, f] of track.frames.entries()) {
          if (i) step = Math.max(step, head(f).angleTo(head(track.frames[i - 1])));
          if (!raw.frames[i].face) continue;
          const q = f.q.頭.clone().fromArray(raw.frames[i].face).normalize();
          fitErr += head(f).angleTo(q);
          oldErr += head(bodyOnly.frames[i]).angleTo(q);
        }
        if (!(fitErr < oldErr * 0.45 && step < 0.68))
          throw Error("head drift or snap " + [fitErr, oldErr, step]);
      }
      const digits = Object.keys(track.frames[0].q).filter((k) => k.includes("指"));
      if (digits.length !== 30) throw Error("missing finger bones");
      for (const j of [0, 1]) {
        const id = j ? "左" : "右";
        let maxCurl = 0;
        track.frames.forEach((f, i) => {
          if (f.matched[j] && f.handStatus[j] !== "实测")
            throw Error("inferred hand marked as measured");
          if (f.matched[0] && f.matched[0] === f.matched[1]) throw Error("duplicate hand");
          if (i && f.arms[j].palm.angleTo(track.frames[i - 1].arms[j].palm) > 17 / raw.fps + 1e-6)
            throw Error("wrist reversal");
          for (const key of digits)
            if (key.startsWith(id))
              maxCurl = Math.max(maxCurl, f.q[key].angleTo(track.frames[0].q[key]));
        });
        if (!(maxCurl > 0.1)) throw Error("frozen fingers");
      }
      const rms = (values) => Math.sqrt(values.reduce((s, v) => s + v * v, 0) / values.length);
      function metrics({ frames }) {
        const slip = [],
          accel = [],
          pelvis = [];
        const mass = frames.map((f) => massCenter(f, joints));
        const prev = [];
        for (const [i, f] of frames.entries()) {
          if (i >= 2) {
            accel.push(
              mass[i]
                .clone()
                .addScaledVector(mass[i - 1], -2)
                .add(mass[i - 2])
                .length()
            );
            pelvis.push(f.offset.y - 2 * frames[i - 1].offset.y + frames[i - 2].offset.y);
          }
          joints.sides.forEach((a, j) => {
            const pts = sole(f, a, j);
            // Use the same slow, low image landmarks in both runs. This
            // includes entry/exit frames regardless of the fitted lock.
            if (i >= 2 && i + 2 < frames.length)
              pts.forEach((pt, k) => {
                const id = 30 - j + 2 * k;
                const u = raw.frames[i - 2].body?.[id],
                  v = raw.frames[i + 2].body?.[id];
                if (
                  u?.[3] > 0.5 &&
                  v?.[3] > 0.5 &&
                  Math.hypot(((u[0] - v[0]) * raw.width) / raw.height, u[1] - v[1]) < 0.014 &&
                  u[1] > (k ? 0.88 : 0.84)
                )
                  slip.push(pt.distanceTo(prev[j][k]));
              });
            prev[j] = pts;
          });
        }
        return { n: slip.length, slip: rms(slip), accel: rms(accel), pelvis: rms(pelvis) };
      }
      function sole(f, a, j) {
        const thigh = f.q[a.name + "足"],
          shin = thigh.clone().multiply(f.q[a.name + "ひざ"]);
        const ankle = a.knee
          .clone()
          .sub(a.hip)
          .applyQuaternion(thigh)
          .add(a.hip)
          .add(a.ankle.clone().sub(a.knee).applyQuaternion(shin))
          .sub(f.pivot)
          .applyQuaternion(f.rotation)
          .add(f.pivot)
          .add(f.offset);
        const foot = f.rotation
          .clone()
          .multiply(shin)
          .multiply(f.q[a.name + "足首"]);
        return shoePoints(joints, j).map((pt) => pt.applyQuaternion(foot).add(ankle));
      }
      let peak = 0,
        maxArm = 0,
        maxSlide = 0,
        locked = 0;
      const prev = [];
      for (const [i, f] of track.frames.entries()) {
        const s = track.sample(i / raw.fps);
        for (const q of Object.values(s.q))
          if (Math.abs(q.length() - 1) > 1e-4 || !Number.isFinite(q.length()))
            throw Error("bad quaternion " + i);
        if (i)
          peak = Math.max(peak, (f.rotation.angleTo(track.frames[i - 1].rotation) * 180) / Math.PI);
        if (i)
          for (const j of [0, 1])
            maxArm = Math.max(
              maxArm,
              (f.arms[j].fore.angleTo(track.frames[i - 1].arms[j].fore) * 180) / Math.PI
            );
        const limbs = [{}, {}];
        s.capture.arms({ limbs });
        joints.sides.forEach((a, j) => {
          const l = limbs[j];
          const elbow = a.elbow.clone().applyMatrix4(l.humerus),
            wrist = a.wrist.clone().applyMatrix4(l.forearm);
          if (
            !(
              elbow.distanceTo(a.elbow.clone().applyMatrix4(l.forearm)) < 1e-4 &&
              wrist.distanceTo(a.wrist.clone().applyMatrix4(l.hand)) < 1e-4
            )
          )
            throw Error("detached arm");
          const leg = f.legs[j],
            pts = sole(f, a, j);
          phases.add(leg.phase);
          if (pts.some((p) => p.y < -1e-4)) throw Error("sole below ground " + i);
          if (leg.lock === 1) {
            const contact = pts.map((v, k) =>
              leg.pitch && k !== Number(leg.pitch > 0) ? null : v
            );
            for (const [k, pt] of contact.entries())
              if (pt && prev[j]?.[k]) {
                maxSlide = Math.max(maxSlide, pt.distanceTo(prev[j][k]));
                locked++;
              }
            prev[j] = contact;
          } else prev[j] = null;
        });
      }
      const withoutHops = fitCapture(raw, {}, b, { ...options, hops: false });
      const altitude = (f) =>
        Math.min(...joints.sides.flatMap((a, j) => sole(f, a, j).map((p) => p.y)));
      // Locate the accent using achieved heel/toe positions. A free foot
      // phase or a high ankle alone does not establish ground clearance.
      const from = Math.round(23.12 * raw.fps);
      const heights = track.frames.slice(from, Math.round(23.72 * raw.fps)).map(altitude);
      const top = Math.max(...heights),
        idx = from + heights.indexOf(top);
      const jump = {
        time: idx / raw.fps,
        top,
        old: altitude(withoutHops.frames[idx]),
        rise: track.frames[idx].offset.y - track.frames[from + 1].offset.y,
      };
      if (
        Math.abs(jump.time - 23.4) > 0.05 ||
        top < 8 ||
        jump.rise < 38 ||
        altitude(track.frames[Math.round(23.56 * raw.fps)]) > 2
      )
        throw Error("missed takeoff or landing " + JSON.stringify(jump));
      if (track.frames.some((f) => f.lift && f.legs.some((l) => l.lock > 0)))
        throw Error("planted jump");
      const { planHops } = await import("/gene/study/mocap-jump.js");
      for (const still of [0, 1]) {
        const fake = track.frames.map((f) => ({
          ...f,
          hop: null,
          soles: f.soles.map((s, j) => (j === still ? { ...s, toe: { y: 0 } } : s)),
        }));
        planHops(fake, raw.fps, 500);
        if (fake.some((f) => f.hop)) throw Error("single foot lift classified as jump");
      }
      const hole = structuredClone(raw);
      for (let i = 21; i < 28; i++) hole.frames[i].body = null;
      const recovered = fitCapture(hole, {}, b, options).sample(1);
      if (!Number.isFinite(recovered.capture.rotation.w)) throw Error("missing frame");
      return {
        clip,
        peak,
        maxArm,
        locked,
        maxSlide,
        initial,
        measured,
        phases: phases.size,
        torsoBefore,
        torsoAfter,
        jump,
        preHopSlip: metrics(withoutHops).slip,
        legacySlip: metrics(legacy).slip,
        before: metrics(baseline),
        after: metrics(track),
      };
    }, clip);
    console.log(stats);
    assert.equal(stats.phases, 5);
    assert.ok(stats.torsoAfter.every((v, k) => v < 0.65 * stats.torsoBefore[k]));
    assert.ok(stats.after.slip <= stats.preHopSlip * 1.01, "jump increased foot drift");
    assert.ok(stats.after.slip <= stats.legacySlip * 1.01, "foot drift increased");
    assert.ok(stats.after.n > 200 && stats.before.n === stats.after.n);
    for (const key of ["slip", "accel", "pelvis"])
      assert.ok(stats.after[key] < stats.before[key], key);
    assert.ok(stats.peak < 45 && stats.maxArm < 90 && stats.locked > 50 && stats.maxSlide < 1e-4);
  }
  if (process.argv.includes("--full")) {
    await p.click("#exampleFull");
    await p.waitForFunction(
      () => +document.querySelector("#seek").max > 600 && !document.querySelector("#play").disabled,
      null,
      { timeout: 90000 }
    );
    console.log(await p.innerText("#info"));
    assert.equal(await p.getAttribute("#seek", "max"), "605.6");
    assert.ok(
      await p.evaluate(() => {
        const frames = window.track.frames;
        // The dancer stays back-facing across a transient joint-label swap.
        return (
          frames.length === 15140 &&
          frames.slice(12847, 12859).every((f, i) => {
            const q = f.rotation;
            return (
              1 - 2 * (q.x * q.x + q.y * q.y) < -0.5 && q.angleTo(frames[12846 + i].rotation) < 0.65
            );
          })
        );
      })
    );
    await p.selectOption("#chapter", "540");
    await p.click("#nextBlink");
    assert.ok(+(await p.inputValue("#seek")) > 540);
    const closed = await pixel();
    await p.uncheck("#blink");
    assert.notEqual(await pixel(), closed);
    await p.check("#blink");
    await seek(593.08);
    assert.match(await p.innerText("#blinkStatus"), /左眼 100%.*右眼 0%/);
    await seek(593.2);
    assert.match(await p.innerText("#blinkStatus"), /左眼 100%.*右眼 100%/);
    await seek(605.56);
    assert.match(await p.innerText("#feet"), /脚部不可见/);
    assert.match(await p.innerText("#time"), /605.56 . 605.60/);
    if (process.argv.includes("--4k")) {
      await seek(345);
      await p.click("#example4K");
      await p.waitForFunction(
        () =>
          document.querySelector("#example4K").getAttribute("aria-pressed") === "true" &&
          !document.querySelector("#play").disabled,
        null,
        { timeout: 120000 }
      );
      assert.equal(await p.inputValue("#seek"), "345");
      assert.match(await p.innerText("#info"), /1600 × 2160.*15140/);
      assert.ok(
        await p.evaluate(() => {
          const [main, opening] = window.media();
          return (
            !opening &&
            main.videoHeight === 2160 &&
            main.videoWidth === 1600 &&
            Math.abs(main.duration - 605.6) < 0.01 &&
            window.track.frames.length === 15140
          );
        })
      );
      console.log("4K", await p.innerText("#info"));
      await seek(593.08);
      assert.match(await p.innerText("#blinkStatus"), /左眼 100%.*右眼 0%/);
      await p.click("#play");
      await p.waitForFunction(
        () =>
          window.media()[0].currentTime > 593.48 &&
          window.media()[0].webkitAudioDecodedByteCount > 0
      );
      await p.click("#play");
      await seek(605.56);
      await p.waitForFunction(() => !window.media()[0].seeking);
      assert.match(await p.innerText("#feet"), /脚部不可见/);
    }
    if (process.argv.includes("--hd")) {
      await seek(29.4);
      await p.click("#exampleMix");
      await p.waitForFunction(
        () => window.media()[1] && !document.querySelector("#play").disabled,
        null,
        { timeout: 90000 }
      );
      assert.equal(await p.inputValue("#seek"), "29.4");
      await p.selectOption("#speed", ".5");
      await p.click("#play");
      await p.waitForFunction(() => window.media()[0].currentTime > 30.15);
      await p.click("#play");
      assert.ok(
        await p.evaluate(() => {
          const [main, opening] = window.media();
          return (
            main.paused &&
            opening.paused &&
            !main.muted &&
            opening.muted &&
            main.webkitAudioDecodedByteCount > 0 &&
            main.playbackRate === 0.5 &&
            opening.playbackRate === 0.5
          );
        })
      );
      await p.uncheck("#sound");
      assert.ok(await p.evaluate(() => window.media()[0].muted));
      await p.check("#sound");
      await p.selectOption("#speed", "1");
      await seek(1.68);
      await p.waitForFunction(() =>
        window.media().every((v) => !v.seeking && Math.abs(v.currentTime - 1.68) < 0.01)
      );
      await seek(605.56);
    }
    await p.click("#example");
    await p.waitForFunction(
      () => +document.querySelector("#seek").max === 30 && !document.querySelector("#play").disabled
    );
    assert.equal(await p.inputValue("#seek"), "0");
  }
  if (process.argv[3] && !process.argv[3].startsWith("--")) {
    await p.setInputFiles("#source", process.argv[3]);
    await p.waitForSelector("#detect:enabled");
    await p.selectOption("#crop", "split");
    await p.click("#detect");
    await p.waitForFunction(() => !document.querySelector("#cancel").hidden);
    await p.click("#cancel");
    await p.waitForFunction(() => document.querySelector("#status").textContent === "已取消识别");
    await p.click("#detect");
    await p.waitForFunction(
      () => document.querySelector("#status").textContent.includes("已就绪"),
      null,
      { timeout: 120000 }
    );
    console.log(await p.innerText("#info"));
    assert.ok((await change(0.5)) !== first);
  }
  assert.deepEqual(errors, []);
}
(async () => {
  const browser = await chromium.launch({
    args: process.argv.includes("--discrete") ? ["--force-high-performance-gpu"] : [],
    channel: process.env.HAIR_BROWSER ?? "msedge",
  });
  try {
    await verify(await browser.newPage());
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
