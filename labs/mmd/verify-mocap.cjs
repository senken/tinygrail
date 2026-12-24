// Usage: node verify-mocap.cjs [lab origin] [optional short uncropped test video]
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const origin = new URL(process.argv[2] ?? "http://127.0.0.1:4178").origin;
async function verify(p) {
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(origin + "/gene/study/action.html");
  await p.waitForSelector("#saveStep:enabled");
  await p.click('a[href$="mocap.html"]');
  await p.waitForFunction(() => document.querySelector("#status")?.textContent.includes("已就绪"));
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
    await p.click("#example");
    await p.waitForFunction(
      () =>
        document.querySelector("#status").textContent.includes("480p") &&
        !document.querySelector("#play").disabled
    );
    assert.equal(await p.inputValue("#seek"), "14.4");
    assert.ok((await pixel()) === mid);
  }
  await p.click('[data-view="90"]');
  assert.ok((await pixel()) !== mid);
  await p.click('[data-view="0"]');
  assert.ok((await pixel()) === mid);
  await p.click("#next");
  assert.ok((await pixel()) !== mid);
  await p.click("#prev");
  assert.ok((await pixel()) === mid);
  await p.click("#play");
  await p.waitForFunction(() => +document.querySelector("#seek").value > 15.1);
  await p.click("#play");
  await p.click("#lock");
  await p.click("#lock");
  await p.click("#store");
  await p.waitForFunction(() => document.querySelector("#saved").options.length === 2);
  await p.selectOption("#saved", { index: 1 });
  await p.waitForFunction(
    () => document.querySelector("#detect").disabled && !document.querySelector("#play").disabled
  );
  assert.ok((await change(14.4)) === mid);
  const [out] = await Promise.all([p.waitForEvent("download"), p.click("#export")]);
  const path = await out.path();
  const data = JSON.parse(await require("fs/promises").readFile(path, "utf8"));
  assert.equal(data.data.frames.length, 750);
  assert.equal(data.data.duration, 30);
  await p.setInputFiles("#import", path);
  await p.waitForFunction(() => +document.querySelector("#seek").value === 0);
  assert.ok((await pixel()) === first);
  for (const clip of process.argv.includes("--hd") ? ["kz30", "kz30-hd"] : ["kz30"]) {
    const stats = await p.evaluate(async (clip) => {
      const { fitCapture } = await import("/gene/study/mocap-fit.js"),
        { fingers } = await import("/gene/study/preset-body.js"),
        { anchors } = await import("/gene/study/rig.js");
      const raw = await (await fetch("/gene/mocap/" + clip + ".json")).json();
      const b = await fingers(),
        joints = anchors({});
      const options = { smoothing: 0.58, depth: 0.82, lock: true, travel: true, fast: true };
      const track = fitCapture(raw, {}, b, options);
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
          const thigh = s.q[a.name + "足"],
            shin = thigh.clone().multiply(s.q[a.name + "ひざ"]);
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
          if (f.legs[j].lock === 1) {
            const foot = f.rotation
              .clone()
              .multiply(shin)
              .multiply(s.q[a.name + "足首"]);
            const sole = [-35, 75].map((z) =>
              ankle.clone().set(0, -65, z).applyQuaternion(foot).add(ankle)
            );
            sole.push(ankle);
            if (prev[j]) {
              maxSlide = Math.max(maxSlide, ...sole.map((v, k) => v.distanceTo(prev[j][k])));
              locked++;
            }
            prev[j] = sole;
          } else prev[j] = null;
        });
      }
      const hole = structuredClone(raw);
      for (let i = 21; i < 28; i++) hole.frames[i].body = null;
      const recovered = fitCapture(hole, {}, b, options).sample(1);
      if (!Number.isFinite(recovered.capture.rotation.w)) throw Error("missing frame");
      return { clip, peak, maxArm, locked, maxSlide };
    }, clip);
    console.log(stats);
    assert.ok(stats.peak < 45 && stats.maxArm < 90 && stats.locked > 50 && stats.maxSlide < 1e-4);
  }
  if (process.argv[3] && process.argv[3] !== "--hd") {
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
  const browser = await chromium.launch({ channel: process.env.HAIR_BROWSER ?? "msedge" });
  try {
    await verify(await browser.newPage());
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
