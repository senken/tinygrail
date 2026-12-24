import * as T from "three";
import { jawLookup } from "./neck.js";
import { dress, keepTriangles } from "../../sheet-uv.js";
import { tailor } from "./tailor.js";
import { readSkeleton } from "./vroid-rig.js";

const { smoothstep: ease } = T.MathUtils;
// One similarity transform from VRM metres into the lab's sheet space.
// The neutral head joint sets the origin. No garment landmarks are used.
function frame(base) {
  const bone = (name) => base.getObjectByName("J_Bip_" + name);
  const origin = bone("C_Head").getWorldPosition(new T.Vector3());
  function project(v) {
    return [(origin.x - v.x) * 600, 246 + (origin.y - v.y) * 600, (origin.z - v.z) * 600];
  }
  // Lower both arms from the bind pose about their actual joints. VRoid
  // skin weights handle the shoulder and elbow blends, including the hands.
  for (const side of ["L", "R"]) {
    const sign = side === "L" ? 1 : -1;
    bone(side + "_UpperArm").rotation.z = sign * 1.23;
    bone(side + "_LowerArm").rotation.set(-0.54, 0, -sign * 0.075, "ZXY");
  }
  base.updateMatrixWorld(true);
  const joint = (name) => project(bone("L_" + name).getWorldPosition(new T.Vector3()));
  return { project, joint };
}

// Saved workshop meshes contain the same compact vertex order. Recover
// the source weights on demand when the outfit was loaded from IndexedDB.
let handBinding;
function readHandBinding(mesh, joint) {
  const { skinIndex, skinWeight } = mesh.geometry.attributes;
  const labels = { Thumb: "親", Index: "人", Middle: "中", Ring: "薬", Little: "小" };
  const bones = mesh.skeleton.bones.map((b) => {
    const match = /^J_Bip_([LR])_((Thumb|Index|Middle|Ring|Little)([123]))$/.exec(b.name);
    if (!match) return null;
    const [, side, name, digit, n] = match;
    const id =
      (side === "L" ? "左" : "右") +
      labels[digit] +
      "指" +
      "０１２３"[n - (digit === "Thumb" ? 1 : 0)];
    return { id, name: b.name, origin: joint(name), sign: side === "L" ? 1 : -1, level: +n };
  });
  const influences = [...new Set(mesh.geometry.index.array)].map((i) => {
    const entries = [];
    for (let k = 0; k < 4; k++) {
      const bone = bones[skinIndex.getComponent(i, k)],
        weight = skinWeight.getComponent(i, k);
      if (bone && weight) entries.push({ bone, weight });
    }
    return entries;
  });
  return { bones: bones.filter(Boolean).sort((a, b) => a.level - b.level), influences };
}
export async function fingers() {
  if (!handBinding) {
    const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
    const { scene } = await new GLTFLoader().loadAsync("bases/base-female.vrm");
    const { joint, project } = frame(scene);
    scene.traverse((m) => {
      if (
        m.isSkinnedMesh &&
        m.geometry.index?.count === 6906 &&
        m.material.name.includes("Body_00_SKIN")
      )
        handBinding = readHandBinding(m, joint);
    });
    handBinding.native = readSkeleton(scene, project);
  }
  return handBinding;
}

function nativeBody(base, root) {
  const { project, joint } = frame(base);
  const jaw = jawLookup(base);
  const parts = new Map([
    [13080, "VRoidBody"],
    [6906, "VRoidHands"],
    [2532, "VRoidFeet"],
  ]);
  base.traverse((m) => {
    if (!m.isSkinnedMesh || !m.material.name.includes("Body_00_SKIN")) return;
    const { attributes, index } = m.geometry;
    const name = parts.get(index.count);
    if (!name) return;
    if (name === "VRoidHands") handBinding = readHandBinding(m, joint);
    const ids = [...new Set(index.array)];
    const idMap = new Map(ids.map((id, i) => [id, i]));
    const geo = new T.BufferGeometry();
    geo.setIndex(Array.from(index.array, (id) => idMap.get(id)));
    const positions = [],
      weights = [],
      collar = [],
      seam = [],
      color = [];
    const v = new T.Vector3();
    const arm = m.skeleton.bones.map((b) => /_(UpperArm|LowerArm|Hand)$/.test(b.name));
    for (const id of ids) {
      v.fromBufferAttribute(attributes.position, id);
      if (name === "VRoidBody") {
        const key = v.y > 1.34 ? jaw(v) : 0;
        seam.push(key);
        collar.push(key ? 1 : ease(v.y, 1.344, 1.393));
        let w = 0;
        for (let k = 0; k < 4; k++) {
          if (arm[attributes.skinIndex.getComponent(id, k)])
            w += attributes.skinWeight.getComponent(id, k);
        }
        weights.push(w);
      }
      const [x, row, z] = project(m.applyBoneTransform(id, v));
      positions.push(x * 0.002, (1094 - row) * 0.002, z * 0.002);
      color.push(1, 0.806, 0.759);
    }
    geo.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
    geo.setAttribute("color", new T.Float32BufferAttribute(color, 3));
    if (name === "VRoidBody") {
      geo.setAttribute("armWeight", new T.Float32BufferAttribute(weights, 1));
      geo.setAttribute("neckBlend", new T.Float32BufferAttribute(collar, 1));
      geo.setAttribute("jaw", new T.Float32BufferAttribute(seam, 1));
    }
    geo.computeVertexNormals();
    const mesh = new T.Mesh(
      geo,
      new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide })
    );
    mesh.name = name;
    mesh.userData.section = "body";
    root.add(mesh);
    parts.delete(index.count);
  });
  if (parts.size) throw Error("预制素体缺少 " + Array.from(parts.values()).join("、"));
  handBinding.native = readSkeleton(base, project);
  return joint;
}

// The first two disconnected lofts in the Legs primitive are the old
// calves. Remove whole components, including the portions inside the socks.
function footwear(geo) {
  const p = geo.attributes.position,
    tri = geo.index.array;
  const skip = new Set();
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0.4) skip.add(i);
  let last;
  do {
    last = skip.size;
    for (let i = 0; i < tri.length; i += 3) {
      const a = tri[i],
        b = tri[i + 1],
        c = tri[i + 2];
      if (skip.has(a) || skip.has(b) || skip.has(c)) {
        skip.add(a);
        skip.add(b);
        skip.add(c);
      }
    }
  } while (skip.size !== last);
  keepTriangles(
    geo,
    Array.from(tri).filter((i) => !skip.has(i))
  );
}
export function presetBody(base, outfit, sheet) {
  const root = new T.Group();
  const joint = nativeBody(base, root);
  const cloth = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
  for (const src of outfit) {
    if (!["Bodice", "Sleeves", "Skirt", "Apron", "Embroidery", "Tail", "Legs"].includes(src.name))
      continue;
    const geo = src.geometry.clone();
    if (src.name === "Legs") footwear(geo);
    const mesh = new T.Mesh(geo, cloth);
    mesh.name = src.name === "Legs" ? "ShoesAndSocks" : src.name;
    root.add(mesh);
  }
  dress(sheet, root);
  tailor(root, joint);
  return root;
}
