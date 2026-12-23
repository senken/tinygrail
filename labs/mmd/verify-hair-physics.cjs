// Observe actual step-6 hair buffers without adding hooks to the lab.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const site = new URL(process.argv[2] ?? "http://127.0.0.1:4178/").origin;

async function verify(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/hair-physics.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `
      import {hairPhysics as build} from "./hair-physics.js?implementation";
      export function hairPhysics(root){
        const solver=build(root);
        if(!solver) return;
        const locks=[];
        root.traverseVisible(m=>{
          const g=m.geometry;
          if(!g?.attributes.hairFlow) return;
          const {position,normal,hairFlow}=g.attributes;
          const tip=13*(position.count-2)/24+6;
          locks.push({name:m.name,tip,attrs:[position,normal,hairFlow].map(a=>[a.array,a.array.slice()])});
        });
        window.atRest=()=>locks.every(lock=>lock.attrs.every(([a,b])=>a.every((x,i)=>x===b[i])));
        window.peaks={};
        const advance=solver.advance;
        solver.advance=(...args)=>{
          const moving=advance(...args);
          for(const {name,attrs,tip} of locks){
            const [a,b]=attrs[0];
            for(let i=0;i<39;i++) if(a[i]!==b[i]) throw Error("root moved "+name);
            const offset=i=>a[3*tip+i]-b[3*tip+i];
            const d=Math.hypot(offset(0),offset(1),offset(2));
            if(!(d<180)) throw Error("unstable tip "+name);
            peaks[name]=Math.max(peaks[name]||0,d);
          }
          return moving;
        };
        return solver;
      }`,
    })
  );
  const action = site + "/gene/study/action.html";
  const ready = () => page.waitForSelector("#saveStep:enabled");
  const settled = async () => {
    await page.waitForFunction(() =>
      document.querySelector("#hairStatus").textContent.includes("静止")
    );
    assert.ok(await page.evaluate(() => atRest()), "positions, normals and hair tangents restored");
  };
  await page.goto(action);
  await ready();
  await settled();
  const box = await page.locator("#actor").boundingBox();
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.click('[data-shot="hair"]');
  await page.click('[data-angle="180"]');
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (const dx of [65, -75, 15]) await page.mouse.move(x + dx, y, { steps: 4 });
  await page.mouse.up();
  await settled();
  const peaks = await page.evaluate(() => window.peaks);
  assert.equal(Object.keys(peaks).length, 46);
  assert.ok(peaks["左后发外层 3"] > 20 && peaks["左内刘海"] < 12);
  assert.ok(peaks["呆毛"] > 2 && peaks["左长鬓发"] > 5);
  await page.click('[data-clip="转圈"]');
  assert.ok(
    await page.locator('[data-shot="hair"]').evaluate((el) => el.classList.contains("active"))
  );
  await page.evaluate(() => (window.peaks = {}));
  await page.click("#play");
  await page.waitForFunction(() => peaks["左后发外层 3"] > 10);
  await page.click("#play");
  await settled();
  await page.click('[data-clip="道歉"]');
  await page.evaluate(() => (window.peaks = {}));
  await page.click("#once");
  await page.waitForFunction(() => peaks["右后发外层 1"] > 3);
  await page.click("#resetHair");
  await page.uncheck("#hairMotion");
  assert.ok(await page.evaluate(() => atRest()));
  await page.click("#startFrame");
  await page.check("#hairMotion");
  await page.click("#hairSettings summary");
  await page.locator("#drag").fill("61");
  await page.click("#play");
  await page.waitForFunction(() => !atRest());
  await page.click("#saveStep");
  await ready();
  assert.match(await page.innerText("#saveState"), /本机已保存/);
  await settled();
  await page.reload();
  await ready();
  assert.equal(await page.inputValue("#drag"), "61");
  await settled();
  await page.goto(site + "/gene/study/outfit.html");
  await ready();
  await page.uncheck("#wearHair");
  await page.click("#saveStep");
  await ready();
  await page.goto(action);
  await ready();
  assert.ok(await page.isDisabled("#hairMotion"));
  assert.deepEqual(errors, []);
  console.log(
    "Verified hair roots, drag, turn, VMD, settling, toggle, save/reload and hidden hair"
  );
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
