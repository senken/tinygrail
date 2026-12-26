import { Vector3 as V, Quaternion as Q, MathUtils } from "three";
import { bodicePoint } from "./spine.js";
import { fingerRig, anchors } from "./rig.js";
import { height, scale } from "./neck.js";
import { palmFrame } from "./thinking.js";

const { clamp, smoothstep } = MathUtils;
const axis = new V(0, 0, 1);
const normals = Array.from(
  { length: 24 },
  (_, i) => new V(Math.cos((i * Math.PI) / 12), 0, Math.sin((i * Math.PI) / 12))
);
const move = (v, center, q) => v.sub(center).applyQuaternion(q).add(center);
const bone = (a, b, q) => b.clone().sub(a).applyQuaternion(q);

// A stack of convex horizontal sections, measured once on the fitted
// meshes. Keep face, fitted top and flared skirt in their own bone frames.
function surface(vertices) {
  if (!vertices.length) return null;
  const bottom = Math.min(...vertices.map((p) => p.y)),
    top = Math.max(...vertices.map((p) => p.y));
  const rows = Math.ceil((top - bottom) / 10);
  const planes = Array.from({ length: rows + 1 }, (_, i) => {
    const band = vertices.filter((p) => Math.abs(p.y - bottom - i * 10) < 15);
    return normals.map((n) => band.reduce((r, p) => Math.max(r, n.dot(p)), 0));
  });
  return (p, margin, hit, transform) => {
    if (p.y < bottom - margin || p.y > top + margin) return;
    const u = clamp((p.y - bottom) / 10, 0, rows - 1e-6),
      i = Math.floor(u),
      t = u - i;
    let gap = -Infinity,
      normal;
    for (let k = 0; k < normals.length; k++) {
      const d = normals[k].dot(p) - planes[i][k] * (1 - t) - planes[i + 1][k] * t;
      if (d >= margin - hit.depth) return;
      if (d > gap) {
        gap = d;
        normal = normals[k];
      }
    }
    if (gap < margin - hit.depth) {
      hit.depth = margin - gap;
      hit.normal.copy(normal);
      if (transform) hit.normal.applyQuaternion(transform);
    }
  };
}

export function contactGeometry(root, params, binding) {
  const joints = anchors(params);
  root.updateMatrixWorld(true);
  function points(names, head = false) {
    const result = [];
    for (const name of names) {
      const mesh = root.getObjectByName(name);
      if (!mesh?.visible) continue;
      const p = mesh.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const v = new V().fromBufferAttribute(p, i);
        if (head) {
          v.applyMatrix4(mesh.matrixWorld);
          v.y -= height(1094);
          v.divideScalar(scale);
        } else v.multiplyScalar(500);
        result.push(v);
      }
    }
    return result;
  }
  const hands = [[], []];
  points(["VRoidHands"]).forEach((p, i) => {
    const j = +(p.x > 0);
    // Sample the palm, knuckles and all five tips; omit the sleeve seam.
    if (i % 5 === 0 && p.distanceTo(joints.sides[j].wrist) > 10) hands[j].push({ p, i });
  });
  const skirt = points(["Skirt", "Apron"]);
  // At a deliberate contact a broad convex hull leaves the hand floating.
  // Index the actual side panels in height/depth bins. Probe along the
  // lateral axis so that the palm stays on the same side throughout.
  const edges = [new Map(), new Map()];
  for (const v of skirt) {
    const grid = edges[+(v.x > 0)];
    const y = Math.round(v.y / 4),
      z = Math.round(v.z / 4);
    for (let u = y - 1; u <= y + 1; u++)
      for (let t = z - 1; t <= z + 1; t++) {
        const key = u * 1024 + t;
        grid.set(key, Math.max(grid.get(key) ?? 0, Math.abs(v.x)));
      }
  }
  return {
    edges,
    cuff:
      root.getObjectByName("Sleeves")?.geometry.attributes.position.count > 2 * 17 * 24 ? 22 : 13,
    hands,
    fingers: fingerRig(binding, joints),
    top: surface(points(["Bodice"])),
    skirt: surface(skirt),
    head: surface(points(["Face", "Scalp"], true)),
  };
}

