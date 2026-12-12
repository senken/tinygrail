import test from "node:test";
import assert from "node:assert/strict";
import { rollup } from "rollup";
import { runInNewContext } from "node:vm";
import alias from "@rollup/plugin-alias";
import { fileURLToPath } from "node:url";

test("精炼按服务端余额同步个人页面、交易弹窗和缓存，拒绝跨账号及无效更新", async () => {
  const bundle = await rollup({
    input: "balance-test",
    plugins: [
      {
        name: "balance-test",
        resolveId(id) {
          if (id === "balance-test" || id === "@src/utils/session.js") return id;
        },
        load(id) {
          if (id === "balance-test") return `
            export { syncCurrentUserBalance } from "@src/services/userAssetsSync.js";
            export { getOrCreateStore } from "@src/utils/store.js";
          `;
          if (id === "@src/utils/session.js") return `
            export const getCachedUserAssets = () => JSON.parse(localStorage.getItem("tinygrail:user-assets"));
          `;
        },
      },
      alias({ entries: { "@src": fileURLToPath(new URL("../src", import.meta.url)) } }),
    ],
  });
  const { output } = await bundle.generate({ format: "iife", name: "api" });
  await bundle.close();
  const user = { id: 7, name: "demo", balance: 99999, assets: 180000 };
  const cache = new Map([["tinygrail:user-assets", JSON.stringify(user)]]);
  const sandbox = { localStorage: { getItem: cache.get.bind(cache), setItem: cache.set.bind(cache) } };
  runInNewContext(output[0].code, sandbox);
  const { getOrCreateStore, syncCurrentUserBalance } = sandbox.api;
  const card = getOrCreateStore("rakuen-home:user-card", { ...user, authorized: true, abbreviateBalance: false });
  const page = getOrCreateStore("user-tinygrail:page:demo", { ...user, activeTab: 2 });
  const modal = getOrCreateStore("user-tinygrail:modal:demo", user);
  const trade = getOrCreateStore("character-box-modal-42:trade-content", { userAssets: user });
  const other = getOrCreateStore("character-box:73:page", { userAssets: { id: 8, balance: 100 } });
  let renders = 0;
  card.subscribe(() => renders++);
  for (const balance of [12345.67, 0]) {
    syncCurrentUserBalance(7, balance);
    syncCurrentUserBalance(7, balance);
    for (const store of [card, page, modal]) assert.equal(store.getState().balance, balance);
    assert.equal(trade.getState().userAssets.balance, balance);
    assert.deepEqual(JSON.parse(cache.get("tinygrail:user-assets")), { ...user, balance });
  }
  assert.equal(other.getState().userAssets.balance, 100);
  assert.equal(page.getState().activeTab, 2);
  assert.equal(card.getState().abbreviateBalance, false);
  syncCurrentUserBalance(8, 500);
  syncCurrentUserBalance(7, NaN);
  syncCurrentUserBalance(7, null);
  assert.equal(renders, 2);
  card.setState({ authorized: false });
  syncCurrentUserBalance(7, 500);
  assert.equal(card.getState().balance, 0);
  assert.equal(JSON.parse(cache.get("tinygrail:user-assets")).balance, 0);
});

test("精炼预览、历史和确认请求只使用新版接口，过期报价不得自动重试", async () => {
  const calls = [];
  const bundle = await rollup({
    input: fileURLToPath(new URL("../src/api/magic.js", import.meta.url)),
    plugins: [alias({ entries: { "@src": fileURLToPath(new URL("../src", import.meta.url)) } })],
  });
  const { output } = await bundle.generate({ format: "iife", name: "magic" });
  const sandbox = {
    URL,
    localStorage: { getItem: () => null },
    $: {
      ajax(options) {
        calls.push(options);
        return options.type === "GET"
          ? { State: 0, Value: { Quote: "legacy", Legacy: true } }
          : { State: 1, Message: "精炼状态已变化" };
      },
    },
  };
  runInNewContext(output[0].code, sandbox);
  const { fetchRefinement, refineCharacter } = sandbox.magic;
  const preview = await fetchRefinement(42);
  await fetchRefinement(42, 100);
  assert.equal(calls[0].cache, false);
  assert.equal(calls[1].data.before, 100);
  await assert.rejects(refineCharacter(42, 2, preview.Quote, true), /精炼状态已变化/);
  assert.deepEqual(
    calls.map((c) => c.type),
    ["GET", "GET", "POST"]
  );
  assert.ok(calls.every((c) => c.url.endsWith("/magic/refine/v2/42")));
  assert.equal(calls[2].timeout, 20000);
  assert.deepEqual(JSON.parse(calls[2].data), { Mode: 2, Quote: "legacy", AcceptLegacyRisk: true });
  await bundle.close();
});
