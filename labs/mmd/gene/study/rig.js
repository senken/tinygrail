import * as T from "three";
import { garmentContact } from "./garment-contact.js";
import { spinePose, bodicePoint } from "./spine.js";
import { bindThinking } from "./thinking.js";
import { bindVRoid } from "./vroid-rig.js";
import { skirtOpening } from "./cloth-mask.js";
import { proportions, skinNormals, height, scale } from "./neck.js";

const { smoothstep, degToRad } = T.MathUtils;
const V = T.Vector3,
  Q = T.Quaternion,
  M = T.Matrix4;

const zRotation = (r) => new Q().setFromAxisAngle(new V(0, 0, 1), r);
function rotateAbout(origin, q) {
  const m = new M().makeRotationFromQuaternion(q);
  return m.setPosition(origin.clone().sub(origin.clone().applyMatrix4(m)));
}
const blend = (q, weight) => new Q().slerp(q, weight);
const direction = (a, b) => b.clone().sub(a).normalize();
const frame = new M().makeScale(scale, scale, scale).setPosition(0, height(1094), 0);
const inverse = frame.clone().invert();

// Rest joint centres projected from the same posed Base Female VRM as
// preset-body.js. The outfit, skin and accessories share this pattern frame.
export function anchors(params) {
  const at = (x, y, z) => {
    const [u, v, w] = proportions(x, y, z, {
      width: 100,
      height: 100,
      legs: 100,
      depth: 100,
      ...params,
    });
    return new V(u, 1094 - v, w);
  };
  const side = (s) => ({
    s,
    name: s > 0 ? "左" : "右",
    collar: at(13.43 * s, 305.74, -2.01),
    arm: at(65.21 * s, 314.66, 1.21),
    elbow: at(103.36 * s, 440.55, 2.31),
    wrist: at(149.93 * s, 560.07, 11.24),
    hip: at(46.27 * s, 556.67, 6.14),
    knee: at(34.11 * s, 767.98, 2.35),
    ankle: at(27.9 * s, 1016.77, -10.36),
  });
  return {
    at,
    spine: at(0, 500.949186, 14.137444),
    upperChest: at(0, 358.094736, 14.453214),
    waist: at(0, 432.56, 22.64),
    neck: at(0, 261, 0),
    sides: [side(-1), side(1)],
  };
}