// Infer hands on hips from sustained elbow flare and a wrist near the
// same-side belt. Use body landmarks even when gloves hide all fingertips.
function stance(data, j) {
  const sign = j ? 1 : -1;
  const support = data.frames.map(({ body: p }) => {
    if (!p) return 0;
    const w = p[16 - j],
      e = p[14 - j],
      h = p[24 - j];
    const torso = (p[23][1] + p[24][1] - p[11][1] - p[12][1]) / 2;
    if (torso < 0.05) return 0;
    const x = (sign * data.width) / (data.height * torso);
    const lateral = (w[0] - (p[23][0] + p[24][0]) / 2) * x;
    const high = (h[1] - w[1]) / torso;
    const flare = (e[0] - w[0]) * x;
    const drop = (w[1] - e[1]) / torso;
    const inBand = (v, a, b, c, d) => smoothstep(v, a, b) * (1 - smoothstep(v, c, d));
    return (
      inBand(lateral, 0.07, 0.2, 0.47, 0.58) *
      inBand(high, 0.12, 0.25, 0.48, 0.59) *
      inBand(drop, -0.05, 0.1, 0.36, 0.51) *
      smoothstep(flare, 0.12, 0.23) *
      smoothstep(w[3], 0.36, 0.72) *
      (1 - smoothstep(Math.abs(w[6] - h[6]), 0.19, 0.34))
    );
  });
  // Require several consecutive observations. Enter and leave smoothly,
  // including clips that begin or end in a held gesture.
  const r = Math.max(1, Math.round(0.1 * data.fps));
  const hold = support.map((_, i) => {
    const window = support.slice(Math.max(0, i - r), i + r + 1);
    return smoothstep(window.reduce((a, b) => a + b, 0) / window.length, 0.34, 0.76);
  });
  return hold.map((_, i) => {
    let sum = 0,
      weight = 0;
    for (let k = Math.max(0, i - r); k <= Math.min(i + r, hold.length - 1); k++) {
      const w = r + 1 - Math.abs(k - i);
      sum += hold[k] * w;
      weight += w;
    }
    return sum / weight;
  });
}

function waistPose(a, joints, binding) {
  const base = (name) => {
    const [x, y, z] = binding.bones.find((b) => b.id === a.name + name).origin;
    return joints.at(x * a.s, y, z);
  };
  const rest = palmFrame(a.wrist, base("中指１"), base("人指１"), base("小指１"));
  const across = new V(0, 1, 0)
    .applyQuaternion(rest)
    .applyAxisAngle(axis, (a.s * 39 * Math.PI) / 180);
  const normal = new V(0.94 * a.s, 0, 0.34).normalize();
  const along = new V(0.43 * a.s, -1, 0.21).normalize();
  const thumb = normal.clone().cross(along).multiplyScalar(-a.s).normalize();
  const palm = palmFrame(new V(), along, thumb, new V()).multiply(rest.invert());
  const wrist = joints.at(84 * a.s, 451, 44);
  return (f, j, t) => {
    if (!t) return;
    const pose = f.arms[j];
    const local = f.q.上半身.clone().invert();
    pose.palm.slerp(local.clone().multiply(palm), t);
    for (const finger of "人中薬小")
      for (const [k, id] of Array.from("１２３").entries()) {
        const key = a.name + finger + "指" + id;
        f.q[key].slerp(new Q().setFromAxisAngle(across, -a.s * [0.1, 0.18, 0.12][k]), t * 0.85);
      }
    return f.spine
      ? wrist.clone().applyMatrix4(f.spine.chest.clone().invert())
      : move(wrist.clone(), joints.waist, local);
  };
}

function endpoints(a, pose) {
  const start = move(a.arm.clone(), a.collar, pose.collar);
  const elbow = bone(a.arm, a.elbow, pose.up).add(start);
  return { elbow, wrist: bone(a.elbow, a.wrist, pose.fore).add(elbow) };
}

