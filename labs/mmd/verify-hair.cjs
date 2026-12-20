// Local optical regression checks for the running contour lab.
// Requires Playwright and a WebGL 2 browser. No data leaves localhost.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
async function verify(p) {
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  // Observe the real renderer buffers in this test page only. No production
  // hooks or fixture meshes; both modes import the same implementation.
  await p.route("**/strand-fit.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: [
        'import * as fit from "./strand-fit.js?implementation";',
        "export function optimize(model,image,canvas,progress,...rest){",
        "window.testRounds=[];",
        "return fit.optimize(model,image,canvas,result=>{window.testRounds[result.round]=result;progress(result)},...rest)}",
        "export function capture(...args){return window.testHair=fit.capture(...args)}",
      ].join("\n"),
    })
  );
  const checkPattern = async (round) => {
    const metrics = await p.evaluate((round) => {
      const { locks, rigs, baseline } = window.testHair;
      const result = window.testRounds?.[round];
      let rows = 0,
        width = 0,
        plane = 0,
        root = 0;
      for (const [i, lock] of locks.entries()) {
        const p = lock.mesh.geometry.attributes.position.array,
          b = baseline[i],
          rig = rigs[i];
        const angle = rig.a + rig.yaw * (result?.coeffs[i][6] ?? 0);
        // Searching the meridian rotates the root section about its centre.
        for (let k = 18; k < 21; k++) root = Math.max(root, Math.abs(p[k] - b[k]));
        for (const [j, point] of rig.points.entries()) {
          rows++;
          const k = j * 39,
            m = k + 18;
          const span = Math.hypot(p[k + 36] - p[k], p[k + 37] - p[k + 1], p[k + 38] - p[k + 2]);
          width = Math.max(width, Math.abs(span - 2 * point.w));
          plane = Math.max(
            plane,
            Math.abs(p[m + 1] - b[m + 1]),
            Math.abs(
              (p[m] - p[18]) * Math.cos(angle) -
                (p[m + 2] - p[20]) * Math.sin(angle) -
                (point.across - rig.points[0].across)
            )
          );
        }
      }
      return { count: locks.length, rows, width, plane, root, intrusion: result?.intrusion };
    }, round);
    if (round != null) assert.equal(metrics.intrusion, 0);
    assert.equal(metrics.count, 40);
    assert.equal(metrics.root, 0);
    assert.ok(metrics.width < 0.0001 && metrics.plane < 0.0001, JSON.stringify(metrics));
    return metrics;
  };
  // Use the rendered strip buffers. Measure in local units to exclude
  // group scaling and calculate the actual tangent, including root lean.
  const checkStrips = async () => {
    const metrics = await p.evaluate(() => {
      const { locks, rigs } = window.testHair;
      const spans = [],
        yaw = [];
      let shear = 0,
        turn = 0,
        flips = 0,
        count = 0;
      for (const [i, lock] of locks.entries()) {
        if (!lock.mesh.userData.paint.userData.flatAtlas)
          throw Error("Missing straight texture " + i);
        count++;
        const geo = lock.mesh.geometry,
          { uv, position: p } = geo.attributes,
          tri = geo.index.array;
        const vec = (j, k) => [p.getX(k) - p.getX(j), p.getY(k) - p.getY(j), p.getZ(k) - p.getZ(j)];
        const dot = (u, v) => u.reduce((s, a, k) => s + a * v[k], 0);
        const unit = (v) => v.map((x) => x / Math.hypot(...v));
        const normals = [];
        let sign;
        for (let j = 0; j < tri.length; j += 3) {
          const a = tri[j],
            b = tri[j + 1],
            c = tri[j + 2];
          const det =
            (uv.getX(b) - uv.getX(a)) * (uv.getY(c) - uv.getY(a)) -
            (uv.getY(b) - uv.getY(a)) * (uv.getX(c) - uv.getX(a));
          sign ??= Math.sign(det);
          if (!(sign * det > 0)) throw Error("Degenerate or reversed UV on " + rigs[i].title);
          const [x, y, z] = vec(a, b),
            [u, v, w] = vec(a, c);
          const normal = unit([y * w - z * v, z * u - x * w, x * v - y * u]);
          normals.push(normal);
          // Compare corresponding triangles one longitudinal step apart.
          if (normals.length > 24) {
            const cosine = dot(normal, normals[normals.length - 25]);
            if (!(cosine > 0)) flips++;
            if (lock.label === 1)
              turn = Math.max(turn, (Math.acos(Math.min(1, cosine)) * 180) / Math.PI);
          }
        }
        let width = 0,
          n = 0;
        for (let row = 0; row < lock.rows; row++) {
          const mid = 13 * row + 6,
            h = 226 - p.getY(mid);
          const tangent = vec(row ? mid - 13 : mid, row < lock.rows - 1 ? mid + 13 : mid);
          const across = vec(mid - 6, mid + 6);
          shear = Math.max(shear, Math.abs(dot(unit(tangent), unit(across))));
          if (h >= 120 && h <= 240) {
            width += Math.abs(across[2]);
            n++;
          }
        }
        if (lock.label === 1) {
          spans[lock.id] = width / n;
          yaw[lock.id] = Math.round((rigs[i].a * 180) / Math.PI);
        }
      }
      return { spans, yaw, count, flips, turn, shear };
    });
    assert.equal(metrics.count, 40);
    assert.deepEqual(metrics.yaw, [-27, -19, 27]);
    assert.equal(metrics.flips, 0);
    assert.ok(metrics.turn < 10 && metrics.shear < 0.0002, JSON.stringify(metrics));
    assert.ok(
      metrics.spans.every((v) => v > 10),
      JSON.stringify(metrics.spans)
    );
    return metrics;
  };
  await p.goto("http://127.0.0.1:4178/contour.html");
  await p.waitForFunction(() => document.getElementById("hairInfo").textContent.includes("°"));
  const matches = await p.evaluate(async () => {
    const img = new Image();
    img.src = "gene/study/whale-hair-six.png";
    await img.decode();
    const expected = document.createElement("canvas");
    expected.width = expected.height = 512;
    const ctx = expected.getContext("2d", { willReadFrequently: true });
    const ref = document.getElementById("hairRef").getContext("2d");
    let n = 0;
    for (const shot of document.querySelectorAll("[data-shot]")) {
      shot.click();
      const yaw = document.getElementById("hairAngle");
      for (const [angle, index] of [
        [0, 0],
        [45, 1],
        [90, 2],
        [-45, 3],
        [-90, 4],
        [180, 5],
        [-179, 5],
        [171, 5],
        [-72, 4],
        [39, 1],
        [-25, 3],
        [12, 0],
      ]) {
        yaw.value = angle;
        yaw.dispatchEvent(new Event("input", { bubbles: true }));
        ctx.drawImage(
          img,
          (index % 3) * 512,
          Math.floor(index / 3) * 512,
          512,
          512,
          0,
          0,
          512,
          512
        );
        const src = ctx.getImageData(0, 0, 512, 512).data,
          dst = ref.getImageData(0, 0, 512, 512).data;
        if (!src.every((v, j) => dst[j] === v))
          throw Error(shot.dataset.shot + " " + angle + "° reference mismatch");
        n++;
      }
    }
    return n;
  });
  assert.equal(matches, 60);
  await p.click("#reset");
  await p.waitForFunction(() => document.getElementById("bodyInfo").textContent.includes("Gene"));
  const render = () => p.locator("#hairCanvas").evaluate((c) => c.toDataURL());
  const initial = await render();
  await p.click("#matchHair");
  assert.ok(initial !== (await render()));
  await p.click("#matchHair");
  assert.ok(initial === (await render()));
  assert.equal(await p.inputValue("#hairMethod"), "radial");
  assert.equal(await p.locator("#lockSelect option").count(), 41);
  assert.ok(!(await p.isVisible("#fork")));
  await p.click("#zones");
  assert.ok(initial !== (await render()));
  await p.click("#zones");
  await p.selectOption("#lockSelect", "2");
  const marked = await render();
  await p.click("#solo");
  assert.ok(marked !== (await render()));
  await p.selectOption("#lockSelect", "all");
  assert.ok(initial === (await render()));
  for (const method of ["split", "flat", "curved", "solid", "layered", "radial"])
    await p.selectOption("#hairMethod", method);
  assert.ok(initial === (await render()));
  for (const [id, value] of [
    ["twist", -150],
    ["turns", 3],
    ["hairLength", 70],
    ["hairBend", 125],
    ["twist", 0],
  ]) {
    await p.locator("#" + id).evaluate((el, v) => {
      el.value = v;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, value);
    await checkPattern();
  }
  assert.ok(
    await p.evaluate(() => window.testHair.rigs.every((r) => r.points.every((p) => p.spin === 0)))
  );
  await p.click("#reset");
  assert.ok(initial === (await render()));
  for (const hold of [false, true]) {
    await p.locator("#strandHold").setChecked(hold);
    await p.click("#strandRun");
    await p.waitForFunction(
      () => document.querySelectorAll("#strandRounds button").length === 7,
      null,
      { timeout: 90000 }
    );
    for (let i = 0; i <= 6; i++) {
      const b = p.locator("#strandRounds button").nth(i);
      await b.click();
      // Recount the visible mask entirely on CPU. Exclude grey ignored areas.
      const percent = await p.evaluate((hold) => {
        let edges = 0;
        const scores = Array.from(document.querySelectorAll("#strandViews canvas"), (el, view) => {
          const d = el.getContext("2d").getImageData(0, 0, el.width, el.height).data;
          if (view === 2 || view === 4) {
            for (let y = 42; y < 177; y++) {
              let model = 0,
                target = 0;
              for (let x = 0; x < el.width; x++) {
                const red = d[4 * (x + y * el.width)],
                  distance = view === 2 ? x + 1 : el.width - x;
                if (red === 69 || red === 235) model = Math.max(model, distance);
                if (red === 69 || red === 46) target = Math.max(target, distance);
              }
              edges += Math.abs(model - target);
            }
          }
          let both = 0,
            union = 0;
          for (let k = 0; k < d.length; k += 4) {
            if (d[k] === 69) both++;
            if (d[k] === 69 || d[k] === 235 || d[k] === 46) union++;
          }
          return both / union;
        });
        const error = ((edges * 512) / (2 * 135 * 192)).toFixed(2);
        if (!document.getElementById("strandStats").innerText.includes(error + " px"))
          throw Error("Incorrect rear edge error: " + error);
        const train = hold ? scores.filter((v, k) => k !== 1 && k !== 3) : scores;
        return ((100 * train.reduce((a, b) => a + b, 0)) / train.length).toFixed(2);
      }, hold);
      assert.ok((await b.textContent()).includes(percent + "%"));
      const metrics = await checkPattern(i);
      const front = await checkStrips();
      if (i === 6) console.log(metrics, front);
      console.log(i, await p.innerText("#strandStats"));
    }
    assert.match(await p.innerText("#strandStatus"), /1920/);
    const profile = await p.evaluate(() => {
      const { locks } = window.testHair;
      return locks
        .filter((l) => l.kind === "tuft" || (l.kind === "curl" && l.id === 7))
        .map(({ mesh }) => {
          const a = mesh.geometry.attributes.position,
            k = a.count - 7;
          const dy = a.getY(k) - a.getY(6),
            dz = a.getZ(k) - a.getZ(6);
          let bend = 0;
          for (let j = 6; j <= k; j += 13)
            bend = Math.max(
              bend,
              Math.abs((a.getZ(j) - a.getZ(6)) * dy - (a.getY(j) - a.getY(6)) * dz) /
                Math.hypot(dy, dz)
            );
          return { bend, dz };
        });
    });
    assert.equal(profile.length, 3);
    assert.ok(
      profile[0].bend > 25 && profile[1].bend > 25 && profile[2].dz > 100,
      JSON.stringify(profile)
    );
    console.log("Profile", profile);
    await p.click("#fringeOnly");
    await p.click('[data-shot="detail"]');
    await p.click('[data-yaw="90"]');
    const isolated = await render();
    assert.equal(
      await p.evaluate(() => window.testHair.locks.filter((l) => l.mesh.material.visible).length),
      3
    );
    await p.click("#straightUV");
    assert.ok(isolated !== (await render()));
    await p.click("#straightUV");
    assert.ok(isolated === (await render()));
    assert.equal(await p.locator("#strandRounds button").count(), 7);
    await p.selectOption("#lockSelect", "9");
    assert.ok(!(await p.isChecked("#fringeOnly")));
    await p.click("#solo");
    const temple = await render();
    await p.click("#straightUV");
    assert.ok(temple !== (await render()));
    await p.click("#straightUV");
    assert.ok(temple === (await render()));
    await p.selectOption("#lockSelect", "all");
    const expanded = await render();
    const pattern = () => p.locator("#patternView").evaluate((el) => el.toDataURL());
    const radial = await pattern();
    await p.click("#sideProfile");
    assert.ok(radial !== (await pattern()));
    assert.ok(expanded === (await render()));
    await p.click("#sideProfile");
    await p.click("#flatAtlas");
    assert.ok(expanded !== (await render()));
    await p.click("#flatAtlas");
    assert.ok(expanded === (await render()));
    assert.equal(await p.locator("#strandRounds button").count(), 7);
    await p.click("#strandViews button:nth-child(4)");
    assert.equal(await p.inputValue("#hairAngle"), "-45");
  }
  await p.click("#reset");
  assert.ok(!(await p.isVisible("#strandResults")));
  assert.ok(initial === (await render()));
  assert.equal(await p.inputValue("#strandSeparation"), "0");
  assert.equal(await p.inputValue("#bendDirections"), "1.6");
  await p.selectOption("#bendDirections", "0");
  assert.ok(await p.evaluate(() => window.testHair.rigs.every((r) => r.yaw === 0)));
  await p.selectOption("#strandSeparation", "8");
  await p.click("#reset");
  assert.equal(await p.inputValue("#strandSeparation"), "0");
  assert.equal(await p.inputValue("#bendDirections"), "1.6");
  // Reset a running job, then run the previous solver on the same page.
  await p.click("#strandRun");
  await p.selectOption("#hairMethod", "split");
  assert.ok(!(await p.isVisible("#strandResults")));
  assert.ok(!(await p.isVisible("#patternPanel")));
  assert.ok(await p.isVisible("#fork"));
  await p.click("#strandRun");
  await p.waitForFunction(
    () => document.querySelector("#strandStatus").textContent.includes("推荐"),
    null,
    { timeout: 90000 }
  );
  assert.match(await p.innerText("#strandStatus"), /1776/);
  console.log("Free", await p.innerText("#strandStats"));
  await p.click("#gpuRun");
  await p.waitForFunction(() => document.querySelectorAll("#gpuRounds button").length === 7, null, {
    timeout: 90000,
  });
  console.log(await p.innerText("#gpuRounds"));
  await p.click("#reset");
  assert.ok(initial === (await render()));
  await p.goto("http://127.0.0.1:4178/contour.html?shot=hair&yaw=180&zones=1");
  await p.waitForFunction(() => document.getElementById("hairInfo").textContent.includes("180°"));
  assert.ok(await p.isChecked("#zones"));
  assert.equal(await p.inputValue("#hairAngle"), "180");
  await p.goto("http://127.0.0.1:4178/contour.html?lock=9&shot=detail&yaw=45");
  await p.waitForFunction(() => document.getElementById("solo").checked);
  assert.equal(await p.inputValue("#lockSelect"), "9");
  await p.goto("http://127.0.0.1:4178/contour.html?rig=free&yaw=-45");
  await p.waitForFunction(() => document.getElementById("hairInfo").textContent.includes("-45°"));
  assert.equal(await p.inputValue("#hairMethod"), "split");
  assert.deepEqual(errors, []);
}
(async () => {
  const browser = await chromium.launch({ channel: process.env.HAIR_BROWSER || "msedge" });
  try {
    await verify(await browser.newPage());
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
