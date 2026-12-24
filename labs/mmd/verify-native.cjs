// Compare the live workshop mesh with Three's own VRM skinning, independent
// of our recovered skeleton, bind matrices and compact weights.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const site = new URL(process.argv[2] ?? "http://127.0.0.1:4178/").origin;
async function verify(p) {
  const ready = () => p.waitForSelector("#saveStep:enabled");
  await p.route("**/rig.js", async (r) => {
    const a = await r.fetch();
    await r.fulfill({
      response: a,
      body: (await a.text()).replace(
        "const solved = solvePose",
        "const solved = window.solved = solvePose"
      ),
    });
  });
  await p.route("**/character-model.js", async (r) => {
    const a = await r.fetch();
    await r.fulfill({
      response: a,
      body: (await a.text()).replace("target = root;", "target = window.demo = root;"),
    });
  });
  await p.goto(site + "/gene/study/action.html");
  await ready();
  assert.equal(await p.inputValue("#skinning"), "native");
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
  await p.evaluate(async () => {
    const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
    window.base = (await new GLTFLoader().loadAsync("bases/base-female.vrm")).scene;
  });
  await p.click('[data-shot="leftElbow"]');
  // Drive the actual T-pose VRM directly, composing the workshop rotations
  // with the arm-lowering rotations before doing a single skinning pass.
  for (const [pose, phase] of [
    ["挥手", 8],
    ["待机", 25],
    ["思考", 50],
  ]) {
    await p.selectOption("#pose", pose);
    await p.locator("#phase").evaluate((e, phase) => {
      e.value = phase;
      e.dispatchEvent(new Event("input", { bubbles: true }));
    }, phase);
    const result = await p.evaluate(async () => {
      const T = await import("three");
      const { limbs, chest } = window.solved;
      const { anchors } = await import("/gene/study/rig.js");
      const { sides } = anchors({});
      const bone = (n) => base.getObjectByName("J_Bip_" + n);
      const head = bone("C_Head").getWorldPosition(new T.Vector3());
      const convert = (m) => {
        const q = new T.Quaternion().setFromRotationMatrix(m);
        return new T.Quaternion(-q.x, q.y, -q.z, q.w);
      };
      bone("C_Chest").quaternion.copy(convert(chest));
      const stats = [];
      for (const [i, side] of ["R", "L"].entries()) {
        const sign = i ? 1 : -1;
        const arm = new T.Quaternion().setFromEuler(new T.Euler(0, 0, sign * 1.23));
        const lower = new T.Quaternion().setFromEuler(new T.Euler(-0.54, 0, -sign * 0.075, "ZXY"));
        const upperQ = convert(limbs[i].humerus).multiply(arm);
        const lowerQ = convert(limbs[i].forearm).multiply(arm).multiply(lower);
        const clavicle = limbs[i].clavicle;
        const shoulder = bone(side + "_Shoulder").quaternion.identity();
        if (clavicle) shoulder.set(-clavicle.x, clavicle.y, -clavicle.z, clavicle.w);
        bone(side + "_UpperArm")
          .quaternion.copy(shoulder)
          .invert()
          .multiply(upperQ);
        bone(side + "_LowerArm")
          .quaternion.copy(upperQ)
          .invert()
          .multiply(lowerQ);
        const elbow = bone(side + "_LowerArm").getWorldPosition(new T.Vector3());
        const wrist = bone(side + "_Hand").getWorldPosition(new T.Vector3());
        const project = (v) =>
          new T.Vector3((head.x - v.x) * 600, 848 + (v.y - head.y) * 600, (head.z - v.z) * 600);
        stats.push({
          count: 0,
          max: 0,
          elbow: project(elbow).distanceTo(
            sides[i].elbow.applyMatrix4(limbs[i].humerus).applyMatrix4(chest)
          ),
          wrist: project(wrist).distanceTo(
            sides[i].wrist.applyMatrix4(limbs[i].forearm).applyMatrix4(chest)
          ),
        });
      }
      base.updateMatrixWorld(true);
      base.traverse((m) => {
        if (
          !m.isSkinnedMesh ||
          m.geometry.index.count !== 13080 ||
          !m.material.name.includes("Body_00_SKIN")
        )
          return;
        const a = m.geometry.attributes,
          p = demo.getObjectByName("VRoidBody").geometry.attributes.position;
        [...new Set(m.geometry.index.array)].forEach((id, i) => {
          const pos = new T.Vector3().fromBufferAttribute(a.position, id);
          const stat = stats[+(pos.x < 0)];
          const influences = [];
          for (let j = 0; j < 4; j++)
            if (a.skinWeight.getComponent(id, j) > 0)
              influences.push(m.skeleton.bones[a.skinIndex.getComponent(id, j)].name);
          if (
            !influences.some((n) => n.endsWith("_UpperArm")) ||
            !influences.some((n) => n.endsWith("_LowerArm"))
          )
            return;
          m.applyBoneTransform(id, pos);
          const ref = new T.Vector3(
            (head.x - pos.x) * 600,
            848 + (pos.y - head.y) * 600,
            (head.z - pos.z) * 600
          );
          const actual = new T.Vector3().fromBufferAttribute(p, i).multiplyScalar(500);
          stat.count++;
          stat.max = Math.max(stat.max, ref.distanceTo(actual));
        });
      });
      bone("C_Chest").quaternion.identity();
      return stats;
    });
    console.log(pose, result);
    for (const { count, max, elbow, wrist } of result)
      assert.ok(count === 115 && max < 0.001 && elbow < 0.03 && wrist < 0.03);
  }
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
