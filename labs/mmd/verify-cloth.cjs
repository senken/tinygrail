// Run against the local action page in an isolated profile.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { contacts } = require("./verify-outfit.cjs");
const site = new URL(process.argv[2] ?? "http://127.0.0.1:4178/").origin;

async function verify(p) {
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.route("**/cloth-physics.js", (r) =>
    r.fulfill({
      contentType: "text/javascript",
      body: `
      import {clothPhysics as build} from "./cloth-physics.js?implementation";
      export function clothPhysics(root){
        window.demo=root;
        const solver=build(root);
        const pieces=["Skirt","Apron"].map(name=>root.getObjectByName(name)).filter(m=>m?.visible);
        const pos=m=>m.geometry.attributes.position.array;
        const base=pieces.map(m=>pos(m).slice());
        const rest=base.map(a=>a.slice());
        const materials=pieces.map(m=>[m.material,m.geometry.attributes.color]);
        window.strain=()=>pieces.map((m,k)=>{
          const a=pos(m),b=rest[k],stride=m.name==="Skirt"?181*3:43*3;
          if(m.material!==materials[k][0]||m.geometry.attributes.color!==materials[k][1])
            throw Error("strain overlay leaked into the model");
          const curve=(p,i)=>{
            let d=0;
            for(let j=i+stride;j<p.length;j+=stride)
              d+=Math.hypot(p[j]-p[j-stride],p[j+1]-p[j-stride+1],p[j+2]-p[j-stride+2]);
            return d;
          };
          let peak=0;
          for(let i=0;i<stride;i+=3){
            for(let j=i;j<i+3;j++)if(Math.abs(a[j]-b[j])>1e-6)throw Error("waist drift");
            peak=Math.max(peak,curve(a,i)/curve(b,i)-1);
          }
          const hem=a.length-stride;
          return {peak,lift:a[hem+1]-b[hem+1],forward:a[hem+2]-b[hem+2]};
        });
        const changed=(m,i)=>{
          const a=pos(m),b=base[i],width=m.name==="Skirt"?181:43;
          let peak=0;
          for(let j=0;j<a.length;j++){
            const d=Math.abs(a[j]-b[j])*500;
            if(!Number.isFinite(d)||d>110)throw Error(m.name+" invalid displacement "+d);
            if(j<width*3&&d>.001)throw Error(m.name+" waist moved "+d);
            if(j>=a.length-width*3)peak=Math.max(peak,d);
          }
          return peak;
        };
        window.measure=()=>pieces.map(changed);
        const capture=solver.capture;
        solver.capture=(...args)=>{
          capture(...args);
          pieces.forEach((m,i)=>base[i].set(pos(m)));
        };
        const advance=solver.advance;
        window.gustTest=([direction,start,bend=1])=>{
          if(start===0)solver.reset(0);
          for(let frame=start+1;frame<=start+3;frame++)
            advance(frame*1000/60,0,{wind:1,gust:1,direction,bend,fabric:1,fabricDrag:.95});
          return strain().map(r=>r.peak);
        };
        solver.advance=(...args)=>{
          const active=advance(...args);
          const a=pos(pieces[0]);
          for(let i=0;i<a.length;i+=181*3)
            for(let k=0;k<3;k++)
              if(Math.abs(a[i+k]-a[i+180*3+k])>1e-5)throw Error("open seam");
          window.motion=measure();
          return active;
        };
        return solver;
      }`,
    })
  );
  const ready = () => p.waitForSelector("#saveStep:enabled");
  const failures = [];
  let checks = 0;
  const check = async (tag) => {
    const skin = await p.evaluate(contacts, false);
    const apron = await p.evaluate(contacts, true);
    if (Object.keys(skin).length || Object.keys(apron).length) failures.push({ tag, skin, apron });
    checks++;
  };
  for (const style of ["whale", "summer"]) {
    await p.goto(site + "/gene/study/outfit.html");
    await ready();
    await p.selectOption("#style", style);
    await p.check("#apron");
    if (style === "summer") await p.uncheck("#wearHair");
    await p.click("#applyStep");
    await p.waitForURL("**/action.html");
    await ready();
    await p.click('[data-shot="dress"]');
    assert.ok(await p.isChecked("#clothMotion"));
    assert.ok(await p.isEnabled("#wind"));
    await p.uncheck("#clothMotion");
    await p.click("#strainView");
    let first;
    for (const name of ["平衡", "深蹲", "平衡"]) {
      await p.selectOption("#pose", name);
      await p.locator("#phase").fill("50");
      const result = await p.evaluate(() => strain());
      console.log(
        style,
        name,
        "max extension (%)",
        result.map((r) => (100 * r.peak).toFixed(2))
      );
      assert.ok(result.every((r) => r.peak < 0.02));
      assert.ok(result[0].lift > 0.008 && result[0].forward > 0.015);
      assert.match(await p.innerText("#strainStats"), /主裙.*围裙/);
      await check([style, name, "fixed"]);
      if (!first) first = result;
      else if (name === "平衡") assert.deepEqual(result, first);
    }
    // Compare the same material samples on both sides of the lifted
    // knee with the supporting hoop. Heights are in pattern units.
    const hem = async (gravity, bend, fold) =>
      p.evaluate(
        ([gravity, bend, fold]) => {
          const el = (id) => document.getElementById(id);
          el("gravity").value = gravity;
          el("bend").value = bend;
          el("fold").value = fold;
          el("gravity").dispatchEvent(new Event("input", { bubbles: true }));
          const m = demo.getObjectByName("Skirt").geometry.attributes.position;
          return [-30, 10, 50].map((angle) => 500 * m.getY(181 * 40 + ((180 + angle / 2) % 180)));
        },
        [gravity, bend, fold]
      );
    const hoop = await hem(0, 100, 100);
    const soft = await hem(100, 20, 100);
    const stiff = await hem(100, 180, 100);
    assert.ok(stiff[2] > soft[2] + 2);
    const flat = await hem(100, 100, 0);
    const normal = await hem(100, 100, 100);
    assert.notDeepEqual(flat, normal);
    const drop = hoop.map((y, i) => y - normal[i]);
    console.log(
      style,
      "hem drop",
      drop.map((v) => v.toFixed(1))
    );
    assert.ok(drop[0] > 8 && drop[2] > 8 && drop[1] < Math.min(drop[0], drop[2]) - 4);
    assert.deepEqual(await p.evaluate(() => strain()), first);
    await hem(140, 20, 150);
    await check([style, "softest"]);
    // Blow the hem into the knee. Check the inner lining as well as
    // the outer cloth after length and pleat constraints have run.
    for (let frame = 0; frame < 60; frame += 3) {
      await p.evaluate((start) => gustTest([90, start, 0.2]), frame);
      if (frame % 6 === 3) await check([style, "softest", frame + 3]);
    }
    await hem(100, 100, 100);
    if (style === "summer") {
      for (const direction of [180, 0, 90, -90]) {
        const peaks = [0, 0];
        for (let frame = 0; frame < 90; frame += 3) {
          const sample = await p.evaluate((args) => gustTest(args), [direction, frame]);
          sample.forEach((n, i) => (peaks[i] = Math.max(peaks[i], n)));
          assert.deepEqual(
            await p.evaluate(contacts, true),
            {},
            "apron contact at " + direction + "° frame " + (frame + 3)
          );
        }
        console.log(
          "gust",
          direction,
          "max extension (%)",
          peaks.map((v) => (100 * v).toFixed(2))
        );
        assert.ok(peaks.every((v) => v < 0.04));
      }
    }
    await p.click("#strainView");
    assert.ok(await p.isHidden("#strainStats"));
    await p.check("#clothMotion");
    await p.check("#wind");
    await p.waitForFunction(() => motion[0] > 5 && motion[1] > 2);
    await p.uncheck("#clothMotion");
    assert.deepEqual(await p.evaluate(() => measure()), [0, 0]);
    await p.check("#clothMotion");
    await p.locator("#windPower").fill("100");
    await p.locator("#windGust").fill("100");
    for (const pose of ["平衡", "摘星", "深蹲", "转圈"]) {
      await p.selectOption("#pose", pose);
      for (const direction of ["0", "180", "90", "-90"]) {
        await p.selectOption("#windDirection", direction);
        await p.waitForTimeout(320);
        await check([style, pose, direction]);
      }
    }
    await p.click("#resetHair");
    assert.deepEqual(await p.evaluate(() => measure()), [0, 0]);
    for (const pose of ["深蹲", "转圈"]) {
      await p.selectOption("#pose", pose);
      await p.click("#play");
      await p.waitForFunction(() => motion[0] > 1);
      await p.check("#wind");
      for (let i = 0; i < 12; i++) {
        await p.waitForTimeout(200);
        await check([style, pose, await p.inputValue("#phase")]);
      }
      await p.click("#play");
      await p.uncheck("#wind");
      await p.waitForFunction(() => measure().every((x) => x === 0));
    }
    await p.click("#clothSettings summary");
    await p.locator("#fabric").fill("76");
    await p.locator("#bend").fill("82");
    await p.locator("#fold").fill("115");
    await p.locator("#gravity").fill("94");
    await p.check("#wind");
    await p.waitForFunction(() => motion[0] > 3);
    await p.click("#saveStep");
    await ready();
    assert.match(await p.innerText("#saveState"), /本机已保存/);
    await p.reload();
    await ready();
    assert.equal(await p.inputValue("#fabric"), "76");
    assert.equal(await p.inputValue("#bend"), "82");
    assert.equal(await p.inputValue("#fold"), "115");
    assert.equal(await p.inputValue("#gravity"), "94");
    assert.ok(await p.isChecked("#wind"));
    await p.click("#resetHair");
    await hem(100, 100, 100);
    await p.click("#saveStep");
    await ready();
    console.log(style, checks, "samples so far", JSON.stringify(failures));
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(failures, []);
}
(async () => {
  const browser = await chromium.launch({ channel: process.env.HAIR_BROWSER ?? "msedge" });
  try {
    await verify(await browser.newPage({ viewport: { width: 1440, height: 960 } }));
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
