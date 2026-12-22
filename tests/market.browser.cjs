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
      const Items = Array.from({ length: 25 }, (_, i) => ({
        Id: i + 3589,
        CharacterId: i + 3589,
        Name: ["梅德尔", "非常非常长的角色名字测试", "梅德尔"][i % 3],
        Icon: "",
        Level: 3,
        MarketValue: 98765432,
        Current: 123.45,
        Price: 88,
        State: 2500,
        Total: i ? 475000 : 650000,
        Users: i ? 18 : 13,
        End: new Date(Date.now() + 7200000).toISOString(),
        Rate: 2.45,
        Fluctuation: i % 2 ? -0.1234 : 0.0545,
        Change: 2350,
        Bids: 340,
        Asks: 121,
      }));
      $.ajax = async ({ url }) => {
        const path = new URL(url).pathname;
        let Value;
        if (path.includes("user/assets")) Value = { Id: 1, Name: "test", Nickname: "测试" };
        else if (path.includes("chara/mvi/"))
          Value = Items.map((row, i) => ({ ...row, Id: i + 1 }));
        else if (/chara\/(mvc|mrc)\//.test(path)) Value = Items;
        else if (path.includes("chara/user/chara")) Value = { Items };
        else if (path.includes("auction/list"))
          Value = [{ CharacterId: 3589, Price: 95, Amount: 300, Type: 980, State: 5 }];
        else if (path.includes("delist/chara"))
          Value = { Items: Items.map((row, i) => ({ ...row, Level: 0, ZeroCount: 3 - (i % 3) })) };
        else return { State: 1, Message: "test" };
        return { State: 0, Value };
      };
    });
    await p.addScriptTag({ path: "dist/userscript.user.js" });
    const tab = (name) => p.getByRole("button", { name, exact: true }).first().click();
    const cards = p.locator(".tg-market-card:visible");
    for (const [name, expected] of [
      ["交易榜单", /总市值/],
      ["最大涨幅", /\+5.45%/],
      ["英灵殿", /我的出价/],
      ["幻想乡", /持股占比/],
      ["ICO", /资金已达标/],
      ["ST", /下次仍为零级将退市/],
    ]) {
      await tab(name);
      await cards.first().getByText(expected).first().waitFor();
      for (const index of [0, 2]) {
        const title = "#" + (3589 + index) + " -「梅德尔」";
        assert.equal(await cards.nth(index).getByTitle(title).textContent(), title);
      }
      if (name === "ICO") {
        assert.match(await cards.first().innerText(), /差 2 人/);
        assert.match(await cards.nth(1).innerText(), /人数已达标/);
      }
      if (name === "ST") assert.doesNotMatch(await cards.first().innerText(), /底价|竞拍/);
      for (const width of [1280, 360]) {
        await p.setViewportSize({ width, height: 850 });
        await p.evaluate(
          (dark) => (document.documentElement.dataset.theme = dark ? "dark" : "light"),
          width === 360
        );
        assert.ok(
          await cards.evaluateAll((list) =>
            list.every((el) => el.scrollWidth <= el.clientWidth + 1)
          ),
          name
        );
        if (process.env.PREVIEW && width === 1280 && !["最大涨幅", "幻想乡"].includes(name))
          await cards.first().evaluate((el, name) => {
            (window.previews ??= []).push([name, el.cloneNode(true)]);
          }, name);
      }
    }

    if (process.env.PREVIEW) {
      await p.setViewportSize({ width: 800, height: 720 });
      await p.evaluate(() => {
        document.documentElement.dataset.theme = "light";
        const grid = document.querySelector(".tg-market-grid");
        grid.style.cssText =
          "grid-template-columns:repeat(2,330px);gap:16px;padding:18px;width:max-content;background:white";
        grid.replaceChildren(
          ...window.previews.map(([name, card]) => {
            const box = document.createElement("div");
            const title = document.createElement("div");
            title.style.cssText = "font:600 14px system-ui;margin-bottom:8px";
            title.textContent = name;
            box.append(title, card);
            return box;
          })
        );
      });
      await p.mouse.move(0, 0);
      await p.locator(".tg-market-grid:visible").first().screenshot({ path: process.env.PREVIEW });
    }
    console.log("PASS");
  } finally {
    await b.close();
  }
})();
