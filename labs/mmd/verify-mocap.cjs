// Usage: node verify-mocap.cjs [lab origin] [optional short uncropped test video] [--hd]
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
      body: (await response.text()).replace("view.mount(root", "window.actor=root;view.mount(root"),
    });
  });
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
    await seek(1.24);
    assert.doesNotMatch(await p.innerText("#handStatus"), /扶腰/);
    await seek(10.8);
    assert.match(await p.innerText("#handStatus"), /左手 · 扶腰推断/);
  };
  await checkWaist();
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
  await p.click("#store");
  await p.waitForFunction(() => document.querySelector("#saved").options.length === 2);
  await p.click('[data-swing="100,100"]');
  await p.selectOption("#saved", { index: 1 });
  await p.waitForFunction(
    () => document.querySelector("#detect").disabled && !document.querySelector("#play").disabled
  );
  assert.equal(await p.inputValue("#hairSwing"), "155");
  assert.equal(await p.inputValue("#clothSwing"), "215");
  assert.ok((await change(14.4)) === mid);
  const [out] = await Promise.all([p.waitForEvent("download"), p.click("#export")]);
  const path = await out.path();
  const data = JSON.parse(await require("fs/promises").readFile(path, "utf8"));
  assert.equal(data.settings.hairSwing, 1.55);
  assert.equal(data.settings.clothSwing, 2.15);
  assert.equal(data.data.frames.length, 750);
  assert.equal(data.data.duration, 30);
  assert.equal(data.settings.contact, true);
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
      const b = await fingers(),
        joints = anchors({});
      const options = { smoothing: 0.58, depth: 0.82, lock: true, travel: true, fast: true };
      const { shoePoints } = await import("/gene/study/mocap-support.js");
      const { massCenter } = await import("/gene/study/mocap-ik.js");
      const track = fitCapture(raw, {}, b, options);
      const baseline = fitCapture(raw, {}, b, { ...options, roll: false, joint: false });
      const phases = new Set();
      const count = (t) => t.frames.filter((f) => f.matched.some(Boolean)).length;
      const measured = count(track);
      const initial = count(fitCapture(original, {}, b, options));
      if (detail.ok && measured <= initial) throw Error("no gain in hand coverage");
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
        before: metrics(baseline),
        after: metrics(track),
      };
    }, clip);
    console.log(stats);
    assert.equal(stats.phases, 5);
    assert.ok(stats.after.n > 200 && stats.before.n === stats.after.n);
    for (const key of ["slip", "accel", "pelvis"])
      assert.ok(stats.after[key] < stats.before[key], key);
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
