// Run without a live server. Use verify-workflow.cjs with the LAN URL
// for browser and asset checks against the running lab.
import assert from "node:assert/strict";
import { test } from "node:test";
import { lanAccess } from "./lan.mjs";

const address = "192.168.1.41";
const host = address + ":4178";
const origin = "http://" + host;
const interfaces = { wifi: [{ address, cidr: address + "/26", internal: false }] };
const allow = lanAccess(address, interfaces);
const peer = "192.168.1.50";

test("LAN binding requires a private address assigned to a local interface", () => {
  for (const ip of ["0.0.0.0", "127.0.0.1", "203.0.113.1", "::"]) {
    assert.throws(() =>
      lanAccess(ip, { nic: [{ address: ip, cidr: ip + "/24", internal: false }] })
    );
  }
  assert.throws(() => lanAccess(peer, interfaces));
});

test("the LAN listener limits reads to its own subnet and address", () => {
  assert.ok(allow(peer, { host }, "GET"));
  assert.ok(allow(peer, { host }, "HEAD"));
  assert.ok(!allow("192.168.1.70", { host }, "GET"));
  assert.ok(!allow(peer, { host: "localhost:4178" }, "GET"));
  assert.ok(!allow(peer, { host, "sec-fetch-site": "cross-site" }, "GET"));
});

test("submissions need the exact origin on this interface", () => {
  assert.ok(allow(peer, { host, origin }, "POST"));
  assert.ok(!allow(peer, { host }, "POST"));
  assert.ok(!allow(peer, { host, origin: "http://127.0.0.1:4178" }, "POST"));
  assert.ok(!allow(peer, { host, origin }, "PUT"));
});
