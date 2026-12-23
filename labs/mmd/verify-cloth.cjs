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
        solver.capture=q=>{
          capture(q);
          pieces.forEach((m,i)=>base[i].set(pos(m)));
        };
        const advance=solver.advance;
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
    await p.check("#wind");
    await p.waitForFunction(() => motion[0] > 3);
    await p.click("#saveStep");
    await ready();
    assert.match(await p.innerText("#saveState"), /本机已保存/);
    await p.reload();
    await ready();
    assert.equal(await p.inputValue("#fabric"), "76");
    assert.ok(await p.isChecked("#wind"));
    await p.click("#resetHair");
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
