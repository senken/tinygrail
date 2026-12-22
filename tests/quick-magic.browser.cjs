// Optional browser smoke test after Rollup. Requires Playwright and the local jQuery file.
// Set BROWSER_PATH and JQUERY_PATH to override Chromium and the sibling server checkout.
// Block external traffic before loading the production bundle.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({ executablePath: process.env.BROWSER_PATH });
  try {
    const p = await b.newPage();
    p.setDefaultTimeout(5000);
    await p.route("**/*", (r) =>
      r.request().isNavigationRequest()
        ? r.fulfill({
            contentType: "text/html",
            body: '<!doctype html><html><body style="margin:0"></body></html>',
          })
        : r.abort()
    );
    await p.goto("https://tinygrail.com/rakuen/home");
    await p.addScriptTag({
      path:
        process.env.JQUERY_PATH ||
        "../tinygrail_core/SBWeb.Core/wwwroot/lib/jquery/dist/jquery.min.js",
    });
    await p.evaluate(() => {
      window.casts = [];
      const Icon = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
      const person = { Icon, Id: 22, Name: "白夜", Level: 1, UserAmount: 127, UserTotal: 150 };
      const temple = {
        CharacterId: 11,
        Name: "星野",
        Level: 2,
        CharacterLevel: 4,
        Assets: 810,
        Sacrifices: 1000,
      };
      $.ajax = async (o) => {
        const path = new URL(o.url).pathname;
        let Value;
        if (path.includes("user/assets"))
          Value = { Id: 1, Name: "me", Nickname: "试玩", Balance: 1000 };
        else if (path.endsWith("duel/status")) Value = { enabled: true, paid: true };
        else if (path.includes("user/item/"))
          Value = {
            TotalPages: 1,
            Items: [1, 5, 6].map((Id) => ({ Id, Amount: 4 - casts.length, Limit: 0 })),
          };
        else if (path.endsWith("/chara/list")) Value = [{ Id: 11, Icon }];
        else if (path.includes("user/temple/"))
          Value = {
            TotalPages: 2,
            Items: [
              temple,
              { ...temple, CharacterId: 33, Assets: 4 },
              { ...temple, CharacterId: 55, Assets: 1000, Level: 0 },
            ],
          };
        else if (path.includes("user/chara/")) Value = { TotalPages: 1, Items: [person] };
        else if (path.includes("search/character")) Value = [{ ...person, Id: 44, Name: "月光" }];
        else if (path.includes("/magic/")) {
          if (path.endsWith("/guidepost/11/22"))
            return { State: 1, Message: "今日已超过使用次数限制" };
          casts.push(path);
          await new Promise((resolve) => setTimeout(resolve, 100));
          Value = path.includes("stardust")
            ? "充能完成"
            : {
                ...person,
                Amount: 35,
                SellPrice: 12,
                Current: 12,
                Icon: "",
                Rate: 1,
                MarketValue: 100,
              };
        } else return { State: 1, Message: "mock" };
        return { State: 0, Value };
      };
    });
    const errors = [];
    p.on("pageerror", (e) => {
      // Plugin startup also loads optional libraries over the blocked network.
      if (
        !/^(?:(?:ECharts|SignalR|Fireworks)加载失败: 所有CDN都不可用|Failed to fetch)$/.test(
          e.message
        )
      )
        errors.push(e.message);
    });
    await p.addScriptTag({ path: "dist/userscript.user.js" });
    const first = p.locator(".qm-group").first().locator(".qm-row").first();
    const second = p.locator(".qm-group").last().locator(".qm-row").first();
    const cast = p.locator(".qm-cast");
    await p.click("#tg-magic-6");
    assert(
      await p
        .locator("#tg-magic-6")
        .evaluate(
          (b) =>
            b.getBoundingClientRect().top >=
            document.querySelector("#tg-rakuen-home-temple-duel").getBoundingClientRect().bottom
        )
    );
    await first.click();
    assert(await p.locator(".qm-group").first().locator(".qm-row").last().isDisabled());
    await second.click();
    await p.getByText("下一页", { exact: true }).click();
    assert(await cast.isDisabled());
    await first.click();
    await cast.click();
    await p.locator(".qm-result").waitFor();
    assert.match(await p.innerText(".qm-result"), /次数限制/);
    await first.click();
    await second.click();
    await p.fill('[aria-label="搜索目标角色"]', "月光");
    assert(await cast.isDisabled());
    await p.getByText("月光", { exact: true }).click();
    await cast.click();
    await p.locator(".qm-result").filter({ hasText: "获得" }).waitFor();
    assert.match(await p.innerText(".qm-6"), /剩余 3/);
    await p.keyboard.press("Escape");
    await p.setViewportSize({ width: 360, height: 740 });
    await p.click("#tg-magic-1");
    await first.click();
    await second.click();
    const mode = p.getByRole("checkbox", { name: "降塔" });
    assert(!(await mode.isChecked()));
    assert.equal(await p.locator(".tg-magic-actions svg").count(), 3);
    for (const row of [first, second]) await row.locator("img").waitFor();
    assert(await cast.isDisabled());
    await p.getByRole("button", { name: "最大", exact: true }).click();
    assert.match(await p.innerText(".qm-footer"), /127 股.*842/);
    assert(
      await p.locator(".tg-quick-magic").evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
    );
    await cast.click();
    await p.locator(".qm-result").waitFor();
    await first.click();
    await second.click();
    await p.fill('[aria-label="消耗股数"]', "16");
    await mode.check();
    assert.match(await p.innerText(".qm-footer"), /资产上限 1000 → 996/);
    const full = p.locator(".qm-group").first().locator(".qm-row").last();
    await full.click();
    assert.match(await p.innerText(".qm-footer"), /资产上限 1000 → 996\s*当前资产 1000 → 996/);
    await mode.uncheck();
    assert(await cast.isDisabled());
    assert(await full.isDisabled());
    await mode.check();
    await full.click();
    await p.getByRole("button", { name: "最大", exact: true }).click();
    assert.match(await p.innerText(".qm-footer"), /124 股[\s\S]*上限 1000 → 969/);
    await cast.click();
    await p.locator(".qm-result").waitFor();
    assert(!(await mode.isChecked()));
    await p.click(".qm-5");
    await first.click();
    await cast.click();
    await p.locator(".qm-result").waitFor({ state: "attached" });
    assert.deepEqual(await p.evaluate(() => casts), [
      "/api/magic/guidepost/11/44",
      "/api/magic/stardust/22/11/127/false",
      "/api/magic/stardust2/22/55/124/false",
      "/api/magic/chaos/11",
    ]);
    assert.deepEqual(errors, []);
    console.log("quick magic passed");
  } finally {
    await b.close();
  }
})();
