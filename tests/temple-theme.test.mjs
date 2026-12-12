import test from "node:test";
import assert from "node:assert/strict";
import { canRefineTemple, getTempleGrade, getTempleTheme } from "../src/utils/templeTheme.js";

test("精炼 24 级及以下保留原圣殿配色", () => {
  for (const [Level, color] of [[1, "gray-400"], [2, "yellow-500"], [3, "purple-500"]]) {
    for (const Refine of [undefined, 0, 24]) {
      const theme = getTempleTheme({ Level, Refine });
      assert.equal(theme.border, `border-${color}`);
      assert.equal(theme.label, `bg-${color} text-white`);
    }
  }
});

test("精炼 25 级起使用白金边框及文字底色，保留进度条颜色", () => {
  for (const Level of [1, 2, 3]) {
    for (const Refine of [25, 26, 50]) {
      const theme = getTempleTheme({ Level, Refine });
      assert.equal(theme.border, "tg-platinum-frame");
      assert.equal(theme.label, "tg-platinum-label");
      assert.equal(theme.color, getTempleTheme({ Level }).color);
    }
  }
});

test("圣殿列表与卡面使用相同等级名称", () => {
  assert.deepEqual([1, 2, 3].map(Level => getTempleGrade({ Level, Refine: 0 })),
    ["光辉圣殿", "闪耀圣殿", "奇迹圣殿"]);
  for (const Refine of [1, 25, 26]) {
    assert.equal(getTempleGrade({ Level: 3, Refine }), "无限圣殿");
  }
});

test("精炼入口只向当前圣殿的主人开放，纯看图时隐藏", () => {
  const temple = { UserId: 321 };
  assert.equal(canRefineTemple(temple, { id: 321 }), true);
  assert.equal(canRefineTemple(temple, { id: 321 }, true), false);
  assert.equal(canRefineTemple(temple, { id: 123, type: 999 }), false);
  assert.equal(canRefineTemple(temple, null), false);
  assert.equal(canRefineTemple({}, {}), false);
});
