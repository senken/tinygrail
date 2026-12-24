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
    const { motionLibrary } = await import("/gene/study/motion.js");
    const { anchors, solvePose } = await import("/gene/study/rig.js");
    const lib = await motionLibrary(),
      joints = anchors({});
    const stats = {};
    for (const [pose, clip] of lib.clips) {
      let previous,
        elbow = 0,
        wrist = 0;
      const count = Math.round(clip.duration * 60);
      for (let i = 0; i <= count; i++) {
        const p = { pose, strength: 100, phase: (100 * i) / count };
        const { chest, limbs } = solvePose(joints, p, lib.sample(p));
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
      stats[pose] = [elbow, wrist];
    }
    return stats;
  });
  assert.equal(Object.keys(steps).length, 9);
  for (const [name, [elbow, wrist]] of Object.entries(steps)) {
    // In the standard pattern the upper arm is about 132 units long.
    assert.ok(elbow < 20 && wrist < 20, name + " jumped " + [elbow, wrist]);
  }
  console.log("Peak joint displacement per 1/60 s", steps);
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
  await change("mouthSmile", 63);
  await p.selectOption("#expression", "half");
  await change("faceWeight", 71);
  await change("phase", 32.5);
  await p.click('[data-angle="45"]');
  const before = await image();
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