// Recover the direction of the source limb in its 34 degree A pose,
// then move the target limb about its own joints, retaining its lengths.
// A target with a longer hand or a flared skirt needs additional clearance.
// Solve the two-link chain in the chest frame without stretching the forearm.
function clearWrist(a, humerus, forearm, chest, head, vmd, f) {
  const { arm, elbow, wrist, s } = a;
  const mid = elbow.clone().applyMatrix4(humerus);
  const end = wrist.clone().applyMatrix4(forearm);
  const goal = end.clone().applyMatrix4(chest);
  const row = 1094 - goal.y;
  let clearance = 1;
  if (vmd) {
    const face = new V(0, 1094 - 228, 0).applyMatrix4(head);
    const near = smoothstep(352 - row, 0, 95);
    const depth = 110 + 67 * smoothstep(row, 400, 545);
    const limit = T.MathUtils.lerp(depth, face.z + 137, near);
    const inner = 1 - smoothstep(Math.abs(goal.x), 90, 166);
    // Engage the elbow before the wrist touches the clearance envelope.
    // Crossing its surface must never switch the entire IK solution off.
    clearance = inner * (1 - smoothstep(goal.z - limit, 0, 65));
    goal.z += Math.max(0, limit - goal.z) * inner * f;
    // When hands meet at the waist, route a rising hand past the
    // opposite cuff before letting it cross in front of the chest.
    const waist = smoothstep(row, 355, 450) * (1 - smoothstep(row, 490, 555));
    goal.x += s * waist * Math.max(0, 50 - s * goal.x) * f;
    goal.x += s * near * 16 * f;
  } else if (row > 458) {
    const limit = 159 + Math.max(0, row - 553) * 0.58;
    const margin = smoothstep(row, 458, 546) * (1 - smoothstep(goal.z, 90, 165));
    goal.x += s * Math.max(0, limit - goal.x * s) * margin * f;
  }
  goal.applyMatrix4(chest.clone().invert());
  if ((!vmd || !clearance || !f) && goal.distanceToSquared(end) < 0.0001) return;
  const u = arm.distanceTo(elbow),
    v = elbow.distanceTo(wrist);
  const axis = goal.sub(arm);
  const reach = vmd ? u + v - (0.2 + 35 * f) * clearance : u + v - 0.2;
  const len = T.MathUtils.clamp(axis.length(), Math.abs(u - v) + 1, reach);
  axis.normalize();
  const t = (u * u + len * len - v * v) / (2 * len);
  const pole = mid.clone().sub(arm);
  pole.addScaledVector(axis, -pole.dot(axis)).normalize();
  const radius = Math.sqrt(Math.max(0, u * u - t * t));
  // Rotate the elbow around the shoulder-to-wrist axis until the
  // forearm clears the bodice. Preserve the original bend where possible.
  if (vmd && radius > 0) {
    const out = new V(s, 0, 0);
    out.addScaledVector(axis, -out.dot(axis)).normalize();
    const across = out.clone().cross(axis);
    const xGoal = Math.abs(arm.x) * 1.92;
    const need = T.MathUtils.clamp(
      (xGoal - s * (arm.x + t * axis.x)) / (s * out.x * radius),
      -1,
      1
    );
    // Ease the angular limit near full extension. acos alone has an
    // infinite slope at 1, so even a small wrist movement can whip the elbow.
    const angle = Math.atan2(pole.dot(across), pole.dot(out));
    const bound = Math.acos(need) * (1 - smoothstep(need, 0.42, 1));
    const turn = T.MathUtils.lerp(angle, T.MathUtils.clamp(angle, -bound, bound), f * clearance);
    pole.copy(out).multiplyScalar(Math.cos(turn)).addScaledVector(across, Math.sin(turn));
  }
  const target = arm.clone().addScaledVector(axis, t).addScaledVector(pole, radius);
  const tip = arm.clone().addScaledVector(axis, len);
  const first = new Q().setFromUnitVectors(direction(arm, mid), direction(arm, target));
  const second = new Q().setFromUnitVectors(direction(mid, end), direction(target, tip));
  humerus.premultiply(rotateAbout(arm, first));
  forearm.premultiply(rotateAbout(mid, second));
  forearm.setPosition(new V().setFromMatrixPosition(forearm).add(target).sub(mid));
}

export function elbowSweep({ elbow, arm, wrist }, humerus, forearm) {
  return hingeSweep(arm, elbow, wrist, humerus, forearm, 1);
}

export function kneeSweep({ hip, knee, ankle }, thigh, shin) {
  // The base mesh has ~29 pattern units of knee depth on either side
  // of the pivot, compared with ~16 at the elbow.
  const size = (hip.distanceTo(knee) + knee.distanceTo(ankle)) / 260;
  return hingeSweep(hip, knee, ankle, thigh, shin, size, true);
}

