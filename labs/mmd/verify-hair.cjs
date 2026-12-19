// Local optical regression checks for the running contour lab.
// Requires Playwright and a WebGL 2 browser. No data leaves localhost.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
async function verify(p) {
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await p.goto("http://127.0.0.1:4178/contour.html");
  await p.waitForFunction(() => document.getElementById("hairInfo").textContent.includes("°"));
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
  assert.equal(matches, 60);
  await p.click("#reset");
  await p.waitForFunction(() => document.getElementById("bodyInfo").textContent.includes("Gene"));
  const render = () => p.locator("#hairCanvas").evaluate((c) => c.toDataURL());
  const initial = await render();
  await p.click("#matchHair");
  assert.ok(initial !== (await render()));
  await p.click("#matchHair");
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
        const scores = Array.from(document.querySelectorAll("#strandViews canvas"), (el) => {
          const d = el.getContext("2d").getImageData(0, 0, el.width, el.height).data;
          let both = 0,
            union = 0;
          for (let k = 0; k < d.length; k += 4) {
            if (d[k] === 69) both++;
            if (d[k] === 69 || d[k] === 235 || d[k] === 46) union++;
          }
          return both / union;
        });
        const train = hold ? scores.filter((v, k) => k !== 1 && k !== 3) : scores;
        return ((100 * train.reduce((a, b) => a + b, 0)) / train.length).toFixed(2);
      }, hold);
      assert.ok((await b.textContent()).includes(percent + "%"));
      console.log(i, await p.innerText("#strandStats"));
    }
    await p.click("#strandViews button:nth-child(4)");
    assert.equal(await p.inputValue("#hairAngle"), "-45");
  }
  await p.click("#reset");
  assert.ok(!(await p.isVisible("#strandResults")));
  assert.ok(initial === (await render()));
  await p.click("#gpuRun");
  await p.waitForFunction(() => document.querySelectorAll("#gpuRounds button").length === 7, null, {
    timeout: 90000,
  });
  console.log(await p.innerText("#gpuRounds"));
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
