import { coilFrames } from "./ringlet.js";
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
 [[7,22,122,6,-3],[27,12,123,9,0],[53,13,126,14,0],[96,38,140,28,-2],[124,96,159,36,-1],[151,158,142,39,3],[156,221,110,42,12],[147,276,89,32,18],[126,312,89,17,23],[86,325,107,.45,26]],
 [[8,10,74,4,-8],[34,-9,88,13,-10],[89,3,100,29,-8],[143,46,93,47,-9],[172,120,71,66,-6],[188,184,48,71,0],[190,251,24,70,5],[174,301,39,56,5],[133,338,59,26,11],[80,353,81,.45,17]]
];
// Back centre tapers to a V between the two long overlying curtains.
// Coordinates for the back and free arches use positive posterior depth.
// prettier-ignore
const shield = [
 [0,-19,41,6,0],[0,-7,131,34,0],[0,65,209,54,0],[0,142,237,61,0],
 [0,245,239,60,0],[0,307,246,45,0],[0,365,255,22,0],[0,414,262,.45,0]
];
// In the front cell three separate silhouettes cross on each side. The
// fine near-ear stroke on the left ends higher than its counterpart.
// The outer curl comes forward across the shoulder arc. In profile two
// more ribbons define the posterior edge. Every row below is a separate
// spline with its own root, taper and local bend/twist coefficients.
// Keys are [absolute X, drop, posterior depth, half-width, roll].
// prettier-ignore
const arches=[
 ["ear",-1,87, [[148,90,-82,1,-24],[190,144,-76,6,-48],[221,182,-60,6,-68],[232,225,-49,5,-75],[235,272,-41,4,-72],[232,304,-37,3,-74],[195,315,-43,.35,-73]]],
 ["back",-1,159],
 ["ear",1,102, [[125,96,47,1,-16],[176,163,38,5,-33],[205,213,46,7,-42],[223,256,58,7,-52],[239,293,77,7,-58],[241,331,99,8,-54],[228,362,128,7,-52],[193,379,146,.45,-54]]],
 ["back",1,159],
 ["shoulder",-1,120],
 ["shoulder",1,120],
 ["outer",-1,96],
 ["outer",1,96],
 ["trail",-1,155],
 ["trail",1,155]
];
// prettier-ignore
const guides={
 back:[[49,120,174,1,8],[68,209,215,7,14],[93,302,238,10,42],[136,375,304,11,47],[140,422,316,13,49],[132,466,267,10,54],[86,515,238,.4,57]],
 shoulder:[[125,142,26,1,-17],[173,237,20,7,-31],[208,302,39,8,-42],[224,355,72,10,-47],[277,409,127,11,-50],[295,458,164,14,-51],[290,491,161,16,-51],[223,539,130,12,-45],[172,567,103,.4,-40]],
 outer:[[134,235,28,1,-24],[182,318,42,12,-35],[212,375,75,18,-46],[216,435,81,18,-55],[274,476,102,17,-66],[327,520,122,18,-62],[308,584,133,21,-56],[292,637,157,24,-66],[414,687,208,26,-67],[436,769,219,25,-61],[357,805,202,22,-51],[348,883,169,17,-51],[421,881,142,9,-53],[432,841,141,.45,-56]],
 trail:[[70,243,194,1,12],[131,343,241,10,30],[146,412,266,12,47],[178,481,307,15,60],[185,543,335,17,63],[165,605,275,20,70],[211,646,344,18,73],[219,700,408,18,77],[201,783,390,18,86],[187,823,319,13,94],[158,882,284,.4,106]]
};
const arcTitles = {
  ear: "耳侧细弧",
  shoulder: "肩侧拱形发束",
  outer: "下缘外卷",
  back: "后缘上弧",
  trail: "后缘下弧",
};

function guide(lock, keys, sign, yaw, settings, title, layer, forward = false, insetDelta = 0) {
  const at = reparametrize(keys, (p, q) => hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
  const a = sign * yaw * rad,
    s = sin(a),
    c = cos(a);
  const points = lock.frames.map(({ t }) => {
    const [sideX, h, d, w, roll] = at(t),
      x =
        sideX -
        insetDelta * ease(h, 132, 217) * (1 - ease(h, 275, 328)) -
        (layer === "temple" && sign > 0 ? 7 * ease(h, 9, 33) * (1 - ease(h, 142, 215)) : 0),
      z = forward ? d : -d;
    const bias = layer === "arch" ? 22 * ease(t, 0, 0.28) : 15 * ease(t, 0, 0.4);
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
      true,
      // The guide was traced at ten units of inset. Keep the part and tip fixed.
      outer ? 0 : (settings.inset ?? 10) - 10
    );
  }
  if (lock.kind === "waves" && lock.id === 6)
    return guide(lock, shield, 1, 180, settings, "后脑中央覆片", "shield");
  if (lock.kind === "wisps") {
    const [arc, sign, yaw, path = guides[arc]] = arches[lock.id];
    const adjusted =
      arc === "shoulder" && sign === -1
        ? path.map(([x, h, ...p]) => [
            x + 10 * ease(h, 415, 481) * (1 - ease(h, 481, 539)),
            h,
            ...p,
          ])
        : path;
    const rig = guide(
      lock,
      adjusted,
      sign,
      yaw,
      settings,
      (sign < 0 ? "左" : "右") + arcTitles[arc],
      "arch"
    );
    return { ...rig, arc };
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
  if (rig.coil) coilFrames(rows, axis, cross, s, c);
  let k = 0;
  rows.forEach(({ w, spin, orbit }, i) => {
    const p = centers[i],
      curve = orbit?.curve;
    const R = curve ? orbit.radius / orbit.wrap : 0;
    // A polygonal chord is shorter than the arc it samples. Scale the
    // entire developed step (including its vertical component) to keep
    // the centre tangent orthogonal and the 12 chords equal in length.
    const target = (w * rig.side) / 6;
    let step = target;
    if (curve) {
      const { arc } = curve;
      for (let pass = 0; pass < 4; pass++) {
        const a = (step * arc) / (2 * R);
        const sinc = a ? sin(a) / a : 1;
        step = target / Math.sqrt(1 - arc * arc * (1 - sinc * sinc));
      }
    }
    const u = cross[i].applyAxisAngle(axis[i], spin).multiplyScalar(step);
    for (let j = -6; j <= 6; j++) {
      let dx = 0,
        dy = 0,
        dz = 0;
      if (curve) {
        const { normal, tangent, arc } = curve;
        const angle = (j * step * arc) / R;
        const dr = R * (cos(angle) - 1);
        const ds = R * sin(angle) - j * step * arc;
        dx = dr * normal.x + ds * tangent.x;
        dy = dr * normal.y + ds * tangent.y;
        dz = dr * normal.z + ds * tangent.z;
      }
      data[k++] = p.x + u.x * j + dx;
      data[k++] = p.y + u.y * j + dy;
      data[k++] = p.z + u.z * j + dz;
    }
  });
  return data;
}
