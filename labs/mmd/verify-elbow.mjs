// node verify-elbow.mjs — a rounded silhouette alone can hide a displaced hinge.
import assert from "node:assert/strict";
import { Matrix4, Vector3, MathUtils } from "three";
import { elbowSweep } from "./gene/study/rig.js";

const upper = new Matrix4().makeRotationY(0.7).setPosition(40, -12, 25);
for (const sign of [-1, 1]) {
  const elbow = new Vector3(103 * sign, 654, 2);
  const arm = elbow.clone().add(new Vector3(-130 * sign, 0, 0));
  const wrist = elbow.clone().add(new Vector3(128 * sign, 0, 0));
  const pivot = elbow.clone().applyMatrix4(upper);
  for (const degrees of [1, 30, 60, 90, 114, 125, 140]) {
    const angle = sign * MathUtils.degToRad(degrees);
    const rotation = new Matrix4().makeRotationZ(angle);
    rotation.setPosition(elbow.clone().sub(elbow.clone().applyMatrix4(rotation)));
    const lower = upper.clone().multiply(rotation);
    const deform = elbowSweep({ arm, elbow, wrist }, upper, lower);
    const close = (a, b) => assert.ok(a.distanceTo(b) < 1e-6, `${degrees}°: ${a} vs ${b}`);
    close(deform(elbow.clone(), 0), pivot);
    close(deform(arm.clone(), -130), arm.clone().applyMatrix4(upper));
    close(deform(wrist.clone(), 128), wrist.clone().applyMatrix4(lower));
    // Both skin and sleeve tips should follow the bisector at full radius.
    for (const radius of [16, 29]) {
      const tip = new Vector3(0, -radius, 0);
      const expected = tip.clone().applyMatrix4(new Matrix4().makeRotationZ(angle / 2));
      close(deform(tip.add(elbow), 0), expected.add(elbow).applyMatrix4(upper));
    }
  }
}
console.log("Verified elbow pivot, outer skin and sleeve radii, shoulder and wrist on both sides");
