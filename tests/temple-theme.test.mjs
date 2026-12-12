import test from "node:test";
import assert from "node:assert/strict";
import { getTempleTheme } from "../src/utils/templeTheme.js";

test("精炼 25 级及以下保留原圣殿配色", () => {
  for (const [Level, color] of [[1, "gray-400"], [2, "yellow-500"], [3, "purple-500"]]) {
    for (const Refine of [undefined, 0, 25]) {
      const theme = getTempleTheme({ Level, Refine });
      assert.equal(theme.border, `border-${color}`);
      assert.equal(theme.label, `bg-${color} text-white`);
    }
  }
});

test("精炼 26 级起使用白金边框及文字底色，保留进度条颜色", () => {
  for (const Refine of [26, 50]) {
    const theme = getTempleTheme({ Level: 3, Refine });
    assert.equal(theme.border, "tg-platinum-frame");
    assert.equal(theme.label, "tg-platinum-label");
    assert.equal(theme.color, getTempleTheme({ Level: 3 }).color);
  }
});
