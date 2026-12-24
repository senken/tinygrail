// Run against the local lab with Playwright. Inspect the rendered buffers
// without adding globals to the editor or opening the user's workspace.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");

async function verify(p) {
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.route("**/contour.js", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      body:
        (await response.text()) +
        "\nwindow.readSkin=()=>parts.filter(p=>p.face||p.scalp).map(p=>p.mesh.geometry);",
    });
  });
  await p.goto("http://127.0.0.1:4178/contour.html");
  await p.waitForSelector("#saveStep:enabled");
  const band = async () => (await p.innerText("#sideMetric")).match(/[\d.]+/g).map(Number);
  const [forehead, back] = await band();
  assert.ok(forehead < 3 && back < 4);
  assert.ok(parseFloat((await p.innerText("#metric")).split("→")[1]) < 4);
  // Independently intersect the rendered triangles in both directions.
  // A change in successive tangent turns measures abrupt curvature changes.
  const jaw = () =>
    p.evaluate(() => {
      const g = window.readSkin()[0],
        pos = g.attributes.position,
        index = g.index.array;
      const directions = Array.from(
        { length: 10 },
        (_, j) => ((45 + j * 5) * Math.PI) / 180
      ).flatMap((a) => [1, -1].map((sign) => [sign * Math.cos(a), Math.sin(a)]));
      const rows = Array.from({ length: 77 }, () => directions.map(() => -Infinity));
      for (let i = 0; i < index.length; i++) {
        const a = index[i],
          b = index[i % 3 === 2 ? i - 2 : i + 1];
        const lo = 226 - pos.getY(a),
          hi = 226 - pos.getY(b);
        for (let y = Math.max(315, Math.ceil(lo)); y < hi && y <= 391; y++) {
          const t = (y - lo) / (hi - lo);
          const x = pos.getX(a) * (1 - t) + pos.getX(b) * t;
          const z = pos.getZ(a) * (1 - t) + pos.getZ(b) * t;
          const r = rows[y - 315];
          directions.forEach(([c, s], k) => {
            r[k] = Math.max(r[k], x * c + z * s);
          });
        }
      }
      return directions.map((_, k) => {
        const angle = (i) => Math.atan((rows[i][k] - rows[i - 4][k]) / 4);
        let total = 0;
        for (let i = 12; i < rows.length; i++)
          total += Math.abs(angle(i) - 2 * angle(i - 4) + angle(i - 8));
        return (total * 180) / Math.PI / (rows.length - 12);
      });
    });
  const jawError = async () =>
    (await p.innerText("#jawMetric")).match(/[0-9.]+(?= px)/g).map(Number);
  const read = () =>
    p.evaluate(async () => {
      const { Vector3 } = await import("three");
      let count = 0,
        maxAngle = 0,
        central = 0;
      const face = window.readSkin()[0].attributes.position.array;
      window.initial ??= face.slice();
      let delta = 0;
      for (let i = 0; i < face.length; i++)
        delta = Math.max(delta, Math.abs(face[i] - window.initial[i]));
      for (const g of window.readSkin()) {
        const { position, normal, uv } = g.attributes;
        if (
          ![position, normal, uv].every(
            (a) => a.count === position.count && a.array.every(Number.isFinite)
          )
        )
          throw Error("invalid surface");
        const edges = new Map(),
          tri = g.index.array;
        count += tri.length / 3;
        for (let i = 0; i < tri.length; i += 3) {
          const [a, b, c] = Array.from(tri.subarray(i, i + 3), (j) =>
            new Vector3().fromBufferAttribute(position, j)
          );
          const n = b.sub(a).cross(c.sub(a)).normalize();
          if (!n.lengthSq()) throw Error("collapsed triangle");
          for (let j = 0; j < 3; j++) {
            const u = tri[i + j],
              v = tri[i + ((j + 1) % 3)];
            const key = Math.min(u, v) * position.count + Math.max(u, v);
            if (edges.has(key)) {
              const angle = (edges.get(key).angleTo(n) * 180) / Math.PI;
              maxAngle = Math.max(maxAngle, angle);
              if (Math.abs(position.getX(u)) < 28 && position.getZ(u) > 110)
                central = Math.max(central, angle);
            } else edges.set(key, n);
          }
        }
      }
      return { count, maxAngle, central, delta };
    });
  const check = async () => {
    const stats = await read();
    assert.ok(
      stats.count > 20000 && stats.maxAngle < 90 && stats.central < 30,
      JSON.stringify(stats)
    );
    return stats.delta;
  };
  console.log({ forehead, back, ...(await read()) });
  assert.equal(await check(), 0);
  // Evaluate the anatomical features separately from unwanted ripples.
  // Compare vertex positions at identical X/Y, not texture or shading.
  const lip = p.locator("#lipRelief");
  const lipStats = () =>
    p.evaluate(() => {
      const pos = window.readSkin()[0].attributes.position;
      let upper = -Infinity,
        seam = Infinity,
        lower = -Infinity,
        groove = Infinity,
        corner = 0,
        other = 0,
        drift = 0,
        line;
      for (let i = 0; i < pos.count; i++) {
        const x = Math.abs(pos.getX(i)),
          y = 226 - pos.getY(i);
        const dz = window.initial[3 * i + 2] - pos.getZ(i);
        drift = Math.max(
          drift,
          Math.abs(window.initial[3 * i] - pos.getX(i)),
          Math.abs(window.initial[3 * i + 1] - pos.getY(i))
        );
        if (x > 23 || y < 316 || y > 362 || pos.getZ(i) < 110)
          other = Math.max(other, Math.abs(dz));
        if (x > 15 && x < 20) corner = Math.max(corner, Math.abs(dz));
        if (x > 0.01 || pos.getZ(i) < 130) continue;
        if (y > 328 && y < 336) upper = Math.max(upper, dz);
        if (y >= 336 && y < 342 && dz < seam) {
          seam = dz;
          line = y;
        }
        if (y >= 342 && y < 349) lower = Math.max(lower, dz);
        if (y >= 349 && y < 358) groove = Math.min(groove, dz);
      }
      return { upper, seam, lower, groove, line, other, corner, drift };
    });
  const detailed = await jawError();
  await lip.press("End");
  await check();
  await lip.press("Home");
  const shape = await lipStats();
  console.log({ detailed, shape });
  assert.ok(shape.upper > 0.6 && shape.lower > 0.8 && shape.seam < -0.65 && shape.groove < -0.15);
  assert.ok(Math.abs(shape.line - 339) < 1.5 && shape.corner < 0.6);
  assert.equal(shape.other, 0);
  assert.equal(shape.drift, 0);
  // With lip relief off, retain the original full-band fairness test.
  const after = await jaw(),
    fitError = await jawError();
  await p.locator("#curvature").press("Home");
  const before = await jaw(),
    baseError = await jawError();
  console.log({ baseError, fitError, before, after });
  assert.equal(fitError.length, 2);
  assert.equal(detailed[0], fitError[0]);
  assert.ok(detailed[1] < fitError[1] + 0.2);
  assert.ok(fitError[0] < baseError[0] * 0.8 && fitError[1] < baseError[1] * 0.6);
  assert.ok(after.every((v, i) => v < before[i]));
  assert.deepEqual(await band(), [forehead, back]);
  // Measure the curvature blend against the initial mesh with the
  // same relief, so only one displacement field changes at a time.
  await lip.evaluate((el) => {
    el.value = el.defaultValue;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const fullDelta = await check();
  assert.ok(fullDelta > 5 && fullDelta < 12);
  await p.locator("#curvature").evaluate((el) => {
    el.value = 50;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  assert.ok(Math.abs((await check()) - fullDelta / 2) < 0.001);
  await p.click("#defaults");
  assert.equal(await check(), 0);
  await p.evaluate(() => (document.getElementById("sections").open = true));
  for (const [mouth, chin, depth, round] of [
    [100, 100, 7, 100],
    [-100, -100, -7, 0],
    [-100, 100, 7, 100],
    [100, -100, -7, 100],
    [1, -1, 0, 70],
  ]) {
    await p.evaluate(
      (values) => {
        for (const [id, x] of Object.entries(values)) document.getElementById(id).value = x;
        document.getElementById("mouth").dispatchEvent(new Event("input", { bubbles: true }));
      },
      { mouth, chin, depth, round }
    );
    await p.waitForFunction(() => document.getElementById("fitState").textContent === "已拟合");
    const delta = await check();
    assert.ok(mouth === 1 ? delta > 0 && delta < 0.3 : delta > 4);
  }
  await p.click("#defaults");
  assert.equal(await check(), 0);
  await p.check("#holdout");
  assert.equal(await p.isDisabled("#mouth"), true);
  assert.equal(await p.isDisabled("#curvature"), true);
  await p.uncheck("#holdout");
  await p.uncheck("#surface");
  await p.check("#surface");
  assert.equal(await check(), 0);
  await p.locator("#inset").press("End");
  assert.ok((await band())[0] > forehead + 4);
  await lip.press("ArrowLeft");
  await p.locator("#curvature").press("ArrowLeft");
  await p.click("#saveStep");
  await p.waitForSelector("#saveStep:enabled");
  await p.reload();
  await p.waitForSelector("#saveStep:enabled");
  assert.equal(await p.inputValue("#curvature"), "99");
  assert.equal(await lip.inputValue(), "84");
  assert.deepEqual(errors, []);
}
(async () => {
  const browser = await chromium.launch({ channel: process.env.HEAD_BROWSER || "msedge" });
  try {
    await verify(await browser.newPage());
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
