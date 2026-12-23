// Local optical regression checks for the running hair lab.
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
  await p.route("**/preset-body.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: 'import {presetBody as make} from "./preset-body.js?implementation"; export function presetBody(...args){return window.testBody=make(...args)}',
    })
  );
  const checkPattern = async (round) => {
    const metrics = await p.evaluate(async (round) => {
      const { sample } = await import("./gene/study/radial-hair.js");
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
        const rowsForPose = rig.rear && result ? sample(rig, result.coeffs[i]) : rig.points;
        for (const [j, point] of rowsForPose.entries()) {
          rows++;
          const k = j * 39,
            m = k + 18;
          // Curved rows retain their developed width, not the chord across the cylinder.
          const step = rig.coil ? 3 : 36;
          let span = 0;
          for (let x = k; x < k + 36; x += step)
            span += Math.hypot(
              p[x + step] - p[x],
              p[x + step + 1] - p[x + 1],
              p[x + step + 2] - p[x + 2]
            );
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
    assert.equal(metrics.count, 46);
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
          // Differentiate at the middle of a curved row. Its chord need not
          // be orthogonal to the helix; the local width tangent must be.
          let transverse = across;
          if (rigs[i].coil && rigs[i].points[row].w > 4) {
            const a = vec(mid - 1, mid + 1),
              b = vec(mid - 2, mid + 2),
              c = vec(mid - 3, mid + 3);
            transverse = a.map((v, k) => 45 * v - 9 * b[k] + c[k]);
          }
          shear = Math.max(shear, Math.abs(dot(unit(tangent), unit(transverse))));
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
    assert.equal(metrics.count, 46);
    assert.deepEqual(metrics.yaw, [-27, -19, 27]);
    assert.equal(metrics.flips, 0);
    assert.ok(metrics.turn < 10 && metrics.shear < 0.0002, JSON.stringify(metrics));
    assert.ok(
      metrics.spans.every((v) => v > 10),
      JSON.stringify(metrics.spans)
    );
    return metrics;
  };
  await p.goto("http://127.0.0.1:4178/gene/study/hair.html");
  const [smooth, sharp, dense] = await p.evaluate(async () => {
    const { auditTip, crease } = await import("./gene/study/curl-quality.js");
    const { Vector3 } = await import("three");
    const { project } = await import("./gene/study/curl-trace.js");
    const lock = { mesh: { parent: { scale: new Vector3(1, 1, 1), position: new Vector3() } } };
    // Identical straight spines. One section turns edge-on gradually,
    // the other makes the same turn abruptly, even at triple density.
    function check(smooth, density) {
      const rows = 60 * density;
      const p = new Float32Array((rows + 1) * 39);
      for (let j = 0; j <= rows; j++) {
        const t = j / rows;
        const angle = (Math.PI / 2) * (smooth ? t : Math.min(1, Math.max(0, (t - 0.5) * 15)));
        for (let k = 0; k < 13; k++) {
          const x = 1.4 * (k - 6);
          p.set([x * Math.cos(angle), -120 * t, x * Math.sin(angle)], j * 39 + k * 3);
        }
      }
      const q = auditTip(lock, p, rows);
      const line = project(lock, p, true);
      return { axis: q.center, defect: crease(q), width: [line[0].w, line.at(-1).w] };
    }
    return [check(true, 1), check(false, 1), check(false, 3)];
  });
  assert.equal(smooth.defect, null, "平缓扭转被误判为折痕");
  assert.ok(smooth.width[0] > 3 && smooth.width[1] < 1e-5, "定宽截面侧转未投影成细边");
  // A line stays straight in UV time at the switch from 1x to 3x.
  const midpoints = await p.evaluate(async () => {
    const { leafSurface } = await import("./gene/study/hair-surface.js");
    const net = {
      rows: 6,
      sourceT(t) {
        const i = t * 5;
        return (i <= 2 ? i : 2 + (i - 2) / 3) / 3;
      },
    };
    const p = new Float32Array(6 * 39);
    for (let i = 0; i < 6; i++) p[i * 39] = net.sourceT(i / 5);
    const s = leafSurface(net, { side: 1 }, { subdivide: true });
    const q = s.trial(p);
    return Array.from({ length: 5 }, (_, i) => q[(i * 2 + 1) * 39] - net.sourceT((i + 0.5) / 5));
  });
  assert.ok(
    midpoints.every((x) => Math.abs(x) < 1e-6),
    "加密接缝的插值改变了直线速度"
  );
  assert.ok(
    [sharp, dense].every((x) => x.axis === 0 && x.defect),
    "中轴不变的截面急折未拦截"
  );
  await p.waitForFunction(() => document.getElementById("hairInfo").textContent.includes("°"));
  // Two crossing sheets, then an opaque sheet closer to the rear
  // camera. A projected overlap alone must not produce a contact.
  const cuts = await p.evaluate(async () => {
    const { sectionIndex } = await import("./gene/study/rear-cuts.js");
    const rect = (left, right) =>
      new Float32Array([-10, 166, -left, 10, 166, -right, -10, 151, -left, 10, 151, -right]);
    const pose = [rect(2, 18), rect(18, 2), rect(0, 0)];
    const locks = pose.map(() => ({
      mesh: {
        geometry: { index: { array: [0, 1, 2, 2, 1, 3] } },
        parent: { scale: { x: 1, y: 1, z: 1 }, position: { x: 0, y: 0, z: 0 } },
      },
    }));
    const sample = sectionIndex(
      locks,
      pose.map(() => ({ layer: "curtain" })),
      pose
    );
    const check = () => {
      const m = sample();
      return [m.hits, m.visible.length];
    };
    const shown = check();
    pose[2] = rect(24, 24);
    const hidden = check();
    const views = [0, Math.PI / 4, -Math.PI / 4].map((yaw) => {
      const measure = sectionIndex(
        locks,
        pose.map(() => ({ layer: "curtain" })),
        pose,
        4,
        -64,
        yaw
      );
      return [measure().hits, measure().seen, measure(0, 1).hits];
    });
    pose[0] = rect(20, 20);
    return [shown, hidden, check(), views];
  });
  assert.deepEqual(cuts, [
    [2, 2],
    [2, 0],
    [0, 0],
    [
      [4, 0, 4],
      [4, 4, 4],
      [4, 4, 4],
    ],
  ]);
  const repairs = await p.evaluate(async () => {
    const { applyRepair } = await import("./gene/study/surface-fit.js");
    const { auditTip, crease } = await import("./gene/study/curl-quality.js");
    const p = new Float32Array(39 * 61);
    for (let j = 0; j <= 60; j++)
      for (let k = 0; k < 13; k++) p.set([k - 6, 226 - j * 6, j === 30 ? 3 : 0], 39 * j + k * 3);
    const lock = {
      rest: p,
      mesh: { parent: { scale: { x: 1, y: 1, z: 1 }, position: { x: 0, y: 0, z: 0 } } },
    };
    const initial = p.slice(),
      result = applyRepair(lock, {}, p, { passes: 5, protect: "tip", start: 0.62 });
    const shifted = applyRepair(lock, {}, result, { h: 180, radius: 80, x: 5, z: 8, width: 0 });
    return [
      !!crease(auditTip(lock, p, 60)),
      !!crease(auditTip(lock, result, 60)),
      p.every((x, j) => x === initial[j]),
      shifted[30 * 39 + 20] > 7,
      shifted.slice(0, 39).every((v, i) => v === p[i]),
      result.slice(-39).every((v, i) => v === p[p.length - 39 + i]),
    ];
  });
  assert.deepEqual(
    repairs,
    [true, false, true, true, true, true],
    "未重建发片的中段复拟与端点保持"
  );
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
  assert.equal(matches, 84);
  await p.click("#reset");
  await p.waitForFunction(() => document.getElementById("bodyInfo").textContent.includes("VRoid"));
  const body = await p.evaluate(() =>
    window.testBody.children.map((m) => ({
      name: m.name,
      valid:
        m.geometry.index.count > 0 && m.geometry.attributes.position.array.every(Number.isFinite),
      top: Math.max(
        ...Array.from(m.geometry.index.array, (id) => m.geometry.attributes.position.getY(id))
      ),
    }))
  );
  assert.deepEqual(
    body
      .filter((m) => m.name.startsWith("VRoid"))
      .map((m) => m.name)
      .sort(),
    ["VRoidBody", "VRoidFeet", "VRoidHands"]
  );
  assert.ok(body.every((m) => m.valid && !m.name.startsWith("Gene") && m.name !== "Legs"));
  assert.ok(body.find((m) => m.name === "ShoesAndSocks").top < 0.4);
  // WebGL can round an isolated edge sample one level differently
  // after a material change. Compare the actual pixels, not PNG bytes.
  const render = () =>
    p.locator("#hairCanvas").evaluate((c) => {
      const pixels = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      const frames = (window.hairFrames ??= []);
      const match = frames.findIndex((ref) => {
        if (pixels.length !== ref.length) return false;
        let changed = 0;
        for (let i = 0; i < pixels.length; i++) {
          const d = Math.abs(ref[i] - pixels[i]);
          if (d > 1 || (d && ++changed > 8)) return false;
        }
        return true;
      });
      if (match !== -1) return match;
      return frames.push(pixels) - 1;
    });
  // Check the rendered shell itself, including the shared tip and side
  // seams, separately from the unchanged paper pattern under the solver.
  async function checkLeaves() {
    const result = await p.evaluate(() => {
      let count = 0,
        triangles = 0,
        drift = 0,
        ratio = 0;
      for (const lock of window.testHair.locks) {
        const { mesh, surface } = lock,
          control = mesh.geometry.attributes.position;
        const { geometry: g, front, point } = surface,
          { position: q, uv, normal, hairFlow } = g.attributes;
        if (hairFlow.count !== q.count || !hairFlow.array.every(Number.isFinite))
          throw Error("Bad hair tangents");
        if (front !== (2 * lock.rows - 1) * 13 || !normal.array.every(Number.isFinite))
          throw Error("Bad subdivision");
        const edges = new Map();
        const idx = g.index.array;
        for (let k = 0; k < idx.length; k++) {
          const i = idx[k],
            j = idx[k % 3 === 2 ? k - 2 : k + 1];
          const id = Math.min(i, j) * q.count + Math.max(i, j);
          // count and orientation in one integer. Two opposite uses give 4.
          edges.set(id, (edges.get(id) ?? 0) + (i < j ? 1 : 3));
        }
        if (edges.size * 2 !== idx.length || [...edges.values()].some((x) => x !== 4))
          throw Error("Open or reversed leaf");
        const dist = (i, j) =>
          Math.hypot(q.getX(i) - q.getX(j), q.getY(i) - q.getY(j), q.getZ(i) - q.getZ(j));
        const last = front / 13 - 1;
        for (let j = 0; j <= last; j++) {
          let middle = 0;
          const span = dist(j * 13, j * 13 + 12);
          for (let k = 0; k < 13; k++) {
            const a = point(j, k, false),
              b = point(j, k, true);
            if (!j || j === last || !k || k === 12) {
              if (a !== b) throw Error("Unwelded tip or edge");
            } else if (a === b || dist(a, b) <= 0) throw Error("Collapsed core");
            if (uv.getX(a) !== uv.getX(b) || uv.getY(a) !== uv.getY(b)) throw Error("Split UV");
            if (j % 2 === 0)
              for (let d = 0; d < 3; d++)
                drift = Math.max(
                  drift,
                  Math.abs(control.array[3 * ((j / 2) * 13 + k) + d] - q.array[3 * a + d])
                );
            if (k === 6) middle = dist(a, b);
          }
          if (dist(point(j, 3, false), point(j, 3, true)) > middle + 0.0002)
            throw Error("Inverted section");
          ratio = Math.max(ratio, (2 * middle) / span);
        }
        count++;
        triangles += idx.length / 3;
      }
      return { count, triangles, drift, ratio };
    });
    assert.equal(result.count, 46);
    assert.equal(result.drift, 0);
    assert.ok(Math.abs(result.ratio - 0.35) < 0.0001, JSON.stringify(result));
    console.log("Leaf surfaces", result);
  }
  const slider = (id, value) =>
    p.locator("#" + id).evaluate((el, v) => {
      el.value = v;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, value);
  // Read the centre column at eye height. Unlike the rolled edge, it
  // must follow the slider exactly and independently of the material.
  const templeEdges = () =>
    p.evaluate(() =>
      window.testHair.locks
        .filter((l) => l.kind === "face" && l.id === 5)
        .map((l) => {
          const a = l.mesh.geometry.attributes.position;
          let min = Infinity;
          for (let i = 6; i < a.count; i += 13)
            if (Math.abs(226 - a.getY(i) - 250) < 7) min = Math.min(min, Math.abs(a.getX(i)));
          return min;
        })
    );
  const initial = await render();
  const near = await templeEdges();
  await slider("templeInset", 0);
  const wide = await templeEdges();
  assert.equal(near.length, 2);
  assert.ok(
    near.every((x, i) => Math.abs(wide[i] - x - 10) < 0.1),
    JSON.stringify({ near, wide })
  );
  assert.notEqual(initial, await render());
  await slider("templeInset", 10);
  assert.equal(initial, await render());
  await checkLeaves();
  await p.click("#thinPreview");
  const paper = await render();
  assert.notEqual(initial, paper);
  await p.click("#thinPreview");
  await p.click("#subdivide");
  await p.locator("#leafDepth").evaluate((e) => {
    e.value = 0;
    e.dispatchEvent(new Event("input", { bubbles: true }));
  });
  assert.equal(paper, await render());
  await p.click("#reset");
  assert.equal(initial, await render());
  await p.click("#matchHair");
  assert.ok(initial !== (await render()));
  await p.click("#matchHair");
  assert.ok(initial === (await render()));
  assert.equal(await p.inputValue("#hairMethod"), "radial");
  assert.equal(await p.locator("#lockSelect option").count(), 47);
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
  // Remove the axis drift. Recover the centre from three vertices
  // and the radius law, then check all the other rows and the winding.
  const checkCoils = async (turns = 1.2, round) => {
    const paths = await p.evaluate(
      async ({ turns, round }) => {
        const { sample } = await import("./gene/study/radial-hair.js");
        const { locks, rigs } = window.testHair;
        const coils = [];
        for (const [i, rig] of rigs.entries()) {
          if (!rig.coil) continue;
          const coeff = window.testRounds?.[round]?.coeffs[i];
          const rows = coeff ? sample(rig, coeff) : rig.points;
          const pos = locks[i].mesh.geometry.attributes.position;
          const a0 = rig.a + rig.yaw * (coeff?.[6] ?? 0),
            cs = Math.cos(a0),
            sn = Math.sin(a0);
          const path = rows
            .map((q, j) => {
              const k = j * 13 + 6;
              return {
                x: pos.getX(k) - sn * (q.orbit?.bend || 0) - cs * (q.orbit?.shift || 0),
                z: pos.getZ(k) - cs * (q.orbit?.bend || 0) + sn * (q.orbit?.shift || 0),
                y: pos.getY(k),
                t: q.orbit?.t,
                progress: q.orbit?.progress,
                spin: q.spin,
              };
            })
            .filter((q) => q.t > 0);
          coils.push(path.map((q) => [q.x, q.y, q.z]));
          const a = path[0],
            k = Math.floor((path.length - 1) / 4),
            b = path[k],
            c = path[2 * k];
          if (!turns) {
            if (path.some((q) => q.x !== a.x || q.z !== a.z))
              throw Error("Off axis at 0 turns: " + i);
            continue;
          }
          const radius = rig.coil.R * (1 + 0.18 * (coeff?.[2] ?? 0));
          const R = ({ t }) => radius * (1 + 0.18 * (coeff?.[19] ?? 0) * t * t * (3 - 2 * t));
          const u = b.x - a.x,
            v = b.z - a.z,
            r = c.x - a.x,
            s = c.z - a.z;
          const d = u * s - r * v,
            f = (u * u + v * v + R(a) ** 2 - R(b) ** 2) / 2,
            g = (r * r + s * s + R(a) ** 2 - R(c) ** 2) / 2;
          const x = a.x + (f * s - g * v) / d,
            z = a.z + (u * g - r * f) / d;
          let total = 0;
          for (const [j, q] of path.entries()) {
            if (!(Math.abs(Math.hypot(q.x - x, q.z - z) - R(q)) < 0.001))
              throw Error("Radius drift: " + i);
            if (Math.abs(q.spin) > 0.5) throw Error("Excess roll: " + i);
            if (!j) continue;
            const prev = path[j - 1];
            const delta = Math.atan2(
              (prev.x - x) * (q.z - z) - (prev.z - z) * (q.x - x),
              (prev.x - x) * (q.x - x) + (prev.z - z) * (q.z - z)
            );
            if (j > 1 && total * delta <= 0) throw Error("Reversed spiral: " + i);
            total += delta;
            if (q.t < 0.72 && Math.abs(a.y - q.y - (q.t - a.t) * rig.coil.pitch * turns) > 0.001)
              throw Error("Pitch drift: " + i);
          }
          if (Math.abs(Math.abs(total) / (2 * Math.PI * (1 - a.progress)) - turns) > 0.0001)
            throw Error("Wrong winding: " + i);
        }
        return coils;
      },
      { turns, round }
    );
    assert.equal(paths.length, 9);
    return paths;
  };
  await p.selectOption("#lockSelect", "31");
  const widths = () => p.evaluate(() => window.testHair.rigs[31].points.map((q) => q.w));
  const w0 = await widths();
  await slider("width1", 120);
  const w1 = await widths();
  assert.equal(w0[0], w1[0]);
  assert.equal(w0.at(-1), w1.at(-1));
  assert.ok(w1[Math.floor(w0.length * 0.43)] > w0[Math.floor(w0.length * 0.43)] * 1.11);
  await p.selectOption("#lockSelect", "23");
  assert.equal(await p.inputValue("#width1"), "100");
  await p.selectOption("#lockSelect", "31");
  assert.equal(await p.inputValue("#width1"), "120");
  await p.click("#resetWidths");
  assert.deepEqual(w0, await widths());
  await p.uncheck("#jointRear");
  assert.ok(!(await p.isVisible("#widthPanel")));
  await p.check("#jointRear");
  await p.selectOption("#lockSelect", "all");
  assert.equal(initial, await render());
  const originalCoils = await checkCoils();
  await slider("twist", 0);
  assert.deepEqual(await checkCoils(), originalCoils);
  await slider("coilRadius", 75);
  assert.notDeepEqual(await checkCoils(), originalCoils);
  await slider("turns", 0);
  await checkCoils(0);
  await slider("turns", 3);
  await slider("hairLength", 70);
  for (const r of [50, 100, 140]) {
    await slider("coilRadius", r);
    await checkCoils(3);
    await checkPattern();
    await checkStrips();
  }
  await p.click("#reset");
  assert.equal(initial, await render());
  for (const id of ["23", "31"]) {
    await p.selectOption("#lockSelect", id);
    await p.locator("#solo").setChecked(true);
    const whole = await render();
    await p.click("#coilFocus");
    assert.notEqual(whole, await render());
    assert.match(await p.innerText("#coilInfo"), /1\.2 圈/);
    await p.click("#coilFocus");
    assert.equal(whole, await render());
  }
  await p.selectOption("#lockSelect", "all");
  assert.equal(initial, await render());
  for (const [id, value] of [
    ["twist", -150],
    ["turns", 3],
    ["hairLength", 70],
    ["hairBend", 125],
    ["twist", 0],
  ]) {
    await slider(id, value);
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
        const outside = Array(6).fill(0);
        const scores = Array.from(
          document.querySelectorAll("#strandViews canvas,#tailViews canvas"),
          (el, view) => {
            const d = el.getContext("2d").getImageData(0, 0, el.width, el.height).data;
            if ([0, 1, 3, 5].includes(view)) {
              for (let y = 36; y < 182; y++) {
                const range = [235, 46].map((colour) => {
                  const hits = [];
                  for (let x = 0; x < el.width; x++) {
                    const r = d[4 * (x + y * el.width)];
                    if (r === 69 || r === colour) hits.push(x);
                  }
                  return [hits[0], hits.at(-1)];
                });
                outside[view] +=
                  Math.abs(range[0][0] - range[1][0]) + Math.abs(range[0][1] - range[1][1]);
              }
            }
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
          }
        );
        const error = ((edges * 512) / (2 * 135 * 192)).toFixed(2);
        if (!document.getElementById("strandStats").innerText.includes(error + " px"))
          throw Error("Incorrect rear edge error: " + error);
        const stats = document.getElementById("strandStats").innerText;
        const mae = ((outside[0] * 512) / (2 * 146 * 192)).toFixed(2);
        if (!stats.includes("正面外缘平均偏差 " + mae + " px"))
          throw Error("Incorrect front edge error: " + mae);
        const oblique = (((outside[1] + outside[3]) * 512) / (4 * 146 * 192)).toFixed(2);
        const rear = ((outside[5] * 512) / (2 * 146 * 192)).toFixed(2);
        if (
          !stats.includes("斜视双侧 " + oblique + " px") ||
          !stats.includes("背面双侧 " + rear + " px")
        )
          throw Error("Incorrect oblique or back error");
        const tails = scores.splice(6);
        if (tails.length !== 2 || !stats.includes(((tails[0] + tails[1]) * 50).toFixed(2) + "%"))
          throw Error("Incorrect tail IoU");
        const train = hold ? scores.filter((v, k) => k !== 1 && k !== 3) : scores;
        return ((100 * train.reduce((a, b) => a + b, 0)) / train.length).toFixed(2);
      }, hold);
      assert.ok((await b.textContent()).includes(percent + "%"));
      const metrics = await checkPattern(i);
      const front = await checkStrips();
      if (i === 6) console.log(metrics, front);
      console.log(i, await p.innerText("#strandStats"));
    }
    await checkCoils(1.2, 6);
    const report = await p.evaluate(() => {
      const { rigs } = window.testHair,
        first = window.testRounds[0],
        last = window.testRounds[6];
      return {
        base: first.rear.hits,
        visibleBefore: first.rear.visible.length,
        hits: last.rear.hits,
        visible: last.rear.visible.length,
        trials: last.trials,
        paired: last.rear.jointTrials,
        accepted: last.rear.accepted,
        sliceSum: last.rear.pairs.reduce((s, v) => s + v.n, 0),
        seenSum: last.rear.pairs.reduce((s, v) => s + v.visible, 0),
        widths: last.coeffs.filter((c, i) => rigs[i].rear && c.slice(10, 14).some((v) => v !== 0))
          .length,
        taper: last.coeffs.filter((c, i) => rigs[i].coil && c[19]).length,
        bend: last.coeffs.filter((c, i) => rigs[i].coil && c.slice(14, 19).some((v) => v !== 0))
          .length,
      };
    });
    console.log("Rear", report);
    assert.ok(report.paired > 0 && report.accepted > 0 && report.widths > 4 && report.bend > 0);
    assert.equal(report.trials, 2208 + report.paired);
    assert.equal(report.hits, report.sliceSum);
    assert.equal(report.visible, report.seenSum);
    assert.ok(report.hits < report.base * 0.65 && report.visible < report.visibleBefore * 0.5);
    assert.ok((await p.innerText("#strandStatus")).includes(report.trials + " 次试算"));
    assert.ok((await p.innerText("#rearCount")).includes("背面可见 " + report.visible));
    await p.click("#rearInspect");
    const unmarked = await render();
    await p.check("#showCuts");
    assert.notEqual(unmarked, await render());
    await p.selectOption("#rearPair", { index: 1 });
    assert.equal(
      await p.evaluate(() => window.testHair.locks.filter((l) => l.mesh.material.visible).length),
      2
    );
    await p.selectOption("#rearPair", "");
    await p.uncheck("#showCuts");
    assert.equal(unmarked, await render());
    assert.equal(await p.locator("#strandRounds button").count(), 7);

    await checkLeaves();
    const pieces = await p.evaluate(() => window.testRounds[6].pieces);
    assert.equal(pieces.length, 22);
    assert.equal(new Set(pieces.map((p) => p.tag)).size, 14);
    assert.ok(pieces.every((m) => m.iou >= 0 && m.iou <= 1));
    const avg = pieces.reduce((s, m) => s + m.iou, 0) / pieces.length;
    assert.ok((await p.innerText("#strandStats")).includes((100 * avg).toFixed(2) + "%"));
    const overlap = await p.evaluate(() => window.testRounds[6].sideIoU);
    assert.equal(overlap.length, 2);
    assert.ok(
      overlap.every((n) => n > 0.65 && n <= 1),
      JSON.stringify(overlap)
    );
    assert.match(await p.innerText("#strandStats"), /侧后主发束可见区/);
    await p.click('[data-shot="detail"]');
    await slider("hairAngle", 0);
    const lit = await render();
    await slider("veilStrength", 0);
    const opaque = await render();
    assert.notEqual(lit, opaque);
    const band = await p.evaluate(
      ([a, b]) => {
        const { width, height } = document.getElementById("hairCanvas");
        let changed = 0,
          outside = 0;
        for (let i = 0; i < width * height; i++) {
          if (Math.abs(hairFrames[a][i * 4] - hairFrames[b][i * 4]) < 4) continue;
          changed++;
          const row = i / (width * height);
          if (row < 0.3 || row > 0.8) outside++;
        }
        return { changed, outside };
      },
      [lit, opaque]
    );
    assert.ok(band.changed > 500 && band.outside === 0, JSON.stringify(band));
    await slider("hairAngle", 180);
    const rear = await render();
    await slider("veilStrength", 65);
    assert.equal(rear, await render());
    await slider("fiberLight", 0);
    assert.notEqual(rear, await render());
    await slider("fiberLight", 85);
    await slider("hairAngle", 0);
    assert.equal(lit, await render());
    await p.click('[data-shot="hair"]');
    const solid = await render();
    await p.click("#thinPreview");
    assert.notEqual(solid, await render());
    await p.click("#thinPreview");
    assert.equal(solid, await render());
    assert.equal(await p.locator("#strandRounds button").count(), 7);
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
    const topology = await p.evaluate(() => {
      const model = window.testHair,
        last = window.testRounds[6];
      // Detect an actual opening between two projected strips on each
      // side of the head, regardless of how many arch guides exist.
      const gaps = [0, 5].flatMap((view) => {
        const c = document.querySelectorAll("#strandViews canvas")[view];
        const mask = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
        return [-1, 1].map((dir) => {
          let count = 0;
          for (let y = 83; y <= 177; y++) {
            let inside = false,
              clear = 0;
            for (let x = (view === 0 ? 104 : 96) + 50 * dir; x >= 0 && x < c.width; x += dir) {
              const red = mask[(y * c.width + x) * 4];
              if (red === 218) {
                inside = false;
                clear = 0;
              } else if (red === 69 || red === 235) {
                if (inside && clear >= 2) {
                  count++;
                  break;
                }
                inside = true;
                clear = 0;
              } else if (inside) clear++;
            }
          }
          return count;
        });
      });
      const arches = model.rigs.filter((r) => r.layer === "arch");
      const depths = [-1, 1].flatMap((side) => {
        const depth = (arc, h) => {
          const idx = model.rigs.findIndex((r) => r.arc === arc && r.side === side);
          const a = model.locks[idx].mesh.geometry.attributes.position;
          for (let i = 6; i < a.count - 13; i += 13) {
            const t = (226 - h - a.getY(i)) / (a.getY(i + 13) - a.getY(i));
            if (t >= 0 && t <= 1) return (1 - t) * a.getZ(i) + t * a.getZ(i + 13);
          }
          throw Error("Missing arc at " + h);
        };
        const at = side === 1 ? 355 : 293;
        return [
          side * (depth("shoulder", at) - depth("ear", at)),
          depth("outer", 465) - depth("shoulder", 465),
        ];
      });
      const turns = model.rigs.filter((r) => r.layer === "curtain");
      const returned = turns.filter(({ points: p }) => p.some((q) => q.h > p.at(-1).h + 2));
      const crests = model.rigs
        .filter((r) => r.layer === "temple")
        .filter(({ points: p }) => Math.min(...p.map((q) => q.h)) < p[0].h - 5);
      return {
        gaps,
        depths,
        front: last.frontError,
        arches: arches.length,
        crests: crests.length,
        turns: returned.length,
        ...last.layers,
        tail: last.tail,
      };
    });
    console.log("Topology", topology);
    assert.equal(topology.arches, 10);
    assert.ok(
      topology.depths.every((d) => d > 15),
      JSON.stringify(topology)
    );
    assert.ok(topology.front < 2.5, JSON.stringify(topology));
    assert.ok(
      topology.gaps.every((n) => n >= 8),
      JSON.stringify(topology)
    );
    assert.equal(topology.crests, 4);
    assert.equal(topology.turns, 8);
    assert.ok(topology.cuts > 240 && topology.reversed === 0, JSON.stringify(topology));
    assert.ok(topology.tail > 0.77);
    await p.click("#frontInspect");
    const trace = () => p.locator("#frontTrace").evaluate((c) => c.toDataURL());
    const outline = await trace();
    const native = await p.innerText("#nativeEdge");
    console.log(native);
    assert.match(native, /780 个边缘采样点/);
    assert.ok(parseFloat(native.match(/([0-9.]+) px/)[1]) < 3);
    await p.click("#arcPaths");
    assert.notEqual(outline, await trace());
    await p.click("#arcPaths");
    assert.equal(outline, await trace());
    await p.click("#traceBrow");
    assert.notEqual(outline, await trace());
    await p.click("#traceBrow");
    for (let i = 1; i < 6; i++) {
      await p.selectOption("#traceAngle", String(i));
      assert.notEqual(outline, await trace());
      assert.equal(await p.isDisabled("#traceBrow"), i === 5);
      if (i !== 5) {
        const edge = (await p.innerText("#nativeEdge")).match(/后脑外缘 ([0-9.]+) px/);
        assert.ok(edge, "Missing posterior error");
        if (!hold) assert.ok(+edge[1] < 4, "posterior " + i + " " + edge[1]);
      }
      const option = pieces.find((m) => m.view === i),
        before = await trace();
      await p.selectOption("#tracePiece", String(option.tag));
      assert.notEqual(before, await trace());
      assert.ok(
        (await p.innerText("#nativeEdge")).includes(
          "所选发束局部 IoU " + (100 * option.iou).toFixed(2) + "%"
        )
      );
      await p.selectOption("#tracePiece", "0");
      assert.equal(before, await trace());
      const profileView = i === 2 || i === 4;
      assert.equal(await p.isVisible("#sweepLegend"), profileView);
      if (profileView) {
        const marked = await trace(),
          iou = overlap[i === 2 ? 0 : 1];
        assert.ok((await p.innerText("#nativeEdge")).includes((100 * iou).toFixed(2) + "%"));
        await p.click("#traceSweep");
        assert.notEqual(marked, await trace());
        await p.click("#traceSweep");
        assert.equal(marked, await trace());
      }
    }
    await p.selectOption("#traceAngle", "0");
    assert.equal(outline, await trace());
    await p.click("#closeFront");
    await p.click("#tailViews button:first-child");
    assert.equal(await p.inputValue("#hairAngle"), "180");
    assert.ok(await p.isVisible("#tailRef"));
    assert.match(await p.innerText("#tailInfo"), /背面/);
    await p.click("#tailViews button:last-child");
    assert.equal(await p.inputValue("#hairAngle"), "90");
    assert.match(await p.innerText("#tailInfo"), /侧面/);
    await p.click("#frontInspect");
    assert.equal(await p.inputValue("#traceAngle"), "2");
    assert.ok(await p.isVisible("#sweepLegend"));
    await p.click("#closeFront");
    for (const [layer, count] of [
      ["front", 9],
      ["arches", 10],
      ["arc-ear", 2],
      ["arc-shoulder", 2],
      ["arc-outer", 2],
      ["arc-back", 2],
      ["arc-trail", 2],
      ["solid", 36],
      ["rear", 9],
      ["sweep", 2],
      ["lining", 13],
      ["all", 46],
    ]) {
      await p.selectOption("#layerSelect", layer);
      assert.equal(
        await p.evaluate(() => window.testHair.locks.filter((l) => l.mesh.material.visible).length),
        count
      );
    }
    await p.click("#fringeOnly");
    await p.click('[data-shot="detail"]');
    await p.click('[data-yaw="90"]');
    assert.ok(!(await p.isVisible("#tailRef")));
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
    assert.ok(await p.isDisabled("#veilStrength"));
    assert.ok(await p.isDisabled("#fiberLight"));
    assert.ok(expanded !== (await render()));
    await p.click("#flatAtlas");
    assert.ok(await p.isEnabled("#veilStrength"));
    assert.ok(await p.isEnabled("#fiberLight"));
    assert.ok(expanded === (await render()));
    assert.equal(await p.locator("#strandRounds button").count(), 7);
    await p.click("#strandViews button:nth-child(4)");
    assert.equal(await p.inputValue("#hairAngle"), "-45");
    await p.uncheck("#fitPieces");
    assert.ok(!(await p.isVisible("#strandResults")));
    await p.check("#fitPieces");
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
  await p.goto("http://127.0.0.1:4178/gene/study/hair.html?shot=hair&yaw=180&zones=1");
  await p.waitForFunction(() => document.getElementById("hairInfo").textContent.includes("180°"));
  assert.ok(await p.isChecked("#zones"));
  assert.equal(await p.inputValue("#hairAngle"), "180");
  await p.goto("http://127.0.0.1:4178/gene/study/hair.html?shot=hair&layer=arches&yaw=180&zones=1");
  await p.waitForFunction(() => document.getElementById("layerSelect").value === "arches");
  assert.equal(
    await p.evaluate(() => window.testHair.locks.filter((l) => l.mesh.material.visible).length),
    10
  );
  await p.goto("http://127.0.0.1:4178/gene/study/hair.html?lock=9&shot=detail&yaw=45");
  await p.waitForFunction(() => document.getElementById("solo").checked);
  assert.equal(await p.inputValue("#lockSelect"), "9");
  await p.goto("http://127.0.0.1:4178/gene/study/hair.html?rig=free&yaw=-45");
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
