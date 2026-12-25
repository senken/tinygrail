import { Bone, Matrix4, Quaternion, Skeleton, Vector3 } from "three";

// The workshop bakes the lowered arms and body proportions into its rest
// mesh. Retain the VRM hierarchy and all four influences, rebinding in
// that same rest frame (including when recovering compact saved meshes).
export function readSkeleton(scene, project) {
  const bones = [],
    ids = new Map(),
    meshes = new Map();
  function register(bone) {
    if (!bone?.isBone) return -1;
    if (!ids.has(bone)) {
      const parent = register(bone.parent);
      ids.set(bone, bones.length);
      bones.push({
        name: bone.name,
        parent,
        origin: project(bone.getWorldPosition(new Vector3())),
      });
    }
    return ids.get(bone);
  }
  const parts = new Map([
    [13080, "VRoidBody"],
    [2532, "VRoidFeet"],
    [6906, "VRoidHands"],
  ]);
  scene.traverse((m) => {
    const name = parts.get(m.geometry?.index?.count);
    if (!name || !m.isSkinnedMesh || !m.material.name.includes("Body_00_SKIN")) return;
    const { skinIndex, skinWeight } = m.geometry.attributes;
    meshes.set(
      name,
      [...new Set(m.geometry.index.array)].map((i) => {
        const weights = [];
        let leg = false;
        for (let j = 0; j < 4; j++) {
          const weight = skinWeight.getComponent(i, j);
          if (!weight) continue;
          const bone = m.skeleton.bones[skinIndex.getComponent(i, j)];
          if (/_(UpperLeg|LowerLeg|Foot|ToeBase)$/.test(bone.name)) leg = true;
          weights.push({ id: register(bone), weight });
        }
        // Lowering the arms is already a skinning operation. At mixed elbow
        // vertices keep each bone's contribution BEFORE blending, otherwise
        // a second blend rotates an averaged point and distorts the crease.
        if (weights.length > 1 && weights.some(({ id }) => bones[id].name.endsWith("_LowerArm"))) {
          const bind = new Vector3()
            .fromBufferAttribute(m.geometry.attributes.position, i)
            .applyMatrix4(m.bindMatrix);
          for (const influence of weights) {
            const bone = m.skeleton.getBoneByName(bones[influence.id].name);
            const index = m.skeleton.bones.indexOf(bone);
            influence.point = project(
              bind
                .clone()
                .applyMatrix4(m.skeleton.boneInverses[index])
                .applyMatrix4(bone.matrixWorld)
                .applyMatrix4(m.bindMatrixInverse)
            );
          }
        }
        return { weights, leg };
      })
    );
  });
  return { bones, meshes };
}

export function bindVRoid(binding, joints) {
  const { bones } = binding.native;
  const meshes = new Map();
  for (const [name, entries] of binding.native.meshes) {
    meshes.set(
      name,
      entries.map((entry) => {
        if (!entry.weights[0].point) return entry;
        const center = new Vector3();
        const weights = entry.weights.map(({ id, weight, point }) => {
          const offset = joints.at(...point);
          center.addScaledVector(offset, weight);
          return { id, weight, offset };
        });
        for (const { offset } of weights) offset.sub(center);
        return { ...entry, weights };
      })
    );
  }
  const origins = bones.map((b) => joints.at(...b.origin));
  const nodes = bones.map(({ name }) => Object.assign(new Bone(), { name }));
  const roots = [];
  bones.forEach(({ parent }, i) => {
    nodes[i].position.copy(origins[i]);
    if (parent < 0) roots.push(nodes[i]);
    else {
      nodes[i].position.sub(origins[parent]);
      nodes[parent].add(nodes[i]);
    }
  });
  const refresh = () => roots.forEach((root) => root.updateMatrixWorld(true));
  refresh();
  const skeleton = new Skeleton(nodes);
  const byName = new Map(nodes.map((b) => [b.name, b]));
  const matrices = nodes.map(() => new Matrix4());
  const local = new Matrix4(),
    temp = new Vector3();
  // Gene rotations arrive in the workshop frame. Strip the parent's
  // rotation, then let the imported chain propagate its own joint offsets.
  function rotate(name, pose, parent) {
    const bone = byName.get("J_Bip_" + name);
    bone.quaternion.setFromRotationMatrix(
      parent ? local.copy(parent).invert().multiply(pose) : pose
    );
  }
  const digits = binding.bones.map(({ name, id, sign }) => {
    const basis = new Quaternion().setFromAxisAngle(
      new Vector3(0, 0, 1),
      (-sign * 39 * Math.PI) / 180
    );
    return { bone: byName.get(name), id, basis, inv: basis.clone().invert() };
  });
  const skull = byName.get("J_Bip_C_Head");
  const headId = nodes.indexOf(skull);
  const identity = new Matrix4();
  function update({ limbs, chest, head, spine }, q, strength) {
    rotate("C_Spine", spine?.lumbar ?? identity);
    rotate("C_Chest", spine?.thorax ?? chest, spine?.lumbar);
    rotate("C_UpperChest", spine ? chest : identity, spine?.thorax);
    // Follow the fitted head seam, whose pivot differs from the source neck.
    local.copy(chest).invert().multiply(head);
    skull.quaternion.setFromRotationMatrix(local);
    skull.position.copy(origins[headId]).applyMatrix4(local).sub(origins[bones[headId].parent]);
    limbs.forEach((l, i) => {
      const side = i ? "L_" : "R_";
      rotate(side + "UpperLeg", l.thigh);
      rotate(side + "LowerLeg", l.shin, l.thigh);
      rotate(side + "Foot", l.foot, l.shin);
      const clavicle = byName.get("J_Bip_" + side + "Shoulder");
      clavicle.quaternion.identity();
      if (l.clavicle) clavicle.quaternion.copy(l.clavicle);
      rotate(side + "UpperArm", l.humerus);
      if (l.clavicle)
        byName
          .get("J_Bip_" + side + "UpperArm")
          .quaternion.premultiply(l.clavicle.clone().invert());
      rotate(side + "LowerArm", l.forearm, l.humerus);
      rotate(side + "Hand", l.hand, l.forearm);
    });
    for (const { bone, id, basis, inv } of digits) {
      bone.quaternion.identity();
      if (q?.[id]) bone.quaternion.slerp(q[id], strength).premultiply(basis).multiply(inv);
    }
    refresh();
    nodes.forEach((b, i) => matrices[i].multiplyMatrices(b.matrixWorld, skeleton.boneInverses[i]));
  }
  function skin(out, v, entry) {
    out.set(0, 0, 0);
    for (const { id, weight, offset } of entry.weights) {
      temp.copy(v);
      if (offset) temp.add(offset);
      out.addScaledVector(temp.applyMatrix4(matrices[id]), weight);
    }
  }
  return { update, skin, meshes, nodes };
}
