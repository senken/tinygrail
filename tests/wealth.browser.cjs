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
      const rows = Array.from({ length: 105 }, (_, i) => ({
        Id: i + 1,
        Name: "test" + i,
        Nickname: ["海风", "月下的旅人", "夏日信箱", "青空", "远山有雾"][i % 5] + i,
        Avatar: "",
        AssetRank: i + 1,
        DividendRank: 105 - i,
        Assets: 150000000.55 - i * 1200000,
        Balance: 15000000,
        Frozen: 450000,
        Stocks: 114550000.55 - i * 1000000,
        Temples: 20000000 - i * 200000,
        LastIndex: [13, 0, 1, 4, 8][i] ?? i + 2,
        Share: 12345.55 * i,
        StockDividend: 12345.55 * i * ((i % 5) / 10),
        TempleDividend: 12345.55 * i * (0.9 - (i % 5) / 10),
        TaxReturn: 12345.55 * i * 0.1,
        Tax: i * 100,
      }));
      $.ajax = async (o) => {
        const u = new URL(o.url);
        const path = u.pathname;
        if (path.endsWith("/account/logout")) return { State: 0 };
        let Value;
        if (path.includes("user/assets")) Value = rows[4];
        else if (path.endsWith("/wealth"))
          Value = {
            Mine: rows[4],
            MaxDividend: rows[104].Share,
            Funds: { Bids: 450000, Ico: 0, Auctions: 0 },
            Updated: "2026-12-22T04:30:00Z",
            Items: o.data.mineOnly
              ? []
              : (o.data.sort === "assets" ? rows : [...rows].reverse()).slice(0, 100),
          };
        else if (path.includes("wealth/mine"))
          Value = {
            Owner: "test4",
            Updated: "2026-12-22T04:30:00Z",
            Items: [{ Id: 1, Name: "月白", Quantity: 100, Price: 12.34, Value: 1234 }],
            Total: 1,
            PageSize: 30,
          };
        else if (path.includes("chara/msrc/"))
          Value = [
            {
              Id: 1,
              Name: "角色股息" + path.split("/").at(-2),
              Rate: 4.2,
              Current: 123,
              Level: 1,
              MarketValue: 123000,
              Total: 1000,
              Icon: "",
              Fluctuation: 0,
              LastDeal: "2026-12-20",
            },
          ];
        else if (path.includes("refine/temple")) Value = { Items: [] };
        else return { State: 1, Message: "test" };
        return { State: 0, Value };
      };
    });
    await p.addScriptTag({ path: "dist/userscript.user.js" });
    await p.getByRole("button", { name: "我的资产", exact: true }).first().waitFor();
    assert.match(
      await p.locator("#tg-tabs-nav").first().innerText(),
      /我的资产\s+番市首富\s+精炼天梯\s+交易榜单/
    );
    const balance = p.locator("#tg-rakuen-home-balance");
    const shortAmount = await balance.innerText();
    await p.locator("#tg-rakuen-home-balance-toggle").click();
    assert.notEqual(await balance.innerText(), shortAmount);
    await p.locator("#tg-rakuen-home-balance-toggle").click();
    assert.equal(await balance.innerText(), shortAmount);
    const log = p.getByRole("button", { name: "资金日志", exact: true });
    assert.equal(await log.count(), 0);
    await balance.click();
    await log.waitFor();
    assert.equal(await balance.innerText(), shortAmount);
    await p.locator("dialog[open] .modal-box > form > button").click();
    await log.waitFor({ state: "hidden" });
    const logout = p.getByRole("button", { name: "退出登录", exact: true });
    assert.equal(await logout.count(), 0);
    await p.locator("#tg-rakuen-home-user-info .tg-avatar").click();
    await logout.click();
    await p.getByText("确定要退出登录吗？").waitFor();
    await p.getByRole("button", { name: "取消", exact: true }).click();
    await logout.waitFor();
    await p.locator("#tg-user-tinygrail > form > button").click();
    await logout.waitFor({ state: "hidden" });
    const tab = (t) => p.getByRole("button", { name: t, exact: true }).first().click();
    await tab("番市首富");
    await p.locator('.row[data-rank="1"]').waitFor();
    const checkRatio = async (selector, expected) => {
      const ratio = await p
        .locator(selector)
        .evaluate(
          (el) =>
            el.firstElementChild.getBoundingClientRect().width / el.getBoundingClientRect().width
        );
      assert.ok(Math.abs(ratio - expected) < 0.001);
    };
    const checkScale = async (rank, index, maxIndex) => {
      const assets = (i) => 150000000.55 - i * 1200000;
      await checkRatio(`.row[data-rank="${rank}"] .bar`, assets(index) / assets(maxIndex));
    };
    const badges = p.locator(".row .movement");
    assert.deepEqual(
      (await badges.allTextContents()).slice(0, 4).map((s) => s.trim()),
      ["▲12 名", "✦新上榜", "▼2 名", "持平"]
    );
    for (const theme of ["dark", "light"]) {
      await p.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
      const active = p.locator('.switch [aria-pressed="true"]');
      assert.ok(
        await active.evaluate(
          (button) =>
            getComputedStyle(button).backgroundColor !==
            getComputedStyle(button.parentElement).backgroundColor
        ),
        "选中按钮与切换栏底色应不同"
      );
      const colors = await badges.evaluateAll((nodes) =>
        nodes.slice(0, 4).map((n) => getComputedStyle(n).backgroundImage)
      );
      assert.equal(new Set(colors).size, 4);
      assert.ok(colors.slice(0, 3).every((value) => value.includes("linear-gradient")));
    }
    for (const width of [1120, 768, 712, 430, 375, 320]) {
      await p.setViewportSize({ width, height: 860 });
      await p.locator('.row[data-rank="1"]').waitFor();

      const layout = await p.locator("#tg-rakuen-home-user-info-box").evaluate((box) => {
        const rect = (selector) => box.querySelector(selector).getBoundingClientRect();
        const info = rect("#tg-rakuen-home-user-info");
        const actions = rect("#tg-rakuen-home-user-actions");
        const name = rect("a.tg-link");
        const forecast = rect("#tg-rakuen-home-test-button");
        return {
          sameLine:
            forecast.top < name.bottom &&
            name.top < forecast.bottom &&
            forecast.right <= info.right + 1,
          gap: actions.left - info.right,
        };
      });
      assert.ok(layout.sameLine);
      if (width === 1120) assert.ok(layout.gap >= 0 && layout.gap <= 24);
      await checkScale(1, 0, 0);
      await checkScale(20, 19, 0);
      const centers = await p.locator(".board-title h2, .board-title button").evaluateAll((nodes) =>
        nodes.map((node) => {
          const rect = node.getBoundingClientRect();
          return rect.top + rect.height / 2;
        })
      );
      assert.equal(centers.length, 4);
      assert.ok(Math.max(...centers) - Math.min(...centers) < 1, "榜名、切换与规则按钮同行");
      assert.ok(
        await p
          .locator(".board")
          .first()
          .evaluate((e) => e.scrollWidth <= e.clientWidth)
      );
    }
    await p.getByPlaceholder("搜索玩家").fill("远山有雾99");
    await checkScale(100, 99, 0);
    await p.getByPlaceholder("搜索玩家").fill("");
    await tab("排名规则");
    await p.getByText("查看时间折价公式").waitFor();
    await p.click("#close");
    await p.click("#detail");
    await p.getByText(/月白/).first().waitFor();
    await p.click("#how");
    await p.click("#back");
    await p.click("#close");
    await tab("最高股息");
    await p.waitForSelector('.row[data-rank="1"]');
    assert.match(await p.locator('.row[data-rank="1"]').innerText(), /104/);
    assert.equal(await badges.count(), 0);
    assert.equal(await p.locator(".head span:nth-child(4)").textContent(), "股息构成");
    for (const width of [1120, 712, 375, 320]) {
      await p.setViewportSize({ width, height: 860 });
      await checkRatio('.row[data-rank="1"] .bar', 1);
      await checkRatio('.row[data-rank="20"] .bar', 85 / 104);
      await checkRatio("#mine .bar", 1);
      await checkRatio('.row[data-rank="1"] .composition', 0.4);
      assert.ok(await p.locator(".board").evaluate((e) => e.scrollWidth <= e.clientWidth));
    }
    assert.match(await p.locator(".ratios").first().textContent(), /40.0%50.0%10.0%/);
    await p.getByPlaceholder("搜索玩家").fill("远山有雾99");
    await checkRatio('.row[data-rank="6"] .bar', 99 / 104);
    await p.getByPlaceholder("搜索玩家").fill("");
    await p.click("#locate");
    assert.match(await p.locator("dialog[open]").innerText(), /101/);
    assert.match(
      await p.locator("dialog[open]").textContent(),
      /持股股息40\.0%[\s\S]*19,752\.88[\s\S]*圣殿股息50\.0%[\s\S]*24,691\.10[\s\S]*新股返税10\.0%[\s\S]*4,938\.22[\s\S]*预计所得税[\s\S]*400\.00[\s\S]*预计税后收入[\s\S]*48,982\.20/
    );
    await p.keyboard.press("Escape");
    await tab("资产排名");
    await p.click("#locate");
    await p.click('.row[data-rank="1"]');
    assert.match(await p.locator("dialog[open]").textContent(), /持股股息—[\s\S]*圣殿股息—/);
    assert.equal(await p.locator(".lots").count(), 0);
    await p.keyboard.press("Escape");
    const shared = await p.locator("#tg-home-wealth").elementHandle();
    await tab("我的资产");
    assert.ok(
      await shared.evaluate(
        (el) => el.nextElementSibling?.id === "tg-rakuen-home-assets-tab" && el.isConnected
      )
    );
    assert.equal(await p.locator(".board:visible").count(), 0);
    const checkActions = async () => {
      const buttons = await p
        .locator("#mine button")
        .evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().top));
      assert.equal(buttons.length, 2);
      assert.equal(buttons[0], buttons[1]);
      assert.ok(await p.locator("#mine .line").evaluate((e) => e.scrollWidth <= e.clientWidth));
    };
    await checkActions();
    await tab("查看股息");
    assert.match(
      await p.locator("#mine:visible").textContent(),
      /股息排名.*101[\s\S]*持股股息40.0%[\s\S]*圣殿股息50.0%[\s\S]*新股返税10.0%/
    );
    for (const width of [320, 375, 712, 1120]) {
      await p.setViewportSize({ width, height: 860 });
      await checkActions();
      await checkRatio("#mine:visible .bar", 1);
      await checkRatio("#mine:visible .composition", 0.4);
    }
    await tab("查看资产");
    await p.click("#detail");
    await p.keyboard.press("Escape");
    await tab("番市首富");
    await p.waitForSelector(".board");
    assert.ok(await shared.evaluate((el) => el.isConnected));
    await tab("精炼天梯");
    assert.equal(await p.locator("#tg-home-wealth").count(), 0);
    await p.getByText("/ 精炼天梯").waitFor();
    await tab("交易榜单");
    await tab("最高股息");
    await p.locator('#tg-rakuen-home-trade-tab [data-character-id="1"]').waitFor();

    assert.match(await p.locator("#tg-rakuen-home-trade-tab").innerText(), /角色股息1/);
    await p.locator("#tg-rakuen-home-trade-pagination").getByText("2", { exact: true }).click();
    await p.getByText("#1 -「角色股息2」", { exact: true }).first().waitFor();
    await tab("最高市值");
    await tab("最大涨幅");
    await tab("最大跌幅");
    await tab("最高股息");
    await p.locator("#tg-rakuen-home-user-info .tg-avatar").click();
    await logout.click();
    await tab("退出");
    await logout.waitFor({ state: "hidden" });
    await balance.waitFor({ state: "hidden" });
    console.log("PASS");
  } finally {
    await b.close();
  }
})();
