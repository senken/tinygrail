const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const fs = require("node:fs/promises");
const site = new URL(process.argv[2] ?? "http://127.0.0.1:4178/").origin;
async function verify(p) {
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const files = new Set();
  p.on("response", (r) => {
    if (r.ok() && r.url().endsWith(".vmd")) files.add(r.url());
  });
  const ready = () => p.waitForSelector("#saveStep:enabled");
  const save = async () => {
    await p.click("#saveStep");
    await ready();
    assert.match(await p.innerText("#saveState"), /本机已保存/);
  };
  const image = () => p.locator("#actor").evaluate((e) => e.toDataURL());
  const change = (id, v) =>
    p.locator("#" + id).evaluate((e, v) => {
      e.value = v;
      e.dispatchEvent(new Event("input", { bubbles: true }));
    }, v);
  // Include both pre-saved hair/outfit and a body reloaded from the workshop.
  for (const name of ["body", "hair", "outfit", "action"]) {
    await p.goto(site + "/gene/study/" + name + ".html");
    await ready();
    if (name === "action") break;
    if (name === "outfit") await p.selectOption("#style", "summer");
    await save();
  }
  assert.equal(files.size, 9);
  // Check actual retargeted joints at 60 Hz, including the sub-second
  // entry/exit motions that coarse outfit snapshots used to miss.
  const steps = await p.evaluate(async () => {
    const { loadGene } = await import("/gene/study/gene-source.js");
    const { geneFitter } = await import("/gene/study/gene-ik.js");
    const { fingers } = await import("/gene/study/preset-body.js");
    const { motionLibrary } = await import("/gene/study/motion.js");
    const { anchors, solvePose } = await import("/gene/study/rig.js");
    const lib = await motionLibrary(),
      joints = anchors({});
    const source = await loadGene(lib);
    lib.fit = geneFitter(source, lib, {}, await fingers());
    const stats = {};
    for (const [pose, clip] of lib.clips) {
      let baseline = 0,
        fitted = 0,
        previous,
        elbow = 0,
        wrist = 0;
      const count = Math.round(clip.duration * 60);
      for (let i = 0; i <= count; i++) {
        const p = { pose, strength: 100, phase: (100 * i) / count };
        const raw = solvePose(joints, p, lib.sample(p));
        const ref = source.landmarks(pose, i / 60);
        const inverse = ref.chest.invert();
        p.geneIK = 100;
        const { chest, limbs } = solvePose(joints, p, lib.sample(p));
        joints.sides.forEach((a, j) => {
          const { shoulder, elbow, wrist } = ref.sides[j];
          const e = elbow
            .clone()
            .sub(shoulder)
            .applyQuaternion(inverse)
            .setLength(a.arm.distanceTo(a.elbow))
            .add(a.arm);
          const w = wrist
            .clone()
            .sub(elbow)
            .applyQuaternion(inverse)
            .setLength(a.elbow.distanceTo(a.wrist))
            .add(e);
          function error(arm) {
            const mid = a.elbow.clone().applyMatrix4(arm.humerus),
              end = a.wrist.clone().applyMatrix4(arm.forearm);
            if (
              Math.abs(mid.distanceTo(end) - a.elbow.distanceTo(a.wrist)) > 0.001 ||
              Math.abs(a.arm.distanceTo(mid) - a.arm.distanceTo(a.elbow)) > 0.001
            )
              throw new Error("stretched arm");
            return e.distanceToSquared(mid) + w.distanceToSquared(end);
          }
          baseline += error(raw.limbs[j]);
          fitted += error(limbs[j]);
        });
        const frame = joints.sides.map((a, j) => ({
          elbow: a.elbow.clone().applyMatrix4(limbs[j].humerus).applyMatrix4(chest),
          wrist: a.wrist.clone().applyMatrix4(limbs[j].forearm).applyMatrix4(chest),
        }));
        if (previous)
          frame.forEach((point, j) => {
            elbow = Math.max(elbow, point.elbow.distanceTo(previous[j].elbow));
            wrist = Math.max(wrist, point.wrist.distanceTo(previous[j].wrist));
          });
        previous = frame;
      }
      const rms = (x) => Math.sqrt(x / (4 * (count + 1)));
      stats[pose] = [elbow, wrist, rms(baseline), rms(fitted)].map((x) => +x.toFixed(3));
    }
    return stats;
  });
  assert.equal(Object.keys(steps).length, 9);
  for (const [name, [elbow, wrist, before, after]] of Object.entries(steps)) {
    assert.ok(after < before, name + " IK error " + [before, after]);
    // In the standard pattern the upper arm is about 132 units long.
    assert.ok(elbow < 20 && wrist < 20, name + " jumped " + [elbow, wrist]);
  }
  console.log("Peak elbow/wrist step at 60Hz, RMS before/after IK", steps);
  assert.match(await p.innerText("#parts"), /已载入整套/);
  await p.click('[data-shot="face"]');
  const base = await image();
  for (const id of ["mouthSmile", "まばたき", "ウィンク", "jawOpen", "上"]) {
    await change(id, 90);
    assert.ok((await image()) !== base, id);
    await p.click("#clearFace");
    assert.ok((await image()) === base);
  }
  const frames = new Set([base]);
  for (const key of ["closed", "happy", "wide", "half"]) {
    await p.selectOption("#expression", key);
    await change("faceWeight", 0);
    assert.equal((await image()) === base, true, key + " zero");
    await change("faceWeight", 50);
    const middle = await image();
    await change("faceWeight", 100);
    const end = await image();
    assert.ok(middle !== end && middle !== base && !frames.has(end), key);
    frames.add(end);
  }
  await p.click("#clearFace");
  const phase = await p.inputValue("#phase");
  await change("blinkSpeed", 50);
  await p.click("#blinkTest");
  for (let i = 0; i < 2; i++) {
    await p.waitForFunction(() => parseInt(document.querySelector("#blinkState").value) >= 90);
    await p.waitForFunction(() => document.querySelector("#blinkState").value === "0%");
  }
  await p.click("#blinkTest");
  assert.equal(await p.inputValue("#phase"), phase);
  assert.ok((await image()) === base);
  const playing = async (clip) => {
    assert.equal(await p.inputValue("#pose"), clip);
    assert.equal(await p.innerText("#play"), "暂停");
    await p.waitForFunction(() => +document.getElementById("phase").value > 0);
  };
  for (const clip of Object.keys(steps)) {
    await p.click('[data-clip="' + clip + '"]');
    await playing(clip);
  }
  await p.selectOption("#pose", "思考");
  await playing("思考");
  await p.waitForFunction(() => +document.getElementById("phase").value > 5);
  const restart = await p.evaluate(() => {
    document.querySelector('[data-clip="思考"]').click();
    return document.getElementById("phase").value;
  });
  assert.equal(restart, "0");
  await playing("思考");
  await p.click("#play");
  assert.equal(await p.innerText("#play"), "循环预览");
  const paused = await p.inputValue("#phase");
  await p.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  );
  assert.equal(await p.inputValue("#phase"), paused);
  // Verify seekability and that changing the IK weight or overlay leaves
  // the original PMX at the same frame, including after a switch.
  const gene = () => p.locator("#geneCanvas").evaluate((e) => e.toDataURL());
  assert.ok(await p.isVisible("#geneCanvas"));
  await p.click('[data-shot="bust"]');
  await change("phase", 30);
  const ref = await gene(),
    fitted = await image();
  await change("geneIK", 0);
  assert.ok((await image()) !== fitted && (await gene()) === ref);
  await change("geneIK", 100);
  assert.ok((await image()) === fitted);
  await change("phase", 60);
  assert.ok((await gene()) !== ref);
  await change("phase", 30);
  assert.ok((await gene()) === ref);
  await p.click("#compareGene");
  assert.ok(await p.isHidden("#geneCanvas"));
  await p.click("#compareGene");
  await p.click('[data-angle="90"]');
  assert.ok((await gene()) !== ref);
  await p.click('[data-angle="0"]');
  assert.ok((await gene()) === ref);
  await p.click('[data-clip="道歉"]');
  await p.waitForFunction(() => document.getElementById("pose").value === "待机");
  await playing("待机");
  await p.click('[data-clip="展翅"]');
  assert.equal(await p.innerText("#play"), "循环预览");
  for (const clip of ["挥手", "深蹲", "转圈", "大笑", "思考", "道歉", "困倦", "难过"]) {
    await p.selectOption("#pose", clip);
    await change("phase", 25);
    assert.equal(await p.innerText("#play"), "循环预览");
    const a = await image();
    await change("phase", 0);
    assert.ok((await image()) !== a, clip);
  }
  await p.selectOption("#pose", "挥手");
  await p.click("#once");
  await p.waitForFunction(
    () =>
      document.getElementById("phase").value === "100" &&
      document.getElementById("play").innerText === "循环预览"
  );
  await p.selectOption("#pose", "思考");
  await change("geneIK", 78);
  await change("mouthSmile", 63);
  await p.selectOption("#expression", "half");
  await change("faceWeight", 71);
  await change("phase", 32.5);
  await p.click('[data-angle="45"]');
  const before = await image(),
    beforeGene = await gene();
  await save();
  const [file] = await Promise.all([p.waitForEvent("download"), p.click("#modelStep")]);
  const glb = await fs.readFile(await file.path());
  const meta = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
  for (const name of ["Face", "VRoidHands", "Sleeves", "Skirt", "VRoidBody"])
    assert.ok(meta.nodes.some((n) => n.name === name));
  assert.ok(!meta.animations);
  await p.reload();
  await ready();
  assert.equal(await p.inputValue("#pose"), "思考");
  assert.equal(await p.inputValue("#phase"), "32.5");
  assert.equal(await p.innerText("#play"), "循环预览");
  assert.equal(await p.inputValue("#geneIK"), "78");
  assert.ok((await gene()) === beforeGene, "Gene reference changed on reload");
  assert.equal(await p.inputValue("#mouthSmile"), "63");
  assert.equal(await p.inputValue("#expression"), "half");
  assert.equal(await p.inputValue("#faceWeight"), "71");
  assert.ok(before === (await image()), "Reloaded pose or expression changed");
  await p.goto(site + "/index.html");
  await p.waitForSelector("#poses button");
  assert.equal(await p.locator("#poses button").count(), 9);
  assert.equal(await p.locator("#actions button").count(), 9);
  assert.equal(await p.locator("#sliders input").count(), 5);
  assert.deepEqual(errors, []);
  console.log(
    "Verified VMD loading, pose playback, expression controls, reload, GLB and Gene page"
  );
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
