import * as T from "three";

const { smoothstep, lerp, clamp } = T.MathUtils;
const { abs, sign } = Math;

function profile(keys, y) {
  let i = 1;
  while (i < keys.length - 1 && keys[i][0] < y) i++;
  const a = keys[i - 1],
    b = keys[i],
    t = clamp((y - a[0]) / (b[0] - a[0]), 0, 1);
  return a.slice(1).map((v, k) => lerp(v, b[k + 1], t));
}

// Measure the actual posed torso in horizontal sections. Ignore the arms
// and the hands so neither of them can expand the bodice.
function torso(body) {
  const { position: p, armWeight } = body.geometry.attributes;
  const tri = body.geometry.index.array;
  const points = Array.from({ length: p.count }, (_, i) => [
    p.getX(i) * 500,
    1094 - p.getY(i) * 500,
    p.getZ(i) * 500,
  ]);
  function slice(y) {
    let width = 0,
      front = -Infinity,
      back = Infinity;
    for (let j = 0; j < tri.length; j++) {
      const i = tri[j],
        k = tri[j % 3 === 2 ? j - 2 : j + 1];
      if (armWeight.getX(i) > 0.5 || armWeight.getX(k) > 0.5) continue;
      const a = points[i],
        b = points[k];
      if (a[1] > y === b[1] > y) continue;
      const t = (y - a[1]) / (b[1] - a[1]);
      const x = lerp(a[0], b[0], t),
        z = lerp(a[2], b[2], t);
      width = Math.max(width, abs(x));
      front = Math.max(front, z);
      back = Math.min(back, z);
    }
    return [width, (front + back) / 2, (front - back) / 2];
  }
  // Original pattern stations: row, half width, depth centre, half depth.
  const pattern = [
    [264, 21, 0, 23],
    [269, 33, 0, 26],
    [281, 71, 0, 44],
    [291, 85, -1, 50],
    [307, 87, 3, 56],
    [334, 80, 9, 63],
    [359, 70, 9, 60],
    [386, 60, 7, 51],
    [401, 54, 5, 49],
    [425, 56, 6, 51],
    [460, 71, 8, 62],
    [520, 98, 11, 81],
    [600, 134, 15, 108],
    [720, 185, 20, 144],
  ];
  const stations = pattern.map(([row, w, center, d]) => {
    const y = row + lerp(9, 20, smoothstep(row, 264, 380));
    const [half, mid, radius] = slice(y);
    const ease = smoothstep(row, 271, 298) * (1 - smoothstep(row, 435, 560));
    // Keep the silhouette of the pattern. Once the underlying torso
    // is masked it need not stretch over every peak in the cross-section.
    const c = lerp(center, mid, ease * 0.65);
    const sx = 1 + ease * clamp((half + 4) / w - 1, 0, 0.08);
    const dz = 1 + ease * clamp((radius + 4) / d - 1, 0, 0.08);
    return [row, y, sx, c - center * dz, dz];
  });
  return (x, y, z) => {
    const [h, sx, offset, sz] = profile(stations, y);
    const collar = 1 + 0.36 * (1 - smoothstep(y, 266, 287));
    return [x * sx * collar, y > 720 ? y + 20 : h, z * sz * collar + offset];
  };
}

function sleeveFit(joint, geo) {
  const shoulder = joint("UpperArm"),
    elbow = joint("LowerArm"),
    wrist = joint("Hand");
  const line = [shoulder, elbow, wrist].map(([x, y, z]) => [y, x, z]);
  const p = geo.attributes.position;
  // Measure each circular station on the pattern before moving it. The
  // bell sleeve, upper band and cuff have 25, 7 and 10 rings per side.
  const rings = [];
  for (let i = 0; i < 42; i++) {
    const center = new T.Vector3();
    for (let j = 0; j < 24; j++) {
      const k = i * 24 + j;
      center.add(new T.Vector3(abs(p.getX(k)) * 500, 1094 - p.getY(k) * 500, p.getZ(k) * 500));
    }
    rings.push(center.multiplyScalar(1 / 24));
  }
  const station = (y) => lerp(shoulder[1], wrist[1], (y - 307) / (544 - 307));
  return (x, y, z, id) => {
    const ring = Math.floor((id % (p.count / 2)) / 24);
    const c = rings[ring];
    const h = station(c?.y ?? y);
    const [cx, cz] = profile(line, h);
    const [a, b] = h < elbow[1] ? [shoulder, elbow] : [elbow, wrist];
    const angle = Math.atan2(b[0] - a[0], b[1] - a[1]);
    if (!c) {
      // Lace and buttons are small separate pieces attached to the cuff.
      const [u, v] = profile(
        [
          [505, 142, 7],
          [544, 158, 7],
          [565, 168, 7],
        ],
        y
      );
      return [sign(x) * (cx + abs(x) - u), h, cz + z - v];
    }
    const margin =
      1 +
      0.09 * (1 - smoothstep(c.y, 310, 355)) +
      0.12 * smoothstep(c.y, 352, 379) * (1 - smoothstep(c.y, 418, 475));
    const lateral = sign(abs(x) - c.x) * Math.hypot(abs(x) - c.x, y - c.y) * margin;
    return [
      sign(x) * (cx + Math.cos(angle) * lateral),
      h - Math.sin(angle) * lateral,
      cz + (z - c.z) * margin,
    ];
  };
}

