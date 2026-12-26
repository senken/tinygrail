const { chromium } = require("playwright");
const assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({
    channel: "msedge",
    args: [
      ...(process.argv.includes("--discrete") ? ["--force-high-performance-gpu"] : []),
      ...(process.argv.includes("--uncap")
        ? ["--disable-frame-rate-limit", "--disable-gpu-vsync"]
        : []),
    ],
  });
  try {
    const p = await b.newPage({ viewport: { width: 1440, height: 1000 } });
    p.setDefaultTimeout(60000);
    const errors = [];
    p.on("pageerror", (e) => {
      errors.push(e.message);
      console.log(e.stack?.slice(0, 300));
    });
    p.on("console", (m) => {
      if (m.type() === "error") console.log(m.text().slice(0, 150));
    });
    await p.goto((process.argv[2] || "http://127.0.0.1:4178") + "/gene/study/realtime.html");
    const ready = async () => {
      await p.waitForFunction(
        () =>
          !document.querySelector("#player").disabled ||
          document.querySelector("#status").classList.contains("error")
      );
      console.log(await p.innerText("#status"));
      assert.equal(await p.locator("#status.error").count(), 0);
    };
    await ready();
    await p.uncheck("#sound");
    if (process.argv.includes("--single")) await p.uncheck("#compare");
    if (process.argv.includes("--cpu")) {
      await p.selectOption("#backend", "CPU");
      await ready();
    }
    if (process.argv.includes("--raw")) await p.selectOption("#motion", "raw");
    console.log(await p.innerText("#device"));
    if (process.argv.includes("--lite")) {
      await p.selectOption("#model", "lite");
      await ready();
    }
    const duration = Number(process.argv[3] || 6);
    const play = async (label) => {
      await p.waitForTimeout(300);
      await p.click("#restart");
      await p.waitForFunction(
        (s) =>
          document.querySelector("#input").currentTime >= s ||
          document.querySelector("#status").classList.contains("error"),
        duration
      );
      await p.evaluate(() => {
        if (!document.querySelector("#input").paused) document.querySelector("#play").click();
      });
      await p.waitForTimeout(450);
      const stats = await p.evaluate(() =>
        Object.fromEntries(
          [
            ...document.querySelectorAll(
              "#metrics strong,#status,#period,#detail,#liveTime,#refTime"
            ),
          ].map((e) => [e.id, e.innerText])
        )
      );
      console.log(label, JSON.stringify(stats));
      if (process.env.RT_SCREEN)
        await p.screenshot({ path: process.env.RT_SCREEN + label + ".png", fullPage: true });
      assert.ok(parseFloat(stats.period) >= duration - 0.5, stats.period);
      if (label === "compare") {
        assert.ok(+stats["m-handsFps"] > 0 && +stats["m-faceFps"] > 0);
        if (!process.argv.includes("--raw") && duration >= 5)
          assert.ok(+stats["m-draw"] > +stats["m-observed"]);
      }
      if (label === "compare" && !process.argv.includes("--single"))
        assert.ok(Number.isFinite(+stats["m-angle"]) && Number.isFinite(+stats["m-distance"]));
      assert.ok(+stats["m-draw"] > 0 && +stats["m-latency"] > 0);
      assert.equal(await p.locator("#status.error").count(), 0);
    };
    await play("compare");
    if (process.argv.includes("--modes")) {
      for (const mode of ["raw", "smooth", "predict"]) {
        await p.selectOption("#motion", mode);
        await play(mode);
      }
    }
    if (process.argv.includes("--seek")) {
      await p.selectOption("#delay", "80");
      await p.locator("#seek").evaluate((s) => {
        s.value = 23;
        s.dispatchEvent(new Event("input"));
      });
      await p.waitForFunction(() =>
        document.querySelector("#liveTime").textContent.startsWith("0:23")
      );
      await p.selectOption("#clip", "kz30");
      await ready();
      await play("low");
    }
    if (process.argv.includes("--bench")) {
      await p.uncheck("#compare");
      await play("single");
      await p.check("#compare");
      await p.uncheck("#hands");
      await ready();
      await p.uncheck("#face");
      await ready();
      await play("body");
    }
    if (process.argv.includes("--cache")) {
      await p.selectOption("#clip", "BV1KzUDzbEiu-1");
      await ready();
      await play("cached");
      assert.ok(Number.isFinite(+(await p.innerText("#m-angle"))));
      await p.selectOption("#clip", "BV1KzUDzbEiu-1-q32");
      await ready();
      await play("untracked");
      assert.equal(await p.innerText("#m-angle"), "—");
    }
    assert.deepEqual(errors, []);
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
