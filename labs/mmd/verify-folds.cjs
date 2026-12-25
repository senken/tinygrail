// Run in an isolated profile against the stock 30 second dance. The
// narrow phase works on rendered triangles, independent of the solver's
// particle grid. Skip topological neighbours, including the UV seam.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { contacts } = require("./verify-outfit.cjs");
async function inspect(p) {
  await p.route("**/mocap.js", async (r) => {
    const response = await r.fetch();
    const body = (await response.text())
      .replace("view.mount(root", "window.demo=root;view.mount(root")
      .replace(
        "function seek(t, step = false)",
        "window.sampleFrame=i=>model.draw(fit.sample(i/data.fps),0,true,data.fps,false);function seek(t, step = false)"
      );
    await r.fulfill({ response, body });
  });
  await p.goto(new URL("/gene/study/mocap.html", process.argv[2] ?? "http://127.0.0.1:4178").href);
  await p.waitForFunction(() => document.getElementById("status").textContent.includes("已就绪"));
  if (process.argv.includes("--max")) {
    await p.evaluate(() => {
      for (const id of ["hairSwing", "clothSwing", "hairSpread", "hemWave"]) {
        const e = document.getElementById(id);
        e.value = e.max;
      }
    });
  }
  await p.evaluate(async () => {
    const T = await import("three");
    const g = window.demo.getObjectByName("Skirt").geometry,
      p = g.attributes.position,
      idx = g.index.array;
    const pts = Array.from({ length: p.count }, () => new T.Vector3()),
      tris = [],
      ray = new T.Ray(),
      hit = new T.Vector3();
    for (let i = 0; i < idx.length; i += 3) {
      let a = [idx[i], idx[i + 1], idx[i + 2]];
      tris.push({
        id: i / 3,
        points: a.map((i) => pts[i]),
        box: new T.Box3(),
        ids: a.map((i) => (i % 181 === 180 ? i - 180 : i)),
        previous: -1,
      });
    }
    function test(a, b) {
      for (let i = 0; i < 3; i++) {
        ray.origin.copy(a[i]);
        ray.direction.subVectors(a[(i + 1) % 3], a[i]);
        const l = ray.direction.length();
        ray.direction.normalize();
        if (ray.intersectTriangle(...b, false, hit) && hit.distanceTo(ray.origin) < l - 1e-7)
          return true;
      }
      return false;
    }
    window.inters = () => {
      let n = 0;
      pts.forEach((v, i) => v.fromBufferAttribute(p, i));
      let map = new Map();
      for (let t of tris) {
        let box = t.box.setFromPoints(t.points);
        t.previous = -1;
        for (let x = Math.floor(box.min.x * 35); x <= box.max.x * 35; x++)
          for (let y = Math.floor(box.min.y * 35); y <= box.max.y * 35; y++)
            for (let z = Math.floor(box.min.z * 35); z <= box.max.z * 35; z++) {
              let k = x * 65536 + y * 256 + z,
                l = map.get(k);
              if (!l) {
                map.set(k, [t]);
                continue;
              }
              for (let u of l) {
                if (u.previous === t.id || !box.intersectsBox(u.box)) continue;
                u.previous = t.id;
                if (t.ids.some((i) => u.ids.includes(i))) continue;
                if (test(t.points, u.points) || test(u.points, t.points)) n++;
              }
              l.push(t);
            }
      }
      return n;
    };
  });
  let failures = [],
    samples = 0;
  const check = async (i) => {
    const intersections = await p.evaluate((i) => {
      window.sampleFrame(i);
      return window.inters();
    }, i);
    if (intersections) failures.push({ frame: i, intersections });
    if (i % 10 !== 9 && (i < 100 || (i > 142 && i < 160) || i > 204)) return;
    samples++;
    for (const layers of [false, true]) {
      const hit = await p.evaluate(contacts, layers);
      for (const [pair, details] of Object.entries(hit))
        if (/^(Lining|Skirt|Apron)-(VRoidBody|VRoidFeet|Skirt)$/.test(pair))
          failures.push({ frame: i, pair, details });
    }
  };
  for (let i = 0; i < 750; i++) await check(i);
  console.log(
    "Skirt self intersection frames",
    750,
    "body and apron samples",
    samples,
    "failures",
    failures.length,
    failures.slice(0, 10)
  );
  assert.equal(failures.length, 0);
}
(async () => {
  const browser = await chromium.launch({ channel: "msedge" });
  try {
    await inspect(await browser.newPage());
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
