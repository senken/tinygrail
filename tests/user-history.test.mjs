import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { fileURLToPath } from "node:url";
import { rollup } from "rollup";
import alias from "@rollup/plugin-alias";

test("交易历史复用快照，统计接口只更新页数，统计失败可独立处理", async () => {
  const bundle = await rollup({
    input: fileURLToPath(new URL("../src/api/user.js", import.meta.url)),
    plugins: [alias({ entries: { "@src": fileURLToPath(new URL("../src", import.meta.url)) } })],
  });
  const { output } = await bundle.generate({ format: "iife", name: "api" });
  const calls = [];
  const replies = [
    { State: 0, Value: { SnapshotId: 708, Items: [{ Id: 707 }], CountPending: true, HasNextPage: true } },
    { State: 0, Value: { CountReady: true, TotalItems: 103, TotalPages: 3 } },
    { State: 0, Value: { SnapshotId: 708, CurrentPage: 3, HasNextPage: false } },
    { State: 1 },
  ];
  const sandbox = {
    URL, localStorage: { getItem: () => null },
    $: { ajax(options) { calls.push(options); return replies.shift(); } },
  };
  runInNewContext(output[0].code, sandbox);
  const { getUserTradeHistory, getUserTradeCount } = sandbox.api;
  const { data } = await getUserTradeHistory(701);
  assert.equal(data.countPending, true);
  assert.equal(data.items[0].Id, 707);
  const count = await getUserTradeCount(701, data.snapshotId, 48);
  assert.equal(count.totalItems, 103);
  assert.equal(count.countReady, true);
  assert.ok(calls[1].url.endsWith("/user/history-count/701/708/48"));
  const last = await getUserTradeHistory(701, count.totalPages, 48, data.snapshotId);
  assert.ok(calls[2].url.endsWith("/user/history/701/3/48"));
  assert.equal(calls[2].data.snapshotId, 708);
  assert.equal(last.data.hasNextPage, false);
  await assert.rejects(getUserTradeCount(701, 708, 48));
});
