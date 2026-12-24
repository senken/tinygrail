// Compare the live workshop mesh with Three's own VRM skinning, independent
// of our recovered skeleton, bind matrices and compact weights.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const site = new URL(process.argv[2] ?? "http://127.0.0.1:4178/").origin;
async function verify(p) {
  const ready = () => p.waitForSelector("#saveStep:enabled");
  await p.route("**/character-model.js", async (r) => {
    const a = await r.fetch();
    await r.fulfill({
      response: a,
      body: (await a.text()).replace("target = root;", "target = window.demo = root;"),
    });
  });
  await p.goto(site + "/gene/study/action.html");
  await ready();
  assert.equal(await p.inputValue("#skinning"), "legs");
  await p.click('[data-shot="knee"]');
  await p.click('[data-angle="90"]');
  await p.evaluate(async () => {
    const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
    window.base = (await new GLTFLoader().loadAsync("bases/base-female.vrm")).scene;
  });
  for (const pose of ["平衡", "深蹲", "摘星"]) {
    await p.selectOption("#pose", pose);
    await p.locator("#phase").evaluate((e) => {
      e.value = 50;
      e.dispatchEvent(new Event("input", { bubbles: true }));
    });
    for (const mode of ["legs", "native"]) {
      await p.selectOption("#skinning", mode);
      const result = await p.evaluate(async (pose) => {
        const T = await import("three"),
          { samplePose } = await import("/poses.js");
        const bone = (name) => base.getObjectByName("J_Bip_" + name);
        const frame = samplePose(pose, 0.5);
        const head = bone("C_Head").getWorldPosition(new T.Vector3());
        for (const [side, key] of [
          ["L", "左"],
          ["R", "右"],
        ]) {
          for (const [joint, label] of [
            ["UpperLeg", "足"],
            ["LowerLeg", "ひざ"],
            ["Foot", "足首"],
          ]) {
            const { x, y, z, w } = frame[key + label];
            bone(side + "_" + joint).quaternion.set(-x, y, -z, w);
          }
        }
        base.updateMatrixWorld(true);
        let max = 0,
          count = 0;
        base.traverse((m) => {
          if (!m.isSkinnedMesh || !m.material.name.includes("Body_00_SKIN")) return;
          const name = { 13080: "VRoidBody", 2532: "VRoidFeet" }[m.geometry.index.count];
          if (!name) return;
          const p = demo.getObjectByName(name).geometry.attributes.position;
          const ids = [...new Set(m.geometry.index.array)];
          ids.forEach((id, i) => {
            const v = new T.Vector3().fromBufferAttribute(m.geometry.attributes.position, id);
            if (246 + 600 * (head.y - v.y) < 600) return;
            m.applyBoneTransform(id, v);
            const ref = new T.Vector3(
              (head.x - v.x) * 600,
              848 + (v.y - head.y) * 600,
              (head.z - v.z) * 600
            );
            const actual = new T.Vector3().fromBufferAttribute(p, i).multiplyScalar(500);
            max = Math.max(max, ref.distanceTo(actual));
            count++;
          });
        });
        return { count, max };
      }, pose);
      console.log(pose, mode, result);
      assert.ok(result.count > 800 && result.max < 0.01);
    }
  }
  const image = () => p.locator("#actor").evaluate((c) => c.toDataURL());
  const native = await image();
  await p.selectOption("#skinning", "custom");
  assert.ok(native !== (await image()));
  await p.selectOption("#skinning", "native");
  assert.ok(native === (await image()));
  await p.click("#saveStep");
  await ready();
  await p.reload();
  await ready();
  assert.equal(await p.inputValue("#skinning"), "native");
  assert.equal(await p.inputValue("#pose"), "摘星");
  assert.ok(await p.locator('[data-shot="knee"]').evaluate((e) => e.classList.contains("active")));
}
(async () => {
  const browser = await chromium.launch({ channel: "msedge" });
  try {
    await verify(await browser.newPage());
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