// Separate flexion and twist in the proximal bone's frame after IK.
function hingeSweep(start, pivot, endPoint, upper, lower, size, knee = false) {
  const along = direction(start, endPoint);
  const relative = new Q()
    .setFromRotationMatrix(upper)
    .invert()
    .multiply(new Q().setFromRotationMatrix(lower))
    .normalize();
  const end = along.clone().applyQuaternion(relative);
  const angle = along.angleTo(end);
  if (angle < 1e-5) return null;
  const axis = new V().crossVectors(along, end).normalize();
  const inward = new V().crossVectors(axis, along);
  const twist = new Q().setFromAxisAngle(axis, -angle).multiply(relative);
  const tangent = Math.tan(angle / 2);
  const flexion = knee ? Math.sin(angle / 2) ** 2 : 0;
  const squeeze = 0.3 * flexion;
  // A rotating compression direction can reverse the fold at deep angles.
  const bisector = inward.clone().applyAxisAngle(axis, angle / 2);
  const limit = 0.66 * Math.min(start.distanceTo(pivot), endPoint.distanceTo(pivot));
  const turn = new Q(),
    roll = new Q(),
    folded = new V();
  return (out, d) => {
    if (Math.abs(d) >= limit) return out.applyMatrix4(d > 0 ? lower : upper);
    out.sub(pivot).addScaledVector(along, -d);
    // Rotate around the native joint, including the outer tip. In particular
    // d = 0 and h = 0 must stay on the hinge at every flexion angle.
    const h = out.dot(inward);
    const span = Math.min(limit, 26 * size + 0.25 * Math.max(0, -h));
    const t = smoothstep(d, -span, span);
    turn.setFromAxisAngle(axis, angle * t);
    roll.identity().slerp(twist, t);
    out.applyQuaternion(roll);
    const inner = Math.min(limit, 8 * size + Math.max(0, h) * tangent);
    const crease = h > 0 && Math.abs(d) < inner;
    if (crease) folded.copy(out);
    // The front of the knee was stretched over the entire bend. Keep the
    // patellar patch compact and give it relief along the outward bisector.
    const cap = flexion * smoothstep(-h, 0, 12 * size);
    const travel = d * (1 - 0.92 * cap * (1 - smoothstep(Math.abs(d), 0, span)));
    out.addScaledVector(along, travel).applyQuaternion(turn);
    if (cap)
      out.addScaledVector(bisector, -4 * size * cap * (1 - smoothstep(Math.abs(d), 0, 12 * size)));
    // Inner layers would intersect under pure rotation. Round just those
    // layers into the crook, with more clearance for the sleeve than skin.
    if (crease) {
      const u = 0.5 + d / (2 * inner);
      const radius = inner / tangent;
      // Compress the back of the knee during flexion, fading to zero
      // with zero slope where the crease rejoins the thigh and calf.
      const inset = squeeze * h * Math.sin(Math.PI * u) ** 2;
      turn.setFromAxisAngle(axis, angle * u);
      folded
        .addScaledVector(inward, -radius)
        .applyQuaternion(turn)
        .addScaledVector(along, -inner)
        .addScaledVector(inward, radius)
        .addScaledVector(bisector, -inset);
      out.lerp(folded, smoothstep(h, 0, 12 * size));
    }
    return out.add(pivot).applyMatrix4(upper);
  };
}

function limb(a, q, strength, legacy, amount, chest, head, vmd, squat, correction, gain) {
  const { arm, elbow, wrist, hip, knee, ankle, s, name } = a;
  const rot = (key) => q[name + key] ?? new Q();
  const upper = rot("肩").clone().multiply(rot("腕"));
  const lower = upper.clone().multiply(rot("ひじ"));
  const axis = new V(s * Math.cos(degToRad(34)), -Math.sin(degToRad(34)), 0);
  // On the way into the squat the bare upper arm sweeps through the
  // bodice before clearing its front. Keep both bones on the same arc.
  if (squat) {
    const forward = axis.clone().applyQuaternion(upper).z;
    const clearance = smoothstep(forward, 0.18, 0.4) * (1 - smoothstep(forward, 0.68, 0.92));
    const outward = new Q().setFromAxisAngle(new V(0, 1, 0), s * degToRad(14) * clearance);
    upper.premultiply(outward);
    lower.premultiply(outward);
  }
  const armDir = direction(arm, elbow),
    lowerDir = direction(elbow, wrist);
  const lift = legacy
    ? zRotation(amount * s)
    : new Q().setFromUnitVectors(armDir, axis.clone().applyQuaternion(upper));
  const bend = legacy
    ? new Q()
    : new Q()
        .setFromUnitVectors(lowerDir.applyQuaternion(lift), axis.clone().applyQuaternion(lower))
        .premultiply(lift.clone().invert())
        .multiply(lift);
  const humerus = rotateAbout(arm, legacy ? lift : blend(lift, strength));
  const forearm = humerus.clone().multiply(rotateAbout(elbow, blend(bend, strength)));
  if (!legacy) clearWrist(a, humerus, forearm, chest, head, vmd, strength);
  if (correction && gain) {
    // Apply chest-space deltas about the actual pivots. Translate the
    // forearm with its parent so both endpoints remain exactly attached.
    const old = elbow.clone().applyMatrix4(humerus);
    humerus.premultiply(rotateAbout(arm, blend(correction.upper, gain)));
    const moved = elbow.clone().applyMatrix4(humerus).sub(old);
    forearm.premultiply(rotateAbout(old, blend(correction.lower, gain)));
    forearm.setPosition(new V().setFromMatrixPosition(forearm).add(moved));
  }
  const hand = forearm
    .clone()
    .multiply(
      rotateAbout(
        wrist,
        blend(rot("手捩").clone().multiply(rot("手首")), strength * (vmd ? 0.5 : 1))
      )
    );
  if (correction && gain)
    hand.premultiply(
      rotateAbout(wrist.clone().applyMatrix4(forearm), blend(correction.hand, gain))
    );
  const thigh = rotateAbout(hip, blend(rot("足"), strength));
  const kneeRotation = blend(rot("ひざ"), strength);
  const shin = thigh.clone().multiply(rotateAbout(knee, kneeRotation));
  const lateral = new V(1, 0, 0).transformDirection(thigh);
  const bendGain = smoothstep(kneeRotation.angleTo(new Q()), 0, 1.15);
  // The crease points towards the kneecap, halfway between the two bones.
  const crease = new V(0, 0, 1)
    .applyQuaternion(new Q().slerp(kneeRotation, 0.5))
    .transformDirection(thigh);
  crease
    .addScaledVector(lateral, -crease.dot(lateral))
    .normalize()
    .multiplyScalar(0.016 * bendGain);
  const foot = shin.clone().multiply(rotateAbout(ankle, blend(rot("足首"), strength)));
  const sweep = elbowSweep(a, humerus, forearm);
  const flex = kneeSweep(a, thigh, shin);
  return {
    // The native upper arm also needs cuff clearance when lifted overhead
    // with a straight elbow (e.g. reaching up).
    cuffEase: Math.max(
      smoothstep(rot("ひじ").angleTo(new Q()) * strength, 0, 1.4),
      0.6 * smoothstep(new Q().setFromRotationMatrix(humerus).angleTo(new Q()), 1, 2)
    ),
    humerus,
    forearm,
    sweep,
    hand,
    thigh,
    shin,
    flex,
    foot,
    lateral,
    bendGain,
    crease,
  };
}

