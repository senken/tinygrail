// Run against the lab in an isolated browser profile. Probe intersections
// on the actual visible triangles after each pose, including the hands.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const site = new URL(process.argv[2] ?? "http://127.0.0.1:4178/").origin + "/gene/study/";

// All body and garment parts share the same local pattern frame.
// Broad phase: 6 cm spatial grid. Narrow phase: edges of both triangles.
async function contacts(layers = false) {
  const T = await import("three");
  const { coverage } = await import("/gene/study/coverage.js");
  const undo = coverage(window.demo)();
  try {
    const parts = (name) => window.demo.getObjectByName(name);
    const lines = new T.Ray(),
      point = new T.Vector3();
    function hits(a, b) {
      for (let i = 0; i < 3; i++) {
        const u = a[i],
          v = a[(i + 1) % 3];
        lines.origin.copy(u);
        lines.direction.subVectors(v, u);
        const len = lines.direction.length();
        if (len <= 1e-7) continue;
        lines.direction.divideScalar(len);
        if (lines.intersectTriangle(...b, false, point) && point.distanceTo(u) < len) return true;
      }
      return false;
    }
    const hash = new Map();
    const key = (v) => Math.floor(v / 0.06);
    function triangles(mesh, apply) {
      if (!mesh?.visible) return;
      const p = mesh.geometry.attributes.position,
        idx = mesh.geometry.index.array;
      const pts = Array.from({ length: p.count }, (_, i) =>
        new T.Vector3().fromBufferAttribute(p, i)
      );
      for (let i = 0; i < idx.length; i += 3) {
        const tri = [pts[idx[i]], pts[idx[i + 1]], pts[idx[i + 2]]];
        const box = new T.Box3().setFromPoints(tri);
        for (let x = key(box.min.x); x <= key(box.max.x); x++)
          for (let y = key(box.min.y); y <= key(box.max.y); y++)
            for (let z = key(box.min.z); z <= key(box.max.z); z++)
              apply(x * 100000 + y * 100 + z, tri, box);
      }
    }
    for (const name of layers ? ["Skirt"] : ["VRoidBody", "VRoidFeet", "VRoidHands"]) {
      triangles(parts(name), (k, t, b) => {
        if (!hash.has(k)) hash.set(k, []);
        hash.get(k).push({ t, b, name });
      });
    }
    const result = {};
    for (const name of layers
      ? ["Apron"]
      : ["Bodice", "Skirt", "Lining", "Sleeves", "ShoesAndSocks", "Apron", "Sash"]) {
      triangles(parts(name), (k, t, b) => {
        for (const other of hash.get(k) ?? []) {
          if (b.intersectsBox(other.b) && (hits(t, other.t) || hits(other.t, t))) {
            const tag = name + "-" + other.name;
            (result[tag] ??= new Set()).add(other.t);
          }
        }
      });
    }
    return Object.fromEntries(
      Object.entries(result).map(([name, all]) => {
        const t = [...all].flat(),
          b = new T.Box3().setFromPoints(t);
        return [
          name,
          [all.size, Math.round(1094 - 500 * b.max.y), Math.round(1094 - 500 * b.min.y)],
        ];
      })
    );
  } finally {
    undo();
  }
}
async function verify(p) {
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (e) => {
    if (e.type() === "error") errors.push(e.text());
  });
  await exposeModel(p);
  const ready = () => p.waitForSelector("#saveStep:enabled");
  const change = (id, n) =>
    p.locator("#" + id).evaluate((e, n) => {
      e.value = n;
      e.dispatchEvent(new Event("input", { bubbles: true }));
    }, n);
  const counts = async () => (await p.innerText("#maskParts")).match(/\d+/g).map(Number);
  const image = () => p.locator("#actor").evaluate((e) => e.toDataURL());
  const select = (s) => p.selectOption("#style", s);
  const results = [];
  const check = async (tag) => {
    const hits = await p.evaluate(contacts);
    if (Object.keys(hits).length) results.push({ tag, hits });
  };
  const outfit = async () => {
    await p.goto(site + "outfit.html");
    await ready();
  };
  await outfit();
  const initial = await image(),
    base = await counts();
  await select("summer");
  const short = await counts();
  assert.ok(short[1] > 0 && short[1] < base[1] && short[2] > 0 && short[2] < base[2]);
  assert.equal(short[0], base[0]);
  assert.equal(short[3], base[3]);
  await change("length", 118);
  assert.ok((await counts())[2] > short[2]);
  await change("length", 100);
  await p.uncheck("#longSleeves");
  assert.equal((await counts())[1], 0);
  await p.check("#longSleeves");
  const styled = await image();
  await p.click("#maskView");
  assert.ok((await image()) !== styled);
  await p.click("#maskView");
  assert.ok((await image()) === styled);
  await select("whale");
  assert.ok((await image()) === initial);
  assert.deepEqual(await counts(), base);
  console.log("Body, sleeves, skirt, socks", base, short);
  for (const style of ["sailor", "evening", "whale", "summer"]) {
    await select(style);
    await check(style);
    await change("flare", 115);
    await check(style + " wide");
    if (!["whale", "summer"].includes(style)) continue;
    await select(style);
    const expected = await counts();
    await p.click("#maskView");
    await p.click("#applyStep");
    await p.waitForURL(site + "action.html");
    await ready();
    if (process.argv[3]) await p.selectOption("#skinning", process.argv[3]);
    assert.deepEqual(await counts(), expected);
    assert.equal(await p.getAttribute("#maskView", "aria-pressed"), "false");
    for (const pose of ["open", "hello", "tilt"]) {
      await p.selectOption("#pose", pose);
      for (const phase of [0, 10, 20, 30, 40, 50]) {
        await change("phase", phase);
        assert.deepEqual(await counts(), expected);
        await check([style, pose, phase].join(" "));
      }
    }
    // Same coverage and contact test on migrated poses, source VMDs and
    // cycles. Sample after applying the actual outfit through step 5.
    const choices = await p.locator("[data-clip]").all();
    assert.equal(choices.length, 18);
    assert.equal(await p.innerText("#motionError"), "");
    for (const [i, b] of choices.entries()) {
      await b.click();
      const name = await p.inputValue("#pose");
      const phases = i < 6 ? [50] : [0, 15, 30, 50, 70, 85, 100];
      // The rising and returning hand passes the opposite cuff in under 0.1 s.
      if (name === "难过") phases.push(2, 27.8, 28);
      if (name === "思考") phases.push(1.5, 3);
      for (const phase of phases) {
        await change("phase", phase);
        await check([style, name, phase].join(" "));
      }
    }
    console.log(style, "95 Gene pose and motion samples");
    await outfit();
    assert.equal(await p.inputValue("#style"), style);
    assert.deepEqual(await counts(), expected);
  }
  for (const shape of ["petite", "long", "broad"]) {
    await p.goto(site + "body.html");
    await ready();
    await p.selectOption("#shape", shape);
    await p.click("#saveStep");
    await ready();
    assert.match(await p.innerText("#saveState"), /本机已保存/);
    await outfit();
    for (const style of ["whale", "summer"]) {
      await select(style);
      await check(shape + " " + style);
    }
  }
  console.log("Contacts", JSON.stringify(results));
  assert.deepEqual(errors, []);
  assert.equal(results.length, 0);
}
async function exposeModel(p) {
  await p.route("**/character-model.js", (r) =>
    r.fulfill({
      contentType: "application/javascript",
      body: `
    export * from "./character-model.js?impl";
    import {viewer as create} from "./character-model.js?impl";
    export function viewer(...args) {
      const v=create(...args);
      return {...v, mount(root,...args){window.demo=root;return v.mount(root,...args)}}
    }`,
    })
  );
}
module.exports = { contacts, exposeModel };
if (require.main === module)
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
