// Requires the local 4178 lab assets and Playwright. Each run gets its
// own temporary browser profile and does not modify the user's workshop.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");

const scalpIndices = 3466 * 3; // two subdivision passes, open neck rim retained

function readGlb(glb) {
  assert.equal(glb.readUInt32LE(0), 0x46546c67);
  assert.equal(glb.readUInt32LE(8), glb.length);
  const meta = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
  assert.ok(meta.meshes.length);
  const indices = (name) => {
    const node = meta.nodes.find((n) => n.name === name);
    if (!node) return 0;
    return meta.accessors[meta.meshes[node.mesh].primitives[0].indices].count;
  };
  return { meshes: meta.meshes.length, images: meta.images?.length ?? 0, indices };
}

async function verify(browser, direct = false) {
  const ctx = await browser.newContext({ viewport: { width: 1450, height: 960 } });
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (e) => {
    if (e.type() === "error") errors.push(e.text());
  });
  const site = new URL(process.argv[2] || "http://127.0.0.1:4178/").origin + "/";
  const url = (i) =>
    site +
    (i === 3 ? "" : "gene/study/") +
    ["", "design", "body", "contour", "hair", "outfit", "action"][i] +
    ".html";
  const ready = (page = p) => page.waitForSelector("#saveStep:enabled");
  const read = async (id) => p.inputValue("#" + id);
  const control = async (id, v) =>
    p.locator("#" + id).evaluate((e, v) => {
      e.value = v;
      e.dispatchEvent(new Event("input", { bubbles: true }));
    }, v);
  const save = async (page = p) => {
    await page.click("#saveStep");
    await ready(page);
    return page.innerText("#saveState");
  };
  const download = async (id) => {
    const [file] = await Promise.all([p.waitForEvent("download"), p.click(id)]);
    return fs.readFile(await file.path());
  };
  const render = (id) => p.locator(id).evaluate((e) => e.toDataURL());
  const meshVersions = () =>
    p.evaluate(async () => {
      const db = await new Promise((resolve) => {
        const r = indexedDB.open("astra-workshop");
        r.onsuccess = () => resolve(r.result);
      });
      const rows = await new Promise((resolve) => {
        const r = db.transaction("stages").objectStore("stages").getAll();
        r.onsuccess = () => resolve(r.result);
      });
      db.close();
      // Compare buffers directly. HTTP LAN pages have no SubtleCrypto.
      const buffers = new Map();
      return rows.map((row) =>
        Object.fromEntries(
          (row.record ?? row).model.meshes.map((mesh) => {
            const positions = mesh.attributes.position.array;
            const versions = buffers.get(mesh.name) ?? [];
            const index = versions.findIndex(
              (other) =>
                other.length === positions.length && other.every((v, i) => v === positions[i])
            );
            buffers.set(mesh.name, versions);
            return [mesh.name, index < 0 ? versions.push(positions) : index + 1];
          })
        )
      );
    });
  if (direct) {
    // A first visit to either downstream page must use exactly the same
    // rendered strands as the default step 4, even with no upstream saves.
    for (const i of [5, 6, 4]) {
      await p.goto(url(i));
      await ready();
      if (i !== 4) assert.match(await p.innerText("#parts"), /径向拟合/);
      assert.match(await save(), /本机已保存/);
    }
    const [base, dress, pose] = await meshVersions();
    assert.equal(Object.keys(base).length, 47);
    for (const [name, id] of Object.entries(base)) {
      assert.equal(dress[name], id, name);
      assert.equal(pose[name], id, name);
    }
    // Save an outfit with the original cut and then skip straight to
    // actions with a new cut. Neither step 4 nor its revision is overwritten.
    await p.goto(url(5));
    await ready();
    await p.selectOption("#style", "evening");
    assert.match(await save(), /本机已保存/);
    await p.goto(url(4));
    await ready();
    await control("hairLength", 76);
    const jump = async (i) => {
      await Promise.all([p.waitForURL(url(i)), p.click(".steps a:nth-child(" + i + ")")]);
      await ready();
    };
    await jump(6);
    assert.match(await p.innerText("#parts"), /发型预览/);
    await save();
    await jump(5);
    assert.match(await p.innerText("#parts"), /发型预览/);
    await save();
    const [saved, tryOn, action, preview] = await meshVersions();
    assert.deepEqual(saved, base);
    assert.ok(!action.Apron);
    assert.ok(Object.keys(saved).some((name) => preview[name] !== saved[name]));
    for (const [name, id] of Object.entries(preview)) {
      assert.equal(tryOn[name], id, name);
      assert.equal(action[name], id, name);
    }
    await jump(4);
    assert.equal(await read("hairLength"), "76");
    await Promise.all([p.waitForEvent("load"), p.click("#discardHair")]);
    await ready();
    assert.equal(await read("hairLength"), "100");
    await control("hairLength", 82);
    await jump(5);
    assert.match(await p.innerText("#parts"), /发型预览/);
    await jump(4);
    assert.equal(await read("hairLength"), "82");
    await save();
    await jump(6);
    assert.match(await p.innerText("#parts"), /已装配保存的发型/);
    await jump(5);
    await p.click('[data-shot="feet"]');
    const toggle = async (id) => {
      const before = await render("#actor");
      await p.uncheck(id);
      assert.notEqual(before === (await render("#actor")), true, id);
      await p.check(id);
      assert.equal(before === (await render("#actor")), true, id);
    };
    await toggle("#shoes");
    await p.click('[data-shot="bust"]');
    await toggle("#longSleeves");
    await toggle("#wearHair");
    await save();
    const dressed = readGlb(await download("#modelStep")).indices;
    assert.equal(dressed("VRoidFeet"), 0);
    assert.ok(dressed("ShoesAndSocks") && dressed("Sleeves"));
    await p.uncheck("#longSleeves");
    await p.uncheck("#shoes");
    await p.uncheck("#wearHair");
    assert.match(await save(), /本机已保存/);
    for (const i of [5, 6]) {
      if (i === 6) {
        await jump(6);
        await p.selectOption("#pose", "open");
        assert.match(await save(), /本机已保存/);
      }
      assert.match(await p.innerText("#parts"), /未佩戴发型/);
      const bare = readGlb(await download("#modelStep")).indices;
      assert.equal(bare("ShoesAndSocks"), 0);
      assert.equal(bare("Sleeves"), 0);
      assert.equal(bare("VRoidFeet"), 2532);
      assert.equal(bare("VRoidHands"), 6906);
      assert.equal(bare("Scalp"), scalpIndices);
      assert.ok(bare("VRoidBody") > dressed("VRoidBody") && bare("VRoidBody") < 13080);
    }
    await jump(5);
    for (const id of ["#longSleeves", "#shoes", "#wearHair"])
      assert.equal(await p.isChecked(id), false);
    console.log("Verified reversible garment and hair masks in previews and GLBs");
    assert.deepEqual(errors, []);
    await ctx.close();
    console.log("Verified default, saved and preview hairstyles on both downstream pages");
    return;
  }
  await p.goto(url(1));
  const inputs = ["", "name", "height", "mix", "hairLength", "style", "pose"];
  const expected = ["", "制作测试", "104", "96", "95", "evening", "hello"];
  for (let i = 1; i <= 6; i++) {
    await ready();
    assert.equal(p.url(), url(i));
    assert.equal(await p.locator(".steps a").count(), 6);
    assert.equal(await p.locator(".steps a[aria-current]").count(), 1);
    if (i === 1) {
      await p.fill("#name", expected[i]);
      await p.click('[data-slot="head"]');
      await p.setInputFiles("#files", require("node:path").join(__dirname, "whale-six.png"));
      await p.click("#generate");
      await p.waitForFunction(() => document.getElementById("reference").src.startsWith("blob:"));
    } else if (i === 2) {
      assert.equal(await p.isChecked("#tryOn"), false);
      const clay = await render("#actor");
      await p.uncheck("#showHead");
      assert.notEqual(clay === (await render("#actor")), true);
      await p.check("#showHead");
      await p.check("#tryOn");
      assert.notEqual(clay === (await render("#actor")), true);
      await p.uncheck("#tryOn");
      assert.equal(clay === (await render("#actor")), true);
      // The standard body must retain the full VRoid mesh. Below the
      // posed arms one similarity transform recovers the bind positions.
      assert.match(await save(), /本机已保存/);
      const source = await p.evaluate(async () => {
        const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
        const { Vector3 } = await import("three");
        const { scene } = await new GLTFLoader().loadAsync("bases/base-female.vrm");
        const origin = scene.getObjectByName("J_Bip_C_Head").getWorldPosition(new Vector3());
        let native;
        scene.traverse((m) => {
          if (m.isMesh && m.geometry.index?.count === 13080) native = m.geometry;
        });
        const db = await new Promise((resolve) => {
          const r = indexedDB.open("astra-workshop");
          r.onsuccess = () => resolve(r.result);
        });
        const rec = await new Promise((resolve) => {
          const r = db.transaction("stages").objectStore("stages").get(2);
          r.onsuccess = () => resolve(r.result);
        });
        db.close();
        const mesh = rec.model.meshes.find((m) => m.name === "VRoidBody");
        const pos = mesh.attributes.position.array,
          src = native.attributes.position;
        let count = 0,
          error = 0;
        for (let i = 0; i < native.index.count; i++) {
          const id = native.index.getX(i),
            j = 3 * mesh.index[i];
          if (mesh.attributes.armWeight.array[mesh.index[i]] > 0) continue;
          const v = new Vector3().fromBufferAttribute(src, id).sub(origin).multiplyScalar(1.2);
          error = Math.max(
            error,
            Math.abs(pos[j] + v.x),
            Math.abs(pos[j + 1] - 1.696 - v.y),
            Math.abs(pos[j + 2] + v.z)
          );
          count++;
        }
        return { count, error, indices: mesh.index.length };
      });
      assert.equal(source.indices, 13080);
      assert.ok(source.count > 3000 && source.error < 1e-5, JSON.stringify(source));
      await p.click('[data-shot="neck"]');
      const neutral = await render("#actor");
      await control("neck", 80);
      assert.notEqual(neutral === (await render("#actor")), true);
      await control("neck", 100);
      assert.equal(neutral === (await render("#actor")), true);
      await control("neck", 112);
      await p.selectOption("#shape", "long");
      const before = await render("#actor");
      await control("overlay", 35);
      assert.notEqual(before === (await render("#actor")), true);
    } else if (i === 3) {
      assert.equal(await p.locator("#hairPanel").count(), 0);
      assert.match(await p.getAttribute("#headSource", "href"), /^blob:/);
      await control("mix", 96);
      await control("chin", 18);
      await p.click("#bodyCheck");
      await p.waitForFunction(
        () => document.getElementById("assemblyView").toDataURL().length > 45000
      );
      await p.click("#closeBody");
    } else if (i === 4) {
      assert.equal(await p.locator("#grid").count(), 0);
      assert.match(await p.innerText("#headInfo"), /96%/);
      assert.match(await p.innerText("#bodyInfo"), /104%/);
      await p.click('[data-shot="full"]');
      const bottom = await p.locator("#hairCanvas").evaluate((canvas) => {
        const { width: w, height: h } = canvas;
        return canvas
          .getContext("2d")
          .getImageData(0, h - 12, w, 12)
          .data.every((channel, i) => i % 4 !== 0 || channel > 220);
      });
      assert.ok(bottom, "The full camera crops the feet");
      await control("hairLength", 95);
      await p.selectOption("#lockSelect", "9");
      await p.check("#solo");
    } else if (i === 5) {
      await p.selectOption("#style", "evening");
      assert.equal(await p.isChecked("#apron"), false);
    } else {
      assert.match(await p.innerText("#parts"), /已载入整套/);
      const idle = await render("#actor");
      await p.selectOption("#pose", "hello");
      await p.selectOption("#expression", "wink");
      assert.notEqual((await render("#actor")) === idle, true);
      await p.click("#play");
      await p.waitForFunction(() => document.getElementById("phase").value !== "50");
      await p.click("#play");
      await control("phase", 50);
    }
    assert.equal(await read(inputs[i]), expected[i]);
    if (i < 6) {
      await Promise.all([p.waitForURL(url(i + 1)), p.click("#applyStep")]);
    } else assert.match(await save(), /本机已保存/);
  }
  const [, body, head, hair, dress, action] = await meshVersions();
  assert.equal(Object.keys(hair).length, 47);
  assert.equal(dress.Face, head.Face);
  assert.ok(body.Skirt && body.VRoidBody);
  for (const meshes of [body, head, dress, action]) assert.ok(!meshes.Neck);
  assert.deepEqual(Object.keys(head).sort(), ["Ear", "Face", "Scalp"]);
  const checks = await p.evaluate(async () => {
    const { Vector3, Matrix4 } = await import("three");
    const db = await new Promise((resolve) => {
      const r = indexedDB.open("astra-workshop");
      r.onsuccess = () => resolve(r.result);
    });
    const rows = await new Promise((resolve) => {
      const r = db.transaction("stages").objectStore("stages").getAll();
      r.onsuccess = () => resolve(r.result);
    });
    db.close();
    const body = rows[1].model.meshes.find((m) => m.name === "VRoidBody");
    const point = (m, i) =>
      new Vector3()
        .fromArray(m.attributes.position.array, 3 * i)
        .applyMatrix4(new Matrix4().fromArray(m.matrix));
    return rows.slice(4).map(({ model }) => {
      const mesh = (name) => model.meshes.find((m) => m.name === name);
      const skin = mesh("VRoidBody");
      let pins = 0,
        gap = 0,
        moved = 0;
      const { jaw, neckBlend, position } = skin.attributes;
      for (const [i, key] of jaw.array.entries()) {
        if (key) {
          pins++;
          const anchor = point(mesh(key > 0 ? "Face" : "Scalp"), Math.abs(key) - 1);
          gap = Math.max(gap, point(skin, i).distanceTo(anchor));
        } else if (
          !neckBlend.array[i] &&
          !skin.attributes.armWeight.array[i] &&
          position.array[i * 3] !== body.attributes.position.array[i * 3]
        )
          moved++;
      }
      return { pins, gap, moved, indices: skin.index.length };
    });
  });
  for (const result of checks) {
    assert.ok(result.pins >= 20 && result.gap < 0.001, JSON.stringify(result));
    assert.equal(result.moved, 0);
    assert.equal(result.indices, 13080);
  }
  assert.ok(dress.VRoidFeet && action.VRoidFeet);
  assert.equal(dress.VRoidHands, body.VRoidHands);
  assert.ok(action.Skirt && dress.Skirt !== body.Skirt);
  assert.equal(dress.Skirt, action.Skirt);
  assert.notEqual(action.VRoidHands, dress.VRoidHands);
  assert.ok(!action.Apron);
  for (const [key, value] of Object.entries(hair)) {
    assert.equal(dress[key], value);
    assert.equal(action[key], value);
  }
  for (let i = 6; i > 0; i--) {
    await p.goto(url(i));
    await ready();
    assert.equal(await read(inputs[i]), expected[i]);
    if (i === 2) assert.equal(await read("neck"), "112");
    if (i === 3) assert.equal(await read("chin"), "18");
    if (i === 4) assert.equal(await p.isChecked("#solo"), true);
    const json = JSON.parse((await download("#paramsStep")).toString());
    assert.equal(json.step, i);
    assert.equal(json.params[inputs[i]], expected[i]);
    const glb = await download("#modelStep");
    const { meshes, images, indices } = readGlb(glb);
    if (i === 2) {
      assert.equal(meshes, 3);
      assert.equal(indices("VRoidBody"), 13080);
      assert.equal(indices("VRoidFeet"), 2532);
      assert.equal(indices("VRoidHands"), 6906);
      await p.check("#tryOn");
      assert.match(await save(), /本机已保存/);
      const preview = readGlb(await download("#modelStep"));
      assert.ok(preview.images && preview.indices("ShoesAndSocks"));
      assert.equal(preview.indices("VRoidFeet"), 0);
      assert.ok(preview.indices("VRoidBody") > 0 && preview.indices("VRoidBody") < 13080);
    } else assert.ok(images);
    if (i === 3) assert.equal(indices("Scalp"), scalpIndices);
    if (i === 5 || i === 6) {
      assert.ok(indices("VRoidBody") > 0 && indices("VRoidBody") < 13080);
      assert.equal(indices("VRoidHands"), 6906);
      assert.ok(indices("Scalp") > 0 && indices("Scalp") < scalpIndices);
      assert.equal(indices("VRoidFeet"), 0);
      assert.ok(indices("ShoesAndSocks") && indices("Sleeves"));
    }
    console.log(i, json.params[inputs[i]], meshes, "meshes", glb.length, "bytes");
  }
  const second = await ctx.newPage();
  await second.goto(url(3));
  await ready(second);
  await p.fill("#name", "新设计");
  assert.match(await save(), /本机已保存/);
  assert.match(await save(second), /另一个页面/);
  await p.goto(url(3));
  await ready();
  assert.match(await p.innerText("#saveState"), /上游已更改/);
  assert.equal(await read("mix"), "96");
  await p.goto(site + "contour.html?shot=full&yaw=45");
  await ready();
  assert.equal(await read("hairAngle"), "45");
  assert.deepEqual(errors, []);
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.HAIR_BROWSER || "msedge" });
  try {
    await verify(browser, true);
    await verify(browser);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
