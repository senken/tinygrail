// node verify-knee.mjs
import assert from "node:assert/strict";
import { BufferGeometry, Float32BufferAttribute, Matrix4, Vector3, MathUtils } from "three";
import { kneeSweep, kneeFairing } from "./gene/study/rig.js";

const thigh = new Matrix4().makeRotationX(-0.75).setPosition(0, 10, 30);
for (const side of [-1, 1]) {
  for (const scale of [0.9, 1, 1.1]) {
    const knee = new Vector3(side * 34, 326, 2);
    const hip = knee.clone().add(new Vector3(0, 211 * scale, 0));
    const ankle = knee.clone().add(new Vector3(0, -249 * scale, 0));
    const pivot = knee.clone().applyMatrix4(thigh);
    for (const degrees of [1, 44, 62, 84, 86, 110, 130]) {
      const angle = MathUtils.degToRad(degrees);
      const turn = new Matrix4().makeRotationX(angle);
      turn.setPosition(knee.clone().sub(knee.clone().applyMatrix4(turn)));
      const shin = thigh.clone().multiply(turn);
      const flex = kneeSweep({ hip, knee, ankle }, thigh, shin);
      const close = (a, b) =>
        assert.ok(a.distanceTo(b) < 1e-6, `${degrees}° side ${side} scale ${scale}`);
      close(flex(knee.clone(), 0), pivot);
      close(flex(hip.clone(), -211 * scale), hip.clone().applyMatrix4(thigh));
      close(flex(ankle.clone(), 249 * scale), ankle.clone().applyMatrix4(shin));
      const front = new Vector3(0, 0, 26 * scale);
      const relief = 4 * (460 / 260) * scale * Math.sin(angle / 2) ** 2;
      const tip = front
        .clone()
        .setLength(front.length() + relief)
        .applyMatrix4(new Matrix4().makeRotationX(angle / 2));
      close(flex(front.add(knee), 0), tip.add(knee).applyMatrix4(thigh));
      // Check that the back of the knee passes through the fold in order.
      const across = new Vector3(0, -1, 0)
        .applyMatrix4(new Matrix4().makeRotationX(angle / 2))
        .transformDirection(thigh);
      // The front transition must not stretch the cap into a broad arc.
      const patch = [-7, 7].map((offset) => {
        const d = offset * scale;
        return flex(knee.clone().add(new Vector3(0, -d, 26 * scale)), d)
          .sub(pivot)
          .dot(across);
      });
      assert.ok(patch[0] < 0 && patch[1] > 0, "cap slipped past the pivot");
      assert.ok(patch[1] - patch[0] < 24 * scale, "cap stretched");
      let last = -Infinity;
      for (let i = -110; i <= 110; i++) {
        const d = i * scale;
        const v = knee.clone().add(new Vector3(0, -d, -31 * scale));
        const distance = flex(v, d).sub(pivot).dot(across);
        assert.ok(distance > last, `Fold reversed at ${degrees}°, d=${d}`);
        last = distance;
      }
    }
  }
}
console.log("Verified both knee pivots, patellar radius, crease order and leg endpoints");

// A strip with a crease at the UV seam, plus a front vertex outside the mask.
const mesh = new BufferGeometry();
const rest = [
  [0, 13, -30],
  [0, 13, -30],
  [-10, 25, -28],
  [10, 25, -28],
  [-10, -25, -28],
  [10, -25, -28],
  [-10, 25, 30],
  [10, 25, 30],
  [0, 0, 26],
];
const positions = new Float32BufferAttribute(
  rest.flat().map((v) => v / 500),
  3
);
mesh.setAttribute("position", positions);
// Front faces must not connect directly through the leg to the back strip.
mesh.setIndex([0, 2, 3, 1, 5, 4, 6, 7, 8]);
const fair = kneeFairing(
  mesh,
  rest.map(([, y]) => ({ leg: true, side: 0, kneeDistance: -y })),
  { sides: [{ knee: new Vector3(), hip: new Vector3(0, 211, 0), ankle: new Vector3(0, -249, 0) }] }
);
const lateral = new Vector3(1, 0, 0);
positions.setZ(0, -0.08);
positions.setZ(1, -0.08);
const original = positions.array.slice();
fair([{ lateral, bendGain: 0 }]);
assert.deepEqual(positions.array, original);
fair([{ lateral, bendGain: 1, crease: new Vector3() }]);
const point = (i) => new Vector3().fromBufferAttribute(positions, i);
const rounded = point(0).z;
positions.array.set(original);
fair([{ lateral, bendGain: 1, crease: new Vector3(0, 0, 0.016) }]);
assert.ok(Math.abs(point(0).z - rounded - 0.016) < 1e-6, "fold depth changed");
assert.ok(point(0).z > Math.max(point(2).z, point(4).z), "fold lost between thigh and calf");
assert.deepEqual(point(0), point(1), "seam opened");
assert.deepEqual(positions.array.slice(-3), original.slice(-3), "front moved");
for (let i = 0; i < rest.length; i++) assert.equal(point(i).x, original[3 * i], "width changed");
console.log("Verified knee smoothing, straight pose, seam, front and width");
