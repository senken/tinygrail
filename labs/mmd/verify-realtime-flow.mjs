import assert from "node:assert/strict";
import { flowPoint, pyramid, createFlow } from "./gene/study/realtime-flow.mjs";
const pattern = (x, y) =>
  110 + 60 * Math.sin(x * 0.32) + 50 * Math.cos(y * 0.39) + 20 * Math.cos((x + y) * 0.2);
const field = (dx, dy) =>
  pyramid(
    Float32Array.from({ length: 96 * 96 }, (_, i) =>
      pattern((i % 96) - dx, Math.floor(i / 96) - dy)
    )
  );
const a = field(0, 0);
for (const [x, y] of [
  [0, 0],
  [3, -2],
  [-4, 2],
  [1.5, -0.5],
]) {
  const [u, v] = flowPoint(a, field(x, y), 43, 40);
  assert.ok(Math.hypot(u - x, v - y) < 0.25);
}
const flat = pyramid(new Float32Array(96 * 96));
assert.equal(flowPoint(flat, flat, 42, 42), null);
assert.equal(flowPoint(a, flat, 42, 42), null);
assert.equal(flowPoint(a, a, 1, 1), null);

// Simulate a hand detector arriving two video frames late. Keep the image
// static inside the moving wrist crop to isolate translation and seed age.
const pixels = Uint8ClampedArray.from({ length: 192 * 96 * 4 }, (_, i) =>
  pattern(Math.floor(i / 4) % 96, Math.floor(i / 768))
);
globalThis.OffscreenCanvas = class {
  getContext() {
    return {
      drawImage() {},
      getImageData() {
        return { data: pixels };
      },
    };
  }
};
const flow = createFlow((_, p) => p);
const body = Array.from({ length: 33 }, () => [0.5, 0.5, 0, 1]);
const observe = (i, epoch = 1) =>
  flow.observe(
    null,
    body.map((p) => [p[0] + i * 0.005, ...p.slice(1)]),
    { time: i / 25, epoch, session: 1, width: 720, height: 720 }
  );
const hand = Array.from({ length: 21 }, (_, i) => [
  0.5 + i * 0.001,
  0.5 - i * 0.002,
  0,
  1,
  0.001 * i,
  -0.003 * i,
  0,
]);
for (let i = 0; i <= 2; i++) assert.equal(observe(i)[0], null);
flow.seed({ time: 0, epoch: 1, session: 1, palms: [hand, null] });
const [tracked, other] = observe(3);
assert.equal(other, null);
assert.ok(Math.abs(tracked.points[0][0] - 0.515) < 0.001);
assert.ok(tracked.quality > 0);
for (let i = 4; i < 10; i++) observe(i);
assert.equal(observe(10)[0], null);
assert.equal(observe(11, 2)[0], null);
console.log("Flow translation, rejection, delayed detection, expiry and reset passed");
