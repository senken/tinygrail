import assert from "node:assert/strict";
import { activity, due, targetRate } from "./gene/study/realtime-rate.mjs";
import { crops, recognizeHands } from "./gene/study/realtime-crop.mjs";

const body = Array.from({ length: 33 }, () => [0.5, 0.5, 0, 1]);
body[23][1] = body[24][1] = 0.75;
const aspect = 1600 / 2160;
let calm = activity(null, body, 0, aspect);
for (let n = 0; n < 50; n++) calm = activity(body, body, 0.04, aspect, calm);
assert.ok(targetRate("body", 60, 25, calm, true) < 15.01);
assert.ok(targetRate("hands", 12, 25, calm, true) < 4.01);
assert.ok(targetRate("face", 20, 25, calm, true) < 10.01);
assert.equal(targetRate("hands", 12, 25, calm, false), 12);
const gesture = structuredClone(body);
gesture[16][0] += 0.1;
const high = activity(body, gesture, 0.04, aspect, calm);
assert.equal(targetRate("hands", 12, 25, high, true), 12);
assert.ok(high.face < 0.01);
const lane = { next: -Infinity };
assert.equal(
  Array.from({ length: 250 }, (_, i) => i / 25).filter((t) => due(lane, t, 12)).length,
  120
);
lane.busy = true;
assert.equal(due(lane, 20, 12), false);

// A right-pointing hand rotates to point upwards in its tile. Verify
// that the inverse maps both image and world coordinates back to the right.
body[18][0] = body[20][0] = 0.56;
body[15][3] = 0;
const boxes = crops("hands", body, 1600, 2160);
const [x, y, s, theta] = boxes[0];
const wide = crops("hands", body, 1600, 2160, false);
assert.equal(wide[0][3], 0);
assert.ok(wide[0][2] > s);
assert.ok(wide[0][0] >= 0 && wide[0][0] + wide[0][2] <= 1600);
assert.ok(Math.abs(theta - Math.PI / 2) < 1e-6);
const tracker = {
  detectForVideo: () => ({
    landmarks: [[{ x: 0.5, y: 0.25, z: 0 }]],
    worldLandmarks: [[{ x: 0, y: -1, z: 0 }]],
  }),
};
const [p] = recognizeHands(
  [tracker],
  { getContext: () => ({ drawImage() {} }) },
  null,
  body,
  boxes,
  1600,
  2160,
  10,
  (image, world) => ({ image, world }),
  (_, ps) => ps
);
assert.ok(Math.abs(p.image[0].x * 1600 - x - 0.75 * s) < 1e-6);
assert.ok(Math.abs(p.image[0].y * 2160 - y - 0.5 * s) < 1e-6);
assert.ok(Math.abs(p.world[0].x - 1) < 1e-6);
for (const k of [0, 7, 8]) body[k] = [0.99, 0, 0, 1];
const [u, v, size] = crops("face", body, 1600, 2160)[0];
assert.equal(u + size, 1600);
assert.equal(v, 0);
console.log("Adaptive scheduling, hand reprojection and face bounds passed");