function weights(mesh, joints) {
  const { position, armWeight, neckBlend } = mesh.geometry.attributes;
  const skin = mesh.name === "VRoidBody",
    hands = mesh.name === "VRoidHands";
  const sleeve = mesh.name === "Sleeves",
    foot = ["VRoidFeet", "ShoesAndSocks"].includes(mesh.name);
  const top = mesh.name === "Bodice";
  // Saved short sleeves retain the 17 rings of 24 vertices per arm.
  const short = sleeve && position.count === 2 * 17 * 24;
  const v = new V();
  return Array.from({ length: position.count }, (_, i) => {
    v.fromBufferAttribute(position, i).multiplyScalar(500);
    const side = +(v.x > 0),
      a = joints.sides[side];
    const row = 1094 - v.y;
    const chest = 1 - smoothstep(row, 1094 - joints.waist.y - 55, 1094 - joints.waist.y + 25);
    const arm = sleeve || hands ? 1 : (armWeight?.getX(i) ?? 0);
    const along = (origin, end) => v.clone().sub(origin).dot(direction(origin, end));
    if (arm > 0) {
      let hem;
      if (short) {
        const axis = direction(a.arm, a.elbow);
        hem = v.clone().sub(a.arm);
        hem
          .addScaledVector(axis, -hem.dot(axis))
          .multiplyScalar(
            0.12 * smoothstep(along(a.arm, a.elbow) / a.arm.distanceTo(a.elbow), 0.36, 0.62)
          );
      }
      const cuff = sleeve ? smoothstep(along(a.wrist, a.elbow), -28, 40) : 1;
      const radial =
        cuff < 1
          ? v
              .clone()
              .sub(a.wrist)
              .addScaledVector(direction(a.wrist, a.elbow), -along(a.wrist, a.elbow))
              .multiplyScalar((1 - cuff) * 0.4)
          : null;
      return {
        side,
        arm,
        hem,
        radial,
        gather:
          sleeve && !short && a.s > 0
            ? direction(a.wrist, a.elbow).multiplyScalar(
                1 - smoothstep(along(a.wrist, a.elbow), -12, 58)
              )
            : null,
        elbowDistance: v.clone().sub(a.elbow).dot(direction(a.arm, a.wrist)),
        wrist: sleeve ? 0 : 1 - smoothstep(along(a.wrist, a.elbow), -24, 0),
        chest,
      };
    }
    if (top || (skin && row < 1094 - a.hip.y - 20)) return { chest, neck: neckBlend?.getX(i) ?? 0 };
    if (skin || foot)
      return {
        side,
        leg: true,
        hip: foot ? 1 : smoothstep(a.hip.y - v.y, -20, 58),
        // The VRM ankle already contributes 1–6% along the gathered sock.
        sock: foot ? 0.065 * smoothstep(a.ankle.y - v.y, -110, -24) : 0,
        kneeDistance: foot ? Infinity : v.clone().sub(a.knee).dot(direction(a.hip, a.ankle)),
        ankle: smoothstep(a.ankle.y - v.y, -42, 12),
      };
    return { chest };
  });
}

