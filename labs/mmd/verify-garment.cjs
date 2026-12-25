// Check final skinned triangles independently of the arm IK and cloth proxies.
// Use --hd for the alternate capture and --before to measure the disabled solver.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
async function handChecker() {
  const root = window.demo;
  const T = await import("three");
  const ray = new T.Ray(),
    hit = new T.Vector3();
  function mesh(name) {
    const m = root.getObjectByName(name);
    if (!m?.visible) throw Error("Missing visible garment mesh " + name);
    const {
      index,
      attributes: { position: p },
    } = m.geometry;
    const pts = Array.from({ length: p.count }, () => new T.Vector3()),
      tris = [];
    for (let i = 0; i < index.count; i += 3) {
      const k = index.array[i],
        ring = Math.floor((k % (p.count / 2)) / 24);
      tris.push({
        a: pts[k],
        b: pts[index.array[i + 1]],
        c: pts[index.array[i + 2]],
        lo: new T.Vector3(),
        hi: new T.Vector3(),
        side: name === "VRoidHands" ? window.handSides[k] : +(k >= p.count / 2),
        ring,
        name,
      });
    }
    return {
      tris,
      update() {
        for (let i = 0; i < p.count; i++) pts[i].fromBufferAttribute(p, i);
        for (const t of tris) {
          t.lo.copy(t.a).min(t.b).min(t.c);
          t.hi.copy(t.a).max(t.b).max(t.c);
        }
      },
    };
  }
  const hands = mesh("VRoidHands"),
    sleeves = mesh("Sleeves"),
    fabrics = ["Bodice", "Skirt", "Apron", "Sash", "Lining"].map(mesh);
  const parts = [hands, sleeves, ...fabrics];
  function edge(a, b, t) {
    ray.origin.copy(a);
    ray.direction.subVectors(b, a);
    const d = ray.direction.length();
    if (d < 1e-8) return false;
    ray.direction.divideScalar(d);
    return ray.intersectTriangle(t.a, t.b, t.c, false, hit) && hit.distanceTo(a) < d;
  }
  const touches = (s, t) => edge(s.a, s.b, t) || edge(s.a, s.c, t) || edge(s.b, s.c, t);
  const overlaps = (s, t) =>
    s.lo.x <= t.hi.x &&
    s.hi.x >= t.lo.x &&
    s.lo.y <= t.hi.y &&
    s.hi.y >= t.lo.y &&
    s.lo.z <= t.hi.z &&
    s.hi.z >= t.lo.z;
  const cell = (x) => Math.floor(x * 30);
  const boxes = [new T.Box3(), new T.Box3()];
  const cells = new Map();
  function bins(t, put, res) {
    const l = t.lo,
      h = t.hi;
    for (let x = cell(l.x); x <= cell(h.x); x++)
      for (let y = cell(l.y); y <= cell(h.y); y++)
        for (let z = cell(l.z); z <= cell(h.z); z++) {
          let id = x * 65536 + y * 256 + z;
          let list = cells.get(id);
          if (put) {
            if (!list) cells.set(id, (list = []));
            list.push(t);
            continue;
          }
          if (!list) continue;
          for (const u of list) {
            if (u.seen === t || !overlaps(t, u)) continue;
            u.seen = t;
            if (t.name === "Sleeves" && u.name === "Sleeves") continue;
            if (touches(t, u) || touches(u, t)) {
              let k =
                (u.name === "VRoidHands" ? "hand" : "cuff") +
                "-" +
                (t.name === "Sleeves" ? (t.side === u.side ? "own" : "other") : t.name);
              res[k] = true;
            }
          }
        }
  }
  window.checkHands = () => {
    let res = {};
    for (let m of parts) m.update();
    cells.clear();
    for (let box of boxes) box.makeEmpty();
    for (let m of [hands, sleeves])
      for (let t of m.tris) {
        // Long sleeve pattern has 24 vertices per ring. Include the forearm, cuff and lace, excluding the shoulder and upper arm inserts.
        if (m === sleeves && (t.ring < 16 || (t.ring >= 25 && t.ring < 32))) continue;
        t.seen = null;
        boxes[t.side].expandByPoint(t.lo).expandByPoint(t.hi);
        bins(t, true, res);
      }
    for (let m of [sleeves, ...fabrics])
      for (let t of m.tris) {
        if (
          boxes.some(
            (b) =>
              t.lo.x <= b.max.x &&
              t.hi.x >= b.min.x &&
              t.lo.y <= b.max.y &&
              t.hi.y >= b.min.y &&
              t.lo.z <= b.max.z &&
              t.hi.z >= b.min.z
          )
        )
          bins(t, false, res);
      }
    return res;
  };
}

async function inspect(p) {
  const before = process.argv.includes("--before");
  await p.route("**/mocap.js", async (r) => {
    const response = await r.fetch();
    const body = (await response.text())
      .replace(
        "view.mount(root",
        `window.demo=root;
      {const p=root.getObjectByName("VRoidHands").geometry.attributes.position;
       window.handSides=Array.from({length:p.count},(_,i)=>+(p.getX(i)>0))}
      view.mount(root`
      )
      .replace(
        "function seek(t, step = false)",
        "window.sampleFrame=i=>model.draw(fit.sample(i/data.fps),0,true,data.fps,false);function seek(t, step = false)"
      );
    await r.fulfill({ response, body });
  });
  const url = new URL(
    "/gene/study/mocap.html",
    process.argv.slice(2).find((s) => s.startsWith("http")) ?? "http://127.0.0.1:4178"
  );
  if (process.argv.includes("--hd")) url.hash = "hd";
  await p.goto(url.href);
  await p.waitForFunction(() => document.getElementById("status").textContent.includes("已就绪"));
  assert(await p.isChecked("#garmentContact"));
  if (before) await p.uncheck("#garmentContact");
  await p.evaluate(handChecker);
  const failures = [],
    counts = {};
  for (let start = 0; start < 750; start += 25) {
    const hits = await p.evaluate((start) => {
      const out = [];
      for (let i = start; i < start + 25; i++) {
        window.sampleFrame(i);
        const pairs = Object.keys(window.checkHands());
        if (pairs.length) out.push({ i, pairs });
      }
      return out;
    }, start);
    failures.push(...hits);
    for (const { pairs } of hits) for (const key of pairs) counts[key] = (counts[key] ?? 0) + 1;
  }
  console.log(
    url.href,
    before ? "off" : "on",
    "contacts in",
    failures.length,
    "of 750 frames",
    counts,
    failures.slice(0, 5)
  );
  if (!before) assert.equal(failures.length, 0);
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
