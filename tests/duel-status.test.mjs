import test from "node:test";
import assert from "node:assert/strict";
import { auditAlert, readDuelStatus, startHint, ticketLabel } from "../src/modules/duel/status.mjs";

test("停购和个人额度用尽分别提示，恢复后管理员告警消失", () => {
  const paused = {paid:true, selling:false, accepting:true};
  assert.match(ticketLabel(paused, 0), /系统对账中/);
  assert.equal(ticketLabel({...paused, selling:true}, 0), "今日可用 0 份");
  assert.equal(ticketLabel({paid:false}, 0), "免费练习");
  assert.equal(auditAlert(paused), "");
  assert.match(auditAlert({...paused, monitor:true}), /暂停购票/);
  assert.equal(auditAlert({...paused, monitor:true, selling:true}), "");
});

test("新购、重试和免费开局分别说明扣款和断线恢复", () => {
  assert.match(startHint(true, false), /开局成功后将自动扣费.*关闭页面不会取消对战/);
  assert.match(startHint(false, true), /不重复扣费/);
  assert.match(startHint(false, false), /免费/);
});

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