export function fingerRig(binding, joints) {
  const transforms = new Map();
  const digit = new Map();
  for (const bone of binding.bones) {
    const [x, y, z] = bone.origin;
    const mat = new M();
    transforms.set(bone, {
      origin: joints.at(x * bone.sign, y, z),
      mat,
      parent: digit.get(bone.id.slice(0, -1)),
    });
    digit.set(bone.id.slice(0, -1), mat);
  }
  const weights = binding.influences.map((entries) =>
    entries.map(({ bone, weight }) => [transforms.get(bone).mat, weight])
  );
  const moved = new V(),
    base = new V();
  return {
    update(q, f) {
      for (const [bone, { origin, mat, parent }] of transforms) {
        const basis = zRotation(-bone.sign * degToRad(39));
        const bend = blend(q[bone.id] ?? new Q(), f);
        mat.copy(rotateAbout(origin, bend.premultiply(basis).multiply(basis.clone().invert())));
        if (parent) mat.premultiply(parent);
      }
    },
    skin(v, i) {
      base.copy(v);
      for (const [mat, k] of weights[i])
        v.addScaledVector(moved.copy(base).applyMatrix4(mat).sub(base), k);
    },
  };
}

// Hair particles live in the head pivot's local frame. Use the same
// proportion-adjusted joints and corrected arm transforms as the sleeves.
function hairCapsules(joints, head, chest, limbs) {
  const body = frame.clone().multiply(head.clone().invert()).multiply(chest);
  const capsule = (a, b, radius) => ({ a, axis: b.sub(a), radius });
  const capsules = [
    capsule(new V(0, -26, 0), new V(0, 82, 0), 153),
    capsule(joints.at(0, 289, 0).applyMatrix4(body), joints.at(0, 424, 0).applyMatrix4(body), 132),
  ];
  joints.sides.forEach(({ arm, elbow, wrist }, i) => {
    const upper = body.clone().multiply(limbs[i].humerus);
    const lower = body.clone().multiply(limbs[i].forearm);
    const mid = elbow.clone().applyMatrix4(upper);
    capsules.push(
      capsule(arm.clone().applyMatrix4(upper), mid.clone(), 76),
      capsule(mid, wrist.clone().applyMatrix4(lower), 60)
    );
  });
  return capsules;
}

// Gather the one-ring neighbourhood once in rest space. UV seams have
// duplicate vertices, so weld only the smoothing stencil, not the mesh.
export function kneeFairing(g, weights, joints) {
  const p = g.attributes.position;
  const byPosition = new Map();
  const vertices = weights.map((w, i) => {
    if (!w.leg || Math.abs(w.kneeDistance) > 150) return null;
    const point = new V().fromBufferAttribute(p, i);
    const key = point
      .toArray()
      .map((v) => Math.round(v * 10000))
      .join();
    if (!byPosition.has(key)) {
      const a = joints.sides[w.side];
      const back = a.knee.z - point.z * 500;
      const gain = smoothstep(back, 0, 26) * (1 - smoothstep(Math.abs(w.kneeDistance), 25, 105));
      // On Base Female the shin weight crosses 50% at the joint in front,
      // but about 14 pattern units above it in back (13 along the leg).
      const scale = (a.hip.distanceTo(a.knee) + a.knee.distanceTo(a.ankle)) / 460;
      const fold = gain * Math.max(0, 1 - Math.abs(w.kneeDistance / scale + 13) / 30) ** 2;
      byPosition.set(key, {
        i,
        ids: [],
        neighbours: new Set(),
        gain,
        fold,
        side: w.side,
        next: new V(),
      });
    }
    const node = byPosition.get(key);
    node.ids.push(i);
    return node;
  });
  const index = g.index.array;
  for (let i = 0; i < index.length; i += 3)
    for (let j = 0; j < 3; j++) {
      const a = vertices[index[i + j]],
        b = vertices[index[i + ((j + 1) % 3)]];
      if (a && b && a !== b) {
        a.neighbours.add(b.i);
        b.neighbours.add(a.i);
      }
    }
  const nodes = [...byPosition.values()].filter((n) => n.gain && n.neighbours.size);
  const v = new V(),
    center = new V();
  // Jacobi passes always read the previous pass. Each frame starts
  // from freshly skinned positions, so holding a pose cannot shrink it.
  return (limbs) => {
    if (!limbs.some((l) => l.bendGain)) return;
    const passes = 5;
    for (let pass = 0; pass < passes; pass++) {
      for (const n of nodes) {
        const { next, i, neighbours, gain, side } = n;
        next.set(0, 0, 0);
        for (const j of neighbours) next.add(v.fromBufferAttribute(p, j));
        next.multiplyScalar(1 / neighbours.size);
        center.fromBufferAttribute(p, i);
        // Retain the full transverse width of each posed leg.
        const axis = limbs[side].lateral;
        next.addScaledVector(axis, center.dot(axis) - next.dot(axis));
        next.lerp(center, 1 - gain * 0.49 * limbs[side].bendGain);
        // Apply once after fairing so the two flanks meet at a distinct fold.
        if (pass === passes - 1) next.addScaledVector(limbs[side].crease, n.fold);
      }
      for (const { next, ids } of nodes) for (const i of ids) p.setXYZ(i, next.x, next.y, next.z);
    }
  };
}

