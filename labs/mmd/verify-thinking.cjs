// Contact regression on the rendered vertices, independent of the IK targets.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { contacts, exposeModel } = require("./verify-outfit.cjs");
const site = new URL(process.argv[2] ?? "http://127.0.0.1:4178/").origin + "/gene/study/";

async function measure(short) {
  const T = await import("three");
  const { height, scale } = await import("/gene/study/neck.js");
  const frame = new T.Matrix4().makeScale(scale, scale, scale).setPosition(0, height(1094), 0);
  const inverse = frame.invert().multiply(demo.matrixWorld.clone().invert());
  function vertices(name, keep) {
    const mesh = demo.getObjectByName(name);
    const matrix = inverse.clone().multiply(mesh.matrixWorld);
    const pos = mesh.geometry.attributes.position;
    const list = [];
    for (let i = 0; i < pos.count; i++) {
      const point = new T.Vector3().fromBufferAttribute(pos, i).applyMatrix4(matrix);
      if (keep(point, i)) list.push(point);
    }
    return list;
  }
  const jaw = vertices("Face", (v) => v.y < 880);
  const elbow = vertices(
    short ? "VRoidBody" : "Sleeves",
    (v, i) => window.armSide[i] > 0.16 && v.y < 740 && v.y > 600
  );
  const raised = vertices("VRoidHands", (_, i) => window.handSide[i] > 0);
  const lower = vertices("VRoidHands", (_, i) => window.handSide[i] < 0);
  function distance(hand, surface) {
    let best = Infinity;
    for (const h of hand) for (const v of surface) best = Math.min(best, h.distanceToSquared(v));
    return +Math.sqrt(best).toFixed(2);
  }
  return [distance(raised, jaw), distance(lower, elbow)];
}
async function check(browser, short) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await exposeModel(page);
  const ready = () => page.waitForSelector("#saveStep:enabled");
  if (short) {
    await page.goto(site + "outfit.html");
    await ready();
    await page.selectOption("#style", "summer");
    await page.click("#applyStep");
    await page.waitForURL("**/action.html");
  } else await page.goto(site + "action.html");
  await ready();
  // Classify by bind side before the hands cross the body's midline.
  await page.evaluate((short) => {
    function xs(name) {
      const pos = demo.getObjectByName(name).geometry.attributes.position;
      return Array.from({ length: pos.count }, (_, i) => pos.getX(i));
    }
    window.armSide = xs(short ? "VRoidBody" : "Sleeves");
    window.handSide = xs("VRoidHands");
  }, short);
  await page.click('[data-clip="思考"]');
  const seek = (phase) =>
    page.locator("#phase").evaluate((e, n) => {
      e.value = n;
      e.dispatchEvent(new Event("input", { bubbles: true }));
    }, phase);
  await seek(25);
  const toggle = page.locator("#contactIK");
  assert.ok(await toggle.isChecked());
  await toggle.uncheck();
  await seek(25);
  const before = await page.evaluate(measure, short);
  await toggle.check();
  const samples = [];
  for (const k of [5, 6, 7, 10, 25, 35, 45, 50, 60, 75, 90, 100]) {
    await seek(k);
    assert.deepEqual(await page.evaluate(contacts), {}, "clipping at " + k);
    if (k < 7) continue;
    const gaps = await page.evaluate(measure, short);
    assert.ok(
      gaps.every((n) => n > 1 && n < 6),
      "jaw/elbow at " + k + ": " + gaps
    );
    samples.push(gaps);
  }
  await seek(25);
  const after = await page.evaluate(measure, short);
  assert.deepEqual(after, samples[2]);
  assert.ok(after.every((n, i) => n < before[i]));
  console.log(short ? "summer" : "whale", { before, after, samples });
  if (!short) {
    await toggle.uncheck();
    await page.click("#saveStep");
    await ready();
    await page.reload();
    await ready();
    assert.equal(await page.inputValue("#pose"), "思考");
    assert.ok(!(await toggle.isChecked()));
    await page.selectOption("#pose", "挥手");
    assert.ok(await toggle.isDisabled());
  }
  assert.deepEqual(errors, []);
  await page.close();
}
(async () => {
  const browser = await chromium.launch({ channel: process.env.HAIR_BROWSER ?? "msedge" });
  try {
    for (const short of [false, true]) await check(browser, short);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
