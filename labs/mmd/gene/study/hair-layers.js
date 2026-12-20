import { MathUtils, Quaternion, Vector3 } from "three";
import { reparametrize } from "./lock-pattern.js";

const { sin, cos, PI, hypot, max } = Math;
const { smoothstep: ease, lerp } = MathUtils;
const rad = PI / 180;

// These guides follow the part and the overlapping temple leaves in the
// front/oblique cells. A short return ABOVE the part precedes the descent.
// Each key holds lateral distance, drop, forward depth, half-width and roll.
// The near rim of the inner temple overlaps the upper edge of the fringe.
// prettier-ignore
const templePaths = [
 [[7,22,122,6,-3],[27,6,123,9,0],[53,8,126,14,0],[96,38,140,28,-2],[124,96,154,33,-1],[153,158,137,36,3],[163,221,99,36,13],[156,276,87,30,19],[129,312,98,15,24],[99,325,117,.45,26]],
 [[8,10,74,4,-8],[34,-9,88,13,-10],[89,3,100,29,-8],[143,46,93,47,-9],[172,120,71,65,-7],[184,184,57,64,-4],[183,251,53,54,7],[160,303,65,45,13],[123,333,88,24,17],[82,351,108,.45,20]]
];
// Back centre tapers to a V between the two long overlying curtains.
// Coordinates for the back and free arches use positive posterior depth.
// prettier-ignore
const shield = [
 [0,-19,41,6,0],[0,-7,135,26,0],[0,65,219,49,0],[0,142,241,65,0],
 [0,245,239,60,0],[0,307,246,45,0],[0,365,255,22,0],[0,414,262,.45,0]
];
// Narrow independent loops seen against white in the front/back and side
// references. Both ends re-enter the main hair. The gaps are physical.
// prettier-ignore
const arches=[
 [[158,128,38,2,-35],[188,197,47,9,-40],[200,248,58,11,-43],[251,298,69,11,-44],[249,337,80,11,-50],[212,371,101,11,-69],[293,402,120,16,-86],[359,462,132,18,-73],[319,526,156,19,-58],[280,565,184,19,-59],[316,631,194,24,-75],[414,687,208,26,-67],[436,769,219,25,-61],[357,805,202,22,-51],[348,883,169,17,-51],[421,881,142,9,-53],[432,841,141,.45,-56]],
 [[53,144,184,2,5],[69,207,215,7,14],[93,312,240,10,42],[137,374,316,11,47],[142,423,319,12,50],[146,449,284,14,55],[178,481,314,15,60],[185,543,344,17,63],[165,605,275,20,70],[211,646,344,18,73],[219,700,408,18,77],[201,783,390,18,86],[187,823,319,13,94],[158,882,284,.4,106]]
];

function guide(lock, keys, sign, yaw, settings, title, layer, forward = false) {
  const at = reparametrize(keys, (p, q) => hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
  const a = sign * yaw * rad,
    s = sin(a),
    c = cos(a);
  const points = lock.frames.map(({ t }) => {
    const [x, h, d, w, roll] = at(t),
      z = forward ? d : -d;
    const bias = layer === "arch" ? 44 * ease(t, 0, 0.28) : 15 * ease(t, 0, 0.4);
    return {
      t,
      h: layer === "arch" ? h + (settings.length - 1) * max(0, h - 352) : h,
      w,
      r: s * sign * x + c * z + bias * (settings.bend - 1),
      across: c * sign * x - s * z,
      spin: sign * settings.twist * roll * rad,
    };
  });
  return { points, a, side: sign, layer, transport: true, title };
}

export function specialLayer(lock, source, settings) {
  if (lock.kind === "face" && lock.id >= 5) {
    const outer = lock.id === 6;
    return guide(
      lock,
      templePaths[lock.id - 5],
      source.sign,
      outer ? 69 : 43,
      settings,
      (source.sign < 0 ? "左" : "右") + (outer ? "鬓角外片" : "鬓角内片"),
      "temple",
      true
    );
  }
  if (lock.kind === "waves" && lock.id === 6)
    return guide(lock, shield, 1, 180, settings, "后脑中央覆片", "shield");
  if (lock.kind === "wisps") {
    const j = lock.id % 2,
      sign = lock.id < 2 ? -1 : 1;
    return guide(
      lock,
      arches[j],
      sign,
      j ? 159 : 106,
      settings,
      (sign < 0 ? "左" : "右") + (j ? "后缘拱形散发" : "侧缘拱形散发"),
      "arch"
    );
  }
}

// A transported transverse vector stays continuous through a horizontal
// tangent at the part or at the tip of a helix. Anchor near the widest row
// on the head, then propagate in BOTH directions before applying the roll.
export function sweepLayer(rig, rows, angle, ox, oz, data) {
  const s = sin(angle),
    c = cos(angle),
    last = rows.length - 1;
  const centers = rows.map(
    ({ r, across, h }) => new Vector3(s * r + c * across + ox, 226 - h, c * r - s * across + oz)
  );
  // Keep the root bit-identical even for the centre sheet at sin(pi).
  const root = rows[0];
  centers[0].set(
    Math.sin(rig.a) * root.r + Math.cos(rig.a) * root.across,
    226 - root.h,
    Math.cos(rig.a) * root.r - Math.sin(rig.a) * root.across + (rig.z || 0)
  );
  const axis = centers.map((_, i) =>
    new Vector3()
      .subVectors(centers[Math.min(last, i + 1)], centers[Math.max(0, i - 1)])
      .normalize()
  );
  const anchor = rows.findIndex((p) => p.h >= 160);
  const cross = [];
  cross[anchor] = new Vector3(c, 0, -s).projectOnPlane(axis[anchor]).normalize();
  const q = new Quaternion();
  for (const dir of [-1, 1]) {
    for (let i = anchor + dir; i >= 0 && i <= last; i += dir) {
      q.setFromUnitVectors(axis[i - dir], axis[i]);
      cross[i] = cross[i - dir].clone().applyQuaternion(q);
    }
  }
  let k = 0;
  rows.forEach(({ w, spin }, i) => {
    const u = cross[i].applyAxisAngle(axis[i], spin).multiplyScalar(w * rig.side);
    const p = centers[i];
    for (let j = -6; j <= 6; j++) {
      data[k++] = p.x + u.x * (j / 6);
      data[k++] = p.y + u.y * (j / 6);
      data[k++] = p.z + u.z * (j / 6);
    }
  });
  return data;
}