export function solvePose(joints, p, { q, legacy, vmd, breath = 0, ik }, gaze = new T.Vector2()) {
  const f = p.strength / 100,
    t = f * (1 - Math.cos((p.phase * Math.PI) / 50)) * 0.5;
  const chestQ = blend((q.上半身 ?? new Q()).clone().multiply(q.上半身2 ?? new Q()), f);
  // Breathing rotates the upper body around a fixed belt. Keep it out of
  // the cloth inertia input so a held expression can settle.
  const upper = breath
    ? chestQ.clone().multiply(new Q().setFromAxisAngle(new V(1, 0, 0), f * breath))
    : chestQ;
  const headQ = legacy
    ? zRotation((p.pose === "tilt" ? 0.15 : p.pose === "hello" ? -0.06 : 0) * t)
    : blend((q.首 ?? new Q()).clone().multiply(q.頭 ?? new Q()), f);
  const gain = (f * (p.geneIK ?? 0)) / 100;
  if (ik && gain) headQ.premultiply(blend(ik.head, gain));
  headQ.multiply(new Q().setFromEuler(new T.Euler(-gaze.y * 0.13, gaze.x * 0.21, 0)));
  const spine = q.腰椎 ? spinePose(joints, q, upper, f) : null;
  const chest = spine?.chest ?? rotateAbout(joints.waist, upper);
  const head = chest.clone().multiply(rotateAbout(joints.neck, headQ));
  const limbs = joints.sides.map((a, i) =>
    limb(
      a,
      q,
      f,
      legacy,
      (p.pose === "open" ? 1.1 : p.pose === "hello" && a.s > 0 ? 1.77 : 0) * t,
      chest,
      head,
      vmd,
      p.pose === "深蹲",
      ik?.arms[i],
      gain
    )
  );
  return { chestQ, chest, head, limbs, spine };
}

