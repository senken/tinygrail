import * as T from "three";
import { jawLookup } from "./neck.js";
import { dress, keepTriangles } from "../../sheet-uv.js";
import { bodyCover } from "./coverage.js";
import { tailor } from "./tailor.js";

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
    const ids = [...new Set(index.array)];
    const idMap = new Map(ids.map((id, i) => [id, i]));
    const geo = new T.BufferGeometry();
    geo.setIndex(Array.from(index.array, (id) => idMap.get(id)));
    const positions = [],
      weights = [],
      collar = [],
      seam = [],
      covered = [],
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
      if (name === "VRoidBody") covered.push(bodyCover(row, x, weights.at(-1)));
      positions.push(x * 0.002, (1094 - row) * 0.002, z * 0.002);
      color.push(1, 0.806, 0.759);
    }
    geo.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
    geo.setAttribute("color", new T.Float32BufferAttribute(color, 3));
    if (name === "VRoidBody") {
      geo.setAttribute("coveredBy", new T.Uint8BufferAttribute(covered, 1));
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