function footwearFit(joint) {
  const [x, y, z] = joint("Foot");
  const [, toeY] = joint("ToeBase");
  return (u, row, v, i) => {
    const t = smoothstep(row, 990, 1065);
    const h = lerp(y - 12, toeY + 19, (row - 1000) / 72);
    const ankle = smoothstep(row, 956, 1005);
    const dx = lerp(50, 45, t);
    // Centre the ruffle on the shin, taper the instep, and keep the
    // original rounded toe instead of stretching it to the bare foot.
    const center = x + 3 * (1 - ankle) + 3 * t + smoothstep(v, 12, 75) * 2;
    const width = lerp(1.16, 0.94, ankle);
    const depth = lerp(1.36, 1.1, ankle);
    // Vertex ranges in the paired Astra pattern after removing the old calves.
    const id = i % 5260,
      bow = id >= 2212 && id < 2936,
      heel = id >= 4480 && id < 4732,
      toeTrim = id >= 4732;
    // Clear the calf on the upper row of gathered lace.
    if (id >= 868 && id < 2212 && row < 955) {
      const a = Math.atan2(u - sign(u) * 51, v - 2);
      u += 4.5 * Math.sin(a);
      v += 3.0 * Math.cos(a);
    }
    return [
      sign(u) * (center + (abs(u) - dx) * width * (heel ? 0.94 : 1)),
      h + (heel ? 7 * (1 - smoothstep(row, 1074, 1094)) : 0),
      z - 7 * (1 - ankle) + depth * (v - 2) - (bow ? 4 : toeTrim ? 0.75 : 0),
    ];
  };
}

// Resize sleeves around their own centreline, so adding ease does not
// move them away from the elbows. The extra decoration follows the cuff.
export function sleeveCenters(mesh) {
  const p = mesh.geometry.attributes.position;
  const centers = [],
    rings = mesh.geometry.userData.rings ?? 42;
  for (const side of [0, 1]) {
    const start = (side * p.count) / 2;
    for (let ring = 0; ring < rings; ring++) {
      const v = new T.Vector2();
      for (let i = start + ring * 24; i < start + (ring + 1) * 24; i++) {
        v.x += p.getX(i);
        v.y += p.getZ(i);
      }
      centers.push(v.multiplyScalar(500 / 24));
    }
  }
  return (i) =>
    centers[
      (i >= p.count / 2 ? rings : 0) + Math.min(rings - 1, Math.floor((i % (p.count / 2)) / 24))
    ];
}

// A hand can cross the skirt from outside. Keep every finger visible and
// soften the skirt's side near the palm, including the interior lining.
export function handClearance(root) {
  const p = root.getObjectByName("VRoidHands").geometry.attributes.position;
  let inner = Infinity,
    wrist = Infinity,
    low = 0,
    front = -Infinity,
    back = Infinity;
  for (let i = 0; i < p.count; i++) {
    inner = Math.min(inner, Math.abs(p.getX(i)) * 500);
    const y = 1094 - p.getY(i) * 500,
      z = p.getZ(i) * 500;
    wrist = Math.min(wrist, y);
    low = Math.max(low, y);
    front = Math.max(front, z);
    back = Math.min(back, z);
  }
  return (x, y, z) => {
    const dy = Math.max(wrist - y, y - (wrist * 0.28 + low * 0.72), 0);
    const dz = Math.max(back - z, z - front, 0);
    const limit = inner - 6 + 0.004 * (dy * dy + dz * dz);
    const u = Math.abs(x);
    const k = Math.max(0, 1 - Math.abs(u - limit) / 40);
    return Math.sign(x) * (Math.min(u, limit) - 10 * k * k);
  };
}

export function tailor(root, joint) {
  const top = torso(root.getObjectByName("VRoidBody"));
  const sleeve = sleeveFit(joint, root.getObjectByName("Sleeves").geometry),
    shoes = footwearFit(joint);
  for (const mesh of root.children) {
    if (mesh.userData.section === "body") continue;
    const fit = mesh.name === "Sleeves" ? sleeve : mesh.name === "ShoesAndSocks" ? shoes : top;
    const g = mesh.geometry,
      p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const [x, y, z] = fit(p.getX(i) * 500, 1094 - p.getY(i) * 500, p.getZ(i) * 500, i);
      p.setXYZ(i, x * 0.002, (1094 - y) * 0.002, z * 0.002);
    }
    p.needsUpdate = true;
    g.computeVertexNormals();
    g.computeBoundingSphere();
  }
}