export function animateBody(root, params, binding, onBind) {
  const joints = anchors(params);
  const fingers = fingerRig(binding, joints);
  const native = bindVRoid(binding, joints);
  onBind?.(native.nodes, frame, joints);
  const thinking = bindThinking(root, joints, binding, fingers, inverse, elbowSweep, native);
  const pivot = new T.Group();
  root.userData.action = true;
  root.add(pivot);
  const meshes = [],
    moving = [];
  root.traverseVisible((m) => {
    if (m.isMesh) meshes.push(m);
  });
  for (const m of meshes) {
    const group = m.userData.section;
    if (m.name === "Lining") m.material.color.set(0x22264a);
    if (group === "head" || group?.startsWith("hair-")) pivot.attach(m);
    // Keep the cut in pattern space. Cloth fits it to the skinned legs.
    else if (
      group === "body" ||
      (group === "outfit" && ["Sleeves", "Bodice", "ShoesAndSocks"].includes(m.name))
    )
      moving.push({
        source: native.meshes.get(m.name),
        hands: m.name === "VRoidHands",
        feet: m.name === "VRoidFeet" || m.name === "ShoesAndSocks",
        bodice: m.name === "Bodice",
        unlit: group === "outfit" && m.material.isMeshBasicMaterial,
        g: m.geometry,
        rest: m.geometry.attributes.position.array.slice(),
        weights: weights(m, joints),
      });
  }
  const skin = root.getObjectByName("VRoidBody").geometry;
  const clearance = garmentContact(root, joints, moving, elbowSweep);
  const smoothKnees = kneeFairing(skin, moving.find((m) => m.g === skin).weights, joints);
  const mask = skin.attributes.clothMask;
  // Saved outfits may still have the older, longer coverage mask.
  const opening = skirtOpening(root.getObjectByName("Skirt"));
  for (let i = 0; i < mask.count; i++)
    if (skin.attributes.position.getY(i) * 500 <= opening) mask.array[i] &= ~4;
  mask.needsUpdate = true;
  const original = mask.array.slice();
  let bent = false,
    previousMode,
    previousLegs,
    previousChest;
  const v = new V(),
    out = new V(),
    temp = new V();
  return (p, sample, gaze, playing) => {
    const { legacy, vmd, cuff = 0 } = sample;
    let q = sample.q;
    const f = p.strength / 100;
    const solved = solvePose(joints, p, sample, gaze);
    if (sample.capture) sample.capture.arms(solved);
    if (sample.ik?.contact && p.contactIK !== false)
      q = thinking(solved, q, sample.ik.contact, f, p.geneIK / 100, p.skinning ?? "native");
    const { chestQ, chest, head, limbs } = solved;
    const mode = p.skinning ?? "native";
    if (mode !== "custom") native.update(solved, vmd ? q : null, f);
    frame
      .clone()
      .multiply(head)
      .multiply(inverse)
      .decompose(pivot.position, pivot.quaternion, pivot.scale);
    // A lifted hem can reveal a previously masked knee. Keep the lower
    // thigh in the render and export for the entire leg animation.
    const showKnees = !legacy && (!vmd || !!sample.capture) && f > 0;
    if (showKnees !== bent) {
      mask.array.set(original);
      if (showKnees) {
        const rest = moving.find((m) => m.g === skin).rest;
        for (let i = 0; i < mask.count; i++)
          if (rest[i * 3 + 1] * 500 < joints.sides[0].knee.y + 110) mask.array[i] &= ~4;
      }
      mask.needsUpdate = true;
      bent = showKnees;
    }
    const spin = p.pose === "转圈" ? ((p.phase * Math.PI) / 50) * f : 0;
    root.rotation.y = spin;
    const support = joints.sides[0].ankle;
    const foot = support.clone().applyMatrix4(limbs[0].foot);
    const delta = new V(0, support.y - foot.y, support.z - foot.z);
    if (spin) delta.add(foot.clone().sub(foot.applyQuaternion(root.quaternion)));
    root.position.copy(delta).multiplyScalar(scale);
    if (sample.capture) {
      const { rotation, offset, pivot } = sample.capture;
      root.quaternion.copy(rotation);
      const center = pivot.clone().applyMatrix4(frame);
      root.position
        .copy(offset)
        .multiplyScalar(scale)
        .add(center)
        .sub(center.applyQuaternion(rotation));
    }
    function focusArms() {
      for (const [i, key] of ["rightElbow", "leftElbow"].entries()) {
        const focus = (root.userData[key] ??= new V());
        focus
          .copy(joints.sides[i].elbow)
          .applyMatrix4(limbs[i].humerus)
          .applyMatrix4(chest)
          .applyMatrix4(frame)
          .applyQuaternion(root.quaternion)
          .add(root.position);
        if (sample.capture) {
          const name = i ? "leftWrist" : "rightWrist";
          const hand = (root.userData[name] ??= new V());
          const a = joints.sides[i];
          hand
            .copy(a.wrist)
            .addScaledVector(direction(a.elbow, a.wrist), 30)
            .applyMatrix4(limbs[i].hand)
            .applyMatrix4(chest)
            .applyMatrix4(frame)
            .applyQuaternion(root.quaternion)
            .add(root.position);
        }
      }
    }
    root.userData.kneeFocus = joints.sides[1].knee
      .clone()
      .applyMatrix4(limbs[1].thigh)
      .applyMatrix4(frame)
      .applyQuaternion(root.quaternion)
      .add(root.position);
    root.userData.focus = joints.neck
      .clone()
      .add(new V(0, 103, 0))
      .applyMatrix4(head)
      .applyMatrix4(frame)
      .applyQuaternion(root.quaternion)
      .add(root.position);
    if (vmd && mode !== "native") fingers.update(q, f);
    // Most VMDs keep both feet planted. Reuse exactly matching transforms
    // even on a seek, but invalidate them when switching body poses.
    const legs = limbs.flatMap((l) => [l.thigh, l.shin, l.foot]);
    const sameLegs =
      previousMode === mode && previousLegs && legs.every((m, i) => m.equals(previousLegs[i]));
    previousMode = mode;
    const sameChest = previousChest && chest.equals(previousChest);
    previousLegs = legs;
    previousChest = chest;
    function skinPose(armsOnly = false) {
      for (const { g, rest, weights, hands, feet, bodice, unlit, source } of moving) {
        if (armsOnly && (feet || bodice)) continue;
        if (feet && sameLegs) continue;
        if (bodice && sameChest && playing) continue;
        const pos = g.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          const w = weights[i],
            l = limbs[w.side];
          if (armsOnly && g === skin && !w.arm) continue;
          v.fromArray(rest, i * 3).multiplyScalar(500);
          if (source && (mode === "native" || (mode === "legs" && source[i].leg))) {
            native.skin(out, v, source[i]);
            pos.setXYZ(i, out.x * 0.002, out.y * 0.002, out.z * 0.002);
            continue;
          }
          if (hands && vmd) fingers.skin(v, i);
          if (w.hem && mode === "native") v.addScaledVector(w.hem, l.cuffEase);
          if (w.radial && vmd)
            v.addScaledVector(w.radial, f * (0.45 + (mode === "native" ? 1.2 : 0.55) * cuff));
          if (w.gather && l.gather) v.addScaledVector(w.gather, l.gather);
          out.copy(v);
          if (w.leg) {
            if (l.flex) l.flex(out, w.kneeDistance);
            else out.applyMatrix4(w.kneeDistance > 0 ? l.shin : l.thigh);
            const ankle = mode === "custom" ? w.ankle : Math.max(w.ankle, w.sock);
            if (ankle) out.lerp(temp.copy(v).applyMatrix4(l.foot), ankle);
            if (w.hip < 1) out.lerp(v, 1 - w.hip);
          } else if (w.arm) {
            if (l.sweep) l.sweep(out, w.elbowDistance);
            else out.applyMatrix4(w.elbowDistance > 0 ? l.forearm : l.humerus);
            if (w.wrist) out.lerp(temp.copy(v).applyMatrix4(l.hand), w.wrist);
            if (w.arm < 1) out.lerp(v, 1 - w.arm);
            out.applyMatrix4(chest);
          } else {
            if (bodice && solved.spine) bodicePoint(out, v, joints, solved.spine, temp);
            else if (w.chest) out.applyMatrix4(chest).lerp(v, 1 - w.chest);
            if (w.neck) out.lerp(temp.copy(v).applyMatrix4(head), w.neck);
          }
          pos.setXYZ(i, out.x * 0.002, out.y * 0.002, out.z * 0.002);
        }
        if (g === skin && mode === "custom" && !armsOnly) smoothKnees(limbs);
        pos.needsUpdate = true;
        if (g.attributes.jaw) skinNormals(g);
        // Unlit fabric does not read normals. Refresh them for stills and export.
        else if (!playing || !unlit) g.computeVertexNormals();
        g.computeBoundingSphere();
      }
    }
    skinPose();
    function finish(press) {
      // An authored contact (the thinking pose) already pins fingers to
      // the chin and opposite elbow with its own sleeve-aware solver.
      if (p.garmentContact !== false && !(sample.ik?.contact && p.contactIK !== false)) {
        if (clearance.adjust(solved, press)) {
          if (mode !== "custom") native.update(solved, vmd ? q : null, f);
          skinPose(true);
        }
        clearance.cuffs(solved, playing);
      }
      focusArms();
    }
    return {
      finish,
      chestQ,
      reuseDrape: playing && vmd && sameLegs,
      // Drive hair colliders from the captured pose, so changing hem
      // waves does not feed small sleeve corrections into hair inertia.
      capsules: p.hairMotion && p.hairCollision ? hairCapsules(joints, head, chest, limbs) : [],
    };
  };
}
