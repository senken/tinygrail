import test from "node:test";
import assert from "node:assert/strict";
import { readDuelStatus } from "../src/modules/duel/status.mjs";

const enabled = {enabled: true, paid: true};
const disabled = {enabled: false, paid: false};

test("Bangumi 的旧版 jqXHR 没有 catch 也能读取对战状态", async () => {
  let request;
  const status = await readDuelStatus((...args) => {
    request = args;
    return {then(done) { done({State: 0, Value: enabled}, "success", this); return this; }};
  });
  assert.deepEqual(request, ["duel/status", {}, {timeout: 5000}]);
  assert.deepEqual(status, enabled);
});

test("首页保留服务端返回的开放、仅练习和关闭状态", async () => {
  for (const Value of [enabled, {enabled: true, paid: false}, disabled]) {
    assert.deepEqual(await readDuelStatus(async () => ({State: 0, Value})), Value);
  }
});

test("旧版 jqXHR 超时、请求异常或响应无效时安全关闭入口", async () => {
  for (const get of [
    () => ({then(done, fail) { fail(this, "timeout"); return this; }}),
    () => { throw new Error("request failed"); },
    async () => { throw new Error("offline"); },
    async () => ({State: 1, Value: enabled}),
    async () => ({State: 0, Value: null})
  ]) assert.deepEqual(await readDuelStatus(get), disabled);
});
