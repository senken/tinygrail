// node verify-knee.mjs
import assert from "node:assert/strict";
import { Matrix4, Vector3, MathUtils } from "three";
import { kneeSweep } from "./gene/study/rig.js";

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
      const tip = front.clone().applyMatrix4(new Matrix4().makeRotationX(angle / 2));
      close(flex(front.add(knee), 0), tip.add(knee).applyMatrix4(thigh));
      // Check that the back of the knee passes through the fold in order.
      const across = new Vector3(0, -1, 0)
        .applyMatrix4(new Matrix4().makeRotationX(angle / 2))
        .transformDirection(thigh);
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