function reach(a, pose, goal, pole, chain) {
  const start = move(a.arm.clone(), a.collar, pose.collar);
  const [e, w] = chain(start, goal, pole, a.arm.distanceTo(a.elbow), a.elbow.distanceTo(a.wrist));
  const align = (from, to, q, v) =>
    q.premultiply(new Q().setFromUnitVectors(bone(from, to, q).normalize(), v.normalize()));
  align(a.arm, a.elbow, pose.up, e.clone().sub(start));
  align(a.elbow, a.wrist, pose.fore, w.clone().sub(e));
}

function offsets(surface, a, f, j) {
  const palm = f.arms[j].palm;
  return surface.hands[j].map(({ p, i }) => {
    const v = p.clone();
    surface.fingers.skin(v, i);
    return v.sub(a.wrist).applyQuaternion(palm);
  });
}

// Probe deformed hand samples in chest space. Transform the probes to
// the skirt/head, then bring the separating normal back to the arm solver.
function probe(surface, joints, f, cloud, wrist) {
  const chest = f.q.上半身,
    inv = chest.clone().invert(),
    head = f.q.頭,
    back = head.clone().invert();
  const hit = { normal: new V(), depth: 0 };
  const target = new V(),
    bind = new V(),
    scratch = new V();
  const topPoint = new V(),
    topHit = { normal: new V(), depth: 0 };
  const v = new V(),
    tmp = new V();
  for (let i = -1; i < cloud.length; i++) {
    v.copy(wrist);
    if (i >= 0) v.add(cloud[i]);
    const margin = i < 0 ? 15 : 2.5;
    if (f.spine) {
      target.copy(v).applyMatrix4(f.spine.chest);
      surface.skirt?.(target, margin, hit, inv);
      // Invert the same blended bodice skinning as the renderer near
      // the belt. Above the blend the probe is already in chest space.
      if (v.y >= joints.upperChest.y + 20) surface.top?.(v, margin, hit);
      else if (target.y >= joints.waist.y - 50) {
        bind.copy(v);
        for (let pass = 0; pass < 3; pass++) {
          bodicePoint(topPoint, bind, joints, f.spine, scratch);
          bind.sub(topPoint.sub(target));
        }
        topHit.depth = hit.depth;
        surface.top?.(bind, margin, topHit);
        if (topHit.depth > hit.depth) {
          hit.depth = topHit.depth;
          // Map the escape direction through the local cloth blend.
          bodicePoint(topPoint, bind, joints, f.spine, scratch);
          bind.add(topHit.normal);
          bodicePoint(tmp, bind, joints, f.spine, scratch);
          hit.normal.copy(tmp).sub(topPoint).normalize().applyQuaternion(inv);
        }
      }
    } else {
      surface.top?.(v, margin, hit);
      surface.skirt?.(move(tmp.copy(v), joints.waist, chest), margin, hit, inv);
    }
    surface.head?.(move(tmp.copy(v), joints.neck, back), margin, hit, head);
  }
  return hit;
}

