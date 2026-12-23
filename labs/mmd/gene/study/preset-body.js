import * as T from "three";
import { aboveCollar, collar } from "./neck.js";
import { dress, keepTriangles } from "../../sheet-uv.js";

const { lerp, smoothstep: ease, clamp } = T.MathUtils;
const { abs, sign, cos, sin } = Math;

// Work in millimetres on the pinned VRoid T-pose. The destination is
// the same 1094-row garment space used for the fitted reference UVs.
function section(keys, at) {
  let i = 1;
  while (i < keys.length - 1 && at > keys[i][0]) i++;
  const a = keys[i - 1],
    b = keys[i],
    t = clamp((at - a[0]) / (b[0] - a[0]), 0, 1);
  return a.slice(1).map((v, j) => lerp(v, b[j + 1], t));
}
function pose(base) {
  base.updateMatrixWorld(true);
  function joint(name) {
    const bone = base.getObjectByName("J_Bip_L_" + name);
    if (!bone) throw Error("缺少预制素体关节 " + name);
    const { x, y, z } = bone.getWorldPosition(new T.Vector3());
    return [-x * 1000, y * 1000, -z * 1000];
  }
  const [w, wy, wz] = joint("Hand"),
    [middle] = joint("Middle1"),
    [elbow] = joint("LowerArm");
  const [, knee] = joint("LowerLeg"),
    [, ankle] = joint("Foot");
  // height, sheet row, native centre X/Z, fitted centre X/Z, radial scale
  const leg = [
    [0, 1078, 47, 5, 45, 24, 0.38],
    [58, 1038, 47, -9, 47, 10, 0.32],
    [82, 1004, 47, -26, 48, 4, 0.32],
    [ankle, 968, 47, -29, 51, 3, 0.44],
    [151, 938, 48, -30, 51, 2, 0.64],
    [246, 888, 53, -39, 51, 0, 0.57],
    [365, 830, 57, -42, 49, 0, 0.535],
    [460, 789, 58, -28, 44, 5, 0.595],
    [knee, 769, 57, -8, 42, 8, 0.62],
    [602, 726, 62, -3, 42, 7, 0.64],
    [724, 651, 74, 2, 43, 4, 0.49],
    [860, 555, 74, 0, 40, 3, 0.5],
  ];
  // Native arm station, centre in the puffed sleeve, cross section scale.
  const sleeve = [
    [105, 57, 298, 0.34],
    [170, 74, 322, 0.41],
    [214, 79, 340, 0.43],
    [elbow, 89, 389, 0.44],
    [435, 114, 467, 0.48],
    [509, 149, 522, 0.49],
    [w, 158, 543, 0.45],
  ];
  const torso = [
    [724, 651, 0.49],
    [830, 576, 0.49],
    [925, 490, 0.48],
    [1020, 419, 0.43],
    [1100, 365, 0.41],
    [1195, 318, 0.4],
    [1275, 291, 0.38],
    [1320, 271, 0.41],
  ];
  return function fit(x, y, z) {
    const s = sign(x),
      u = abs(x);
    if (y >= 1320) return collar(x, y, z);
    if (y < 860) {
      const [row, cx, cz, X, Z, k] = section(leg, y);
      const foot = ease(y, 99, 144);
      const legPoint = [s * (X + (u - cx) * k), row, Z + (z - cz) * k * lerp(0.67, 1, foot)];
      if (y <= 724) return legPoint;
      const [h, b] = section(torso, y);
      const hip = [x * b, h, (z - 24) * b + 4];
      return legPoint.map((v, i) => lerp(v, hip[i], ease(y, 724, 860)));
    }
    const [row, k] = section(torso, y);
    const chest = [u * k, row, lerp((z - 24) * k + 4, collar(x, y, z)[2], ease(y, 1230, 1320))];
    // Ease the compressed clavicle into the chest below the collar.
    if (row < 305 && chest[2] > 15) {
      const limit = 15 + 13 * ease(row, 278, 305);
      chest[2] = Math.min(limit, chest[2]);
    }
    const arm = ease(u, 91, 155) * ease(y, 1180, 1220);
    if (!arm) return [chest[0] * s, chest[1], chest[2]];
    const [a, h, width] = section(sleeve, u);
    const dy = y - wy,
      dz = z - wz;
    // Rotate the T-pose cross section with the arm's tangent so a
    // nearly vertical upper arm keeps its radius at the elbow.
    const [x0, y0] = section(sleeve, u - 48),
      [x1, y1] = section(sleeve, u + 48);
    const angle = Math.atan2(y1 - y0, x1 - x0);
    const forearm = [a + sin(angle) * dy * width, h - cos(angle) * dy * width, 7 + dz * width];
    // Turn both palms toward the skirt and let the four fingertips
    // relax slightly. Keep the original thumb and nail topology.
    const d = (u - w) * 0.445;
    const curl = ease(u, middle, 699);
    const palm = (dy - 16 * curl) * 0.42;
    const spread = dz * 0.4 * (1 + 0.13 * curl);
    const roll = 0.94,
      across = palm * cos(roll) - spread * sin(roll);
    const hand = [
      158 + 0.5 * d + 0.866 * across,
      543 + 0.866 * d - 0.5 * across,
      7 + palm * sin(roll) + spread * cos(roll),
    ];
    const xyz = chest.map((v, i) => lerp(v, lerp(forearm[i], hand[i], ease(u, 469, 520)), arm));
    return [s * xyz[0], xyz[1], xyz[2]];
  };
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
// The VRM splits vertices at UV boundaries, including across knuckles.
// Share shading there and fair the lower legs without shrinking the joints.
function smoothSkin(geometry) {
  const p = geometry.attributes.position,
    indices = geometry.index.array,
    groups = new Map(),
    vertices = [];
  for (let i = 0; i < p.count; i++) {
    const v = new T.Vector3().fromBufferAttribute(p, i);
    const key = v
      .toArray()
      .map((x) => Math.round(1e5 * x))
      .join(",");
    if (!groups.has(key)) groups.set(key, { v, ids: [], adjacent: new Set() });
    const vertex = groups.get(key);
    vertices.push(vertex);
    vertex.ids.push(i);
  }
  for (let i = 0; i < indices.length; i++) {
    const a = vertices[indices[i]],
      b = vertices[indices[i % 3 === 2 ? i - 2 : i + 1]];
    a.adjacent.add(b);
    b.adjacent.add(a);
  }
  for (const weight of [0.52, -0.4, 0.52, -0.4]) {
    for (const a of groups.values()) {
      const row = 1094 - a.v.y * 500;
      if (row < 658 || row > 936 || !a.adjacent.size) continue;
      const avg = new T.Vector3();
      for (const b of a.adjacent) avg.add(b.v);
      a.next = a.v.clone().lerp(avg.divideScalar(a.adjacent.size), weight);
    }
    for (const a of groups.values()) if (a.next) a.v = a.next;
  }
  vertices.forEach(({ v }, i) => p.setXYZ(i, v.x, v.y, v.z));
  geometry.computeVertexNormals();
  const normal = geometry.attributes.normal;
  for (const { ids } of groups.values()) {
    if (ids.length < 2) continue;
    const n = new T.Vector3();
    for (const id of ids) n.add(new T.Vector3().fromBufferAttribute(normal, id));
    n.normalize();
    for (const id of ids) normal.setXYZ(id, n.x, n.y, n.z);
  }
}
export function presetBody(base, outfit, sheet) {
  const root = new T.Group(),
    fit = pose(base);
  const skin = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
  // Only the body, foot and hand primitives. Scalp/face and the top of
  // the neck are already drawn by the adjustable head pass.
  const parts = new Map([
    [13080, "VRoidBody"],
    [6906, "VRoidHands"],
    [2532, "VRoidFeet"],
  ]);
  base.traverse((m) => {
    if (!m.isMesh || !m.material.name.includes("Body_00_SKIN")) return;
    const { attributes, index } = m.geometry,
      name = parts.get(index.count);
    if (!name) return;
    const src = attributes.position,
      p = [],
      colour = [],
      ids = new Map(),
      indices = [];
    for (let i = 0; i < index.count; i += 3) {
      const face = index.array.subarray(i, i + 3);
      if (aboveCollar(src, face)) continue;
      for (const id of face) {
        if (!ids.has(id)) {
          ids.set(id, ids.size);
          const [x, y, z] = fit(-src.getX(id) * 1000, src.getY(id) * 1000, -src.getZ(id) * 1000);
          p.push(x * 0.002, (1094 - y) * 0.002, z * 0.002);
          const shadow = (1 - ease(y, 707, 753)) * ease(y, 633, 698);
          const pink = ease(y, 566, 607) * (name === "VRoidHands" ? 1 : 0);
          colour.push(
            1 - 0.1 * shadow,
            0.79 - 0.19 * shadow - 0.1 * pink,
            0.7 - 0.16 * shadow - 0.07 * pink
          );
        }
        indices.push(ids.get(id));
      }
    }
    const geo = new T.BufferGeometry();
    geo.setIndex(indices);
    geo.setAttribute("position", new T.Float32BufferAttribute(p, 3));
    geo.setAttribute("color", new T.Float32BufferAttribute(colour, 3));
    smoothSkin(geo);
    const mesh = new T.Mesh(geo, skin);
    mesh.name = name;
    root.add(mesh);
    parts.delete(index.count);
  });
  if (parts.size) throw Error("预制素体缺少 " + Array.from(parts.values()).join("、"));
  const cloth = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
  for (const src of outfit) {
    if (!["Bodice", "Sleeves", "Skirt", "Apron", "Embroidery", "Tail", "Legs"].includes(src.name))
      continue;
    const geo = src.geometry.clone(),
      p = geo.attributes.position;
    if (src.name === "Legs") footwear(geo);
    if (src.name === "Bodice") {
      for (let i = 0; i < p.count; i++) {
        const k = 1 + 0.14 * (1 - ease(1094 - p.getY(i) / 0.002, 264, 290));
        p.setXYZ(i, p.getX(i) * k, p.getY(i), p.getZ(i) * k);
      }
      geo.computeVertexNormals();
    }
    const mesh = new T.Mesh(geo, cloth);
    mesh.name = src.name === "Legs" ? "ShoesAndSocks" : src.name;
    root.add(mesh);
  }
  dress(sheet, root);
  return root;
}
