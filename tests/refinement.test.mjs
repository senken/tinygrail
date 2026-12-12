import test from "node:test";
import assert from "node:assert/strict";
import { rollup } from "rollup";
import { runInNewContext } from "node:vm";
import alias from "@rollup/plugin-alias";
import { fileURLToPath } from "node:url";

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
