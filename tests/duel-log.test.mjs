import assert from "node:assert/strict";
import test from "node:test";
import {duelLogText, fillDuelNames} from "../src/modules/user-assets-log/duelLog.mjs";

const ticket = "0123456789abcdef0123456789abcdef";

test("对战奖励、购票、退款不显示票号，不改动原始流水", () => {
  const item = {Description: `圣殿对战 ${ticket} #555`, RelatedId: 8};
  assert.equal(duelLogText(item), "圣殿对战 #555");
  assert.equal(item.Description, `圣殿对战 ${ticket} #555`);
  for (const action of ["购票", "超时退款", "缺额退款"]) {
    assert.equal(duelLogText({Description: `圣殿对战${action} ${ticket}`}), "圣殿对战" + action);
  }
  const other = `活动奖励 ${ticket} #123`;
  assert.equal(duelLogText({Description: other}), other);
});

test("对战充能标明消耗的卡牌和目标主将，其他操作保留成交数量", () => {
  const Description = "圣殿对战充能 #123 +4，回收 2 股";
  assert.equal(duelLogText({Description, RelatedId: 555}), "圣殿对战充能 #555 → #123 +4，回收 2 股");
  assert.equal(duelLogText({Description}), Description);
  for (const action of ["成交", "融资"]) {
    const text = "圣殿对战" + action + " #123 × 8";
    assert.equal(duelLogText({Description: text, RelatedId: 999}), text);
  }
});

test("每页只查一次卡名，按 ID 对应乱序结果，保留未找到的角色链接", async () => {
  const links = [555, 123, 555, 444].map(id => ({id, link: {textContent: "#" + id}}));
  let calls = 0;
  await fillDuelNames(links, async ids => {
    calls++;
    assert.deepEqual(ids, [555, 123, 444]);
    return {success: true, data: [{Id: 123, Name: "主将"}, {CharacterId: 555, Name: "角色 #7"}]};
  });
  assert.equal(calls, 1);
  assert.deepEqual(links.map(x => x.link.textContent), ["「角色 #7」", "「主将」", "「角色 #7」", "#444"]);
});

test("没有对战卡牌时不发请求，查询失败仍保留原链接", async () => {
  await fillDuelNames([], () => assert.fail());
  const link = {textContent: "#555"};
  for (const request of [async () => ({success: false}), async () => { throw new Error("offline"); }]) {
    await fillDuelNames([{id: 555, link}], request);
    assert.equal(link.textContent, "#555");
  }
});