// Separate the projected volumes of both palms, including the knuckles
// and the wide wrist seams. Choose a short exit direction and favour
// continuity over swapping front/back in the middle of a crossing.
function separate(clouds, goals, hint, cuff, contacts) {
  const between = goals[1].clone().sub(goals[0]);
  if (between.lengthSq() > 200 * 200) return new V();
  const sleeves = goals.map((w, j) =>
    contacts[j].elbow.clone().sub(w).normalize().multiplyScalar(21)
  );
  const axes = [axis, new V(1, 0, 0), new V(0, 1, 0), between.clone().normalize()];
  for (const cloud of clouds) {
    const center = cloud.reduce((v, p) => v.add(p), new V()).normalize();
    const across = cloud.reduce(
      (v, p) =>
        Math.abs(p.dot(center)) < p.length() * 0.92 && p.lengthSq() > v.lengthSq() ? p : v,
      new V()
    );
    const n = center.clone().cross(across).normalize();
    axes.push(center, n, n.clone().cross(center));
  }
  if (hint.lengthSq() > 0.1) axes.push(hint.clone().normalize());
  let best = Infinity,
    correction = new V();
  for (const n of axes) {
    if (n.lengthSq() < 0.9) continue;
    const l = sleeves[0].dot(n),
      r = sleeves[1].dot(n);
    let loA = Math.min(-cuff, l - cuff - 4),
      hiA = Math.max(cuff, l + cuff + 4),
      loB = Math.min(-cuff, r - cuff - 4),
      hiB = Math.max(cuff, r + cuff + 4);
    for (const p of clouds[0]) {
      const d = p.dot(n);
      loA = Math.min(loA, d - 2);
      hiA = Math.max(hiA, d + 2);
    }
    for (const p of clouds[1]) {
      const d = p.dot(n);
      loB = Math.min(loB, d - 2);
      hiB = Math.max(hiB, d + 2);
    }
    const offset = between.dot(n);
    const forward = hiA - loB - offset,
      reverse = hiB - loA + offset;
    if (forward <= 0 || reverse <= 0) return new V();
    for (const d of [forward, -reverse]) {
      const score =
        Math.abs(d) * (1 - 0.52 * Math.abs(n.z)) -
        clamp(hint.dot(n) * Math.sign(d), -26, 26) * 0.85;
      if (score < best) {
        best = score;
        correction.copy(n).multiplyScalar(d);
      }
    }
  }
  return correction;
}
function project(surface, joints, f, goals, hint, chain) {
  surface.fingers.update(f.q, 1);
  const clouds = joints.sides.map((a, j) => offsets(surface, a, f, j));
  const pair = new V();
  // The IK chain clamps an unreachable target. Keep the projected
  // contacts inside that same sphere so a fully extended wrist cannot
  // snap back through the apron after separation.
  const limits =
    f.spine &&
    joints.sides.map((a, j) => ({
      origin: move(a.arm.clone(), a.collar, f.arms[j].collar),
      length: a.arm.distanceTo(a.elbow) + a.elbow.distanceTo(a.wrist) - 0.05,
    }));
  for (let pass = 0; pass < (limits ? 14 : 6); pass++) {
    if (limits)
      for (const [j, { origin, length }] of limits.entries())
        goals[j].sub(origin).clampLength(0, length).add(origin);
    let moved = false;
    const elbows = limits
      ? joints.sides.map((a, j) => ({
          elbow: chain(
            limits[j].origin,
            goals[j],
            f.contacts[j].elbow,
            a.arm.distanceTo(a.elbow),
            a.elbow.distanceTo(a.wrist)
          )[0],
        }))
      : f.contacts;
    const correction = separate(clouds, goals, hint, surface.cuff, elbows);
    if (correction.lengthSq() > 0.01) {
      goals[0].addScaledVector(correction, -0.5);
      goals[1].addScaledVector(correction, 0.5);
      pair.add(correction);
      moved = true;
    }
    for (let j = 0; j < 2; j++) {
      const hit = probe(surface, joints, f, clouds[j], goals[j]);
      if (hit.depth > 0.1) {
        goals[j].addScaledVector(hit.normal, hit.depth);
        moved = true;
      }
    }
    if (!moved) break;
  }
  for (const [j, t] of f.waist.entries()) {
    if (t <= 0.5) continue;
    const q = f.q.上半身,
      sgn = j ? 1 : -1;
    let gap = Infinity;
    for (const p of clouds[j]) {
      const v = p.clone().add(goals[j]);
      if (f.spine) v.applyMatrix4(f.spine.chest);
      else move(v, joints.waist, q);
      const x = surface.edges[j].get(Math.round(v.y / 4) * 1024 + Math.round(v.z / 4));
      if (x) gap = Math.min(gap, sgn * v.x - x);
    }
    if (Number.isFinite(gap))
      goals[j].add(
        new V(
          sgn * clamp((f.spine ? 0.5 : -1) - gap, -24, 24) * smoothstep(t, 0.5, 0.97),
          0,
          0
        ).applyQuaternion(q.clone().invert())
      );
  }
  return pair;
}

