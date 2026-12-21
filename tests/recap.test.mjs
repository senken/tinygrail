import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";

const script = (file) =>
  readFileSync(new URL("../src/modules/rakuen-home/user-card/recap/" + file + ".js", import.meta.url), "utf8");
function report(overrides) {
  // Stop at chapter construction, before DOM navigation and image loading.
  const document = {
    createElement: () => ({
      get innerHTML() {
        return this.textContent.replaceAll("<", "&lt;");
      },
    }),
  };
  return runInNewContext(
    [
      script("sample"),
      "Object.assign(recap,overrides);",
      script("auction"),
      script("story").split("let current = 0;")[0],
      "({chapters:Object.fromEntries(chapters.map(([title,...parts])=>[title,parts.join('')])),badge:badges[0][0]})",
    ].join("\n"),
    { document, overrides }
  );
}
const empty = {
  monthly: Array(12).fill(0),
  active: 0,
  buys: 0,
  favorites: [],
  holding: null,
  holdings: 0,
  offerings: 0,
  newTemples: 0,
  weeks: 0,
  cash: Array(13).fill(0),
  auction: { records: [], bids: 0 },
  projects: [],
  listed: 0,
  magic: [0, 0, 0],
  prizes: 0,
  wins: 0,
  losses: 0,
  draws: 0,
};
test("新账号没有成交、持仓或角色时仍可查看纪念章和海报", () => {
  const { chapters, badge } = report(empty);
  assert.deepEqual(Object.keys(chapters), ["序章", "纪念章", "分享海报"]);
  assert.equal(badge, "初遇星光");
  assert.doesNotMatch(JSON.stringify(chapters), /NaN|undefined|从未缺席/);
});
test("仅卖出、仅出价未拍得，不展示买入榜或虚构成交", () => {
  const { chapters } = report({
    ...empty,
    monthly: [1],
    active: 1,
    firstBuy: false,
    bigBuy: false,
    auction: { bids: 1, edits: 0, cancels: 0, records: [] },
  });
  assert.match(chapters.最大成交, /卖出/);
  assert.match(chapters.年度拍卖, /暂未竞得/);
  assert.equal(chapters.心动角色, undefined);
});
test("全勤跟随统计日期，单角色名称作为文本呈现", () => {
  const { chapters, badge } = report({
    elapsed: 356,
    active: 355,
    favorites: [["<b>角色</b>", 1, 2, 1]],
    ties: 4,
  });
  assert.notEqual(badge, "全勤观星者");
  assert.match(chapters.心动角色, /&lt;b>/);
  assert.match(chapters.刮刮乐, /4<\/b> 条/);
  assert.equal(report({ elapsed: 356, active: 356 }).badge, "全勤观星者");
});