export function prepareHands(frames, data, joints, binding) {
  const weights = [0, 1].map((j) => stance(data, j));
  const waist = joints.sides.map((a) => waistPose(a, joints, binding));
  frames.forEach((f, i) => {
    f.waist = weights.map((track) => track[i]);
    f.contacts = joints.sides.map((a, j) => {
      const pose = f.arms[j],
        t = f.waist[j],
        { wrist, elbow } = endpoints(a, pose);
      const target = waist[j](f, j, t);
      if (t) {
        wrist.lerp(target, t);
        elbow.lerp(a.arm.clone().add(new V(a.s * 106, -76, -10)), t);
      }
      return { wrist, elbow };
    });
  });
}

export function* constrainHands(frames, data, joints, surface, chain) {
  // During a spin the raw depth can switch sides of the body in a single
  // frame. Smooth only those discontinuities before projecting the path,
  // otherwise the nearest exit can jump straight through the torso.
  for (const [j, a] of joints.sides.entries()) {
    const tolerance = a.wrist.distanceTo(a.elbow) * 0.15 * (25 / data.fps) ** 2;
    for (let pass = 0; pass < 5; pass++) {
      const path = frames.map((f) => f.contacts[j].wrist.clone());
      for (let i = 1; i + 1 < path.length; i++) {
        const c = frames[i].contacts[j];
        const mid = path[i - 1].clone().lerp(path[i + 1], 0.5);
        const gain = smoothstep(mid.distanceTo(path[i]), tolerance * 0.35, tolerance);
        if (gain > 0) {
          c.relaxed = true;
          c.wrist.lerp(
            mid,
            gain *
              0.52 *
              (1 - frames[i].waist[j]) *
              (1 - 0.68 * (frames[i].reaches?.[j]?.gain ?? 0))
          );
        }
      }
    }
  }
  let hint = new V();
  for (const [i, f] of frames.entries()) {
    if (i % 1200 === 0) yield "手部避碰 · " + Math.floor((i / frames.length) * 100) + "%";
    const goals = f.contacts.map((c) => c.wrist.clone());
    hint = project(surface, joints, f, goals, hint, chain);
    f.contacts.forEach((c, j) => (c.shift = goals[j].sub(c.wrist).clampLength(0, 75)));
  }
  yield "平滑接触轨迹";
  // Spread a correction into adjacent frames to approach the surface
  // gradually, then re-project any residual penetration.
  const r = Math.max(1, Math.round(data.fps * 0.065));
  frames.forEach((f, i) => {
    const goals = f.contacts.map(({ wrist }, j) => {
      const shift = new V();
      let sum = 0;
      for (let k = Math.max(0, i - r); k <= Math.min(i + r, frames.length - 1); k++) {
        const w = r + 1 - Math.abs(k - i);
        shift.addScaledVector(frames[k].contacts[j].shift, w);
        sum += w;
      }
      return wrist.clone().addScaledVector(shift, 1 / sum);
    });
    if (
      f.contacts.some(
        (c, j) =>
          c.relaxed ||
          c.shift.lengthSq() > 0.01 ||
          c.wrist.distanceToSquared(goals[j]) > 0.01 ||
          f.waist[j]
      )
    ) {
      const direction = f.contacts[1].shift.clone().sub(f.contacts[0].shift);
      project(surface, joints, f, goals, direction, chain);
      for (const [j, a] of joints.sides.entries()) {
        const c = f.contacts[j];
        if (c.relaxed || goals[j].distanceToSquared(c.wrist) > 0.01 || f.waist[j])
          reach(a, f.arms[j], goals[j], c.elbow, chain);
      }
    }
  });
  for (const f of frames) delete f.contacts;
}
