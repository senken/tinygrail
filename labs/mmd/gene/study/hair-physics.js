import * as T from "three";
import { windField } from "./wind.js";

const V = T.Vector3,
  Q = T.Quaternion;
const { clamp, smoothstep, degToRad } = T.MathUtils;
const dt = 1 / 120;

// Distances are in fitted head space. Keep the crown and the upper part
// of each sheet attached, including the little bridge above each temple.
function profile(name) {
  if (/刘海/.test(name)) return { pin: 0.54, gain: 0.16, limit: 10, frequency: 23 };
  if (/鬓角|耳侧|覆片/.test(name)) return { pin: 0.43, gain: 0.25, limit: 18, frequency: 20 };
  if (/鬓发/.test(name)) return { pin: 0.22, gain: 0.69, limit: 64, frequency: 14 };
  if (name === "呆毛") return { pin: 0.08, gain: 0.86, limit: 59, frequency: 19 };
  if (/内层/.test(name)) return { pin: 0.32, gain: 0.68, limit: 124, frequency: 10 };
  return { pin: 0.27, gain: 0.88, limit: 164, frequency: 9 };
}

// Both sides of a leaf share their perimeter (hair-surface.js). A saved
// step 4 or 5 may also contain a single, unsubdivided 13-column sheet.
function bind(mesh) {
  const { position, normal, hairFlow, leafShade } = mesh.geometry.attributes;
  if (!hairFlow || !normal) return;
  const thick = !!leafShade && mesh.geometry.index.count === (position.count - 2) * 6;
  const last = thick ? (position.count - 2) / 24 : position.count / 13 - 1;
  if (!Number.isInteger(last) || last < 4) return;
  const { pin, gain, limit, frequency } = profile(mesh.name);
  mesh.updateMatrix();
  const local = mesh.matrix.clone().invert();
  const rows = [];
  let length = 0;
  for (let j = 0; j <= last; j++) {
    const center = new V().fromBufferAttribute(position, j * 13 + 6);
    const head = center.clone().applyMatrix4(mesh.matrix);
    if (j) length += head.distanceTo(rows[j - 1].head);
    rows.push({ center, head, length });
  }
  if (length < 1) return;
  // Equal arc lengths even when the fitter inserted extra rows at a curl.
  const count = clamp(Math.ceil(length / 85), 6, 14);
  let row = 1;
  const nodes = Array.from({ length: count + 1 }, (_, i) => {
    const t = i / count;
    while (row < last && rows[row].length < length * t) row++;
    const a = rows[row - 1],
      b = rows[row];
    const rest = a.head.clone().lerp(b.head, (length * t - a.length) / (b.length - a.length || 1));
    const weight = smoothstep(t, pin, 1);
    return { rest, weight, p: rest.clone(), v: new V(), delta: new V(), rotation: new Q() };
  });
  for (let i = 1; i <= count; i++) nodes[i].span = nodes[i].rest.distanceTo(nodes[i - 1].rest);
  for (const r of rows) {
    const u = (r.length / length) * count;
    r.i = Math.min(count - 1, Math.floor(u));
    r.t = u - r.i;
  }
  const attrs = [position, normal, hairFlow].map((attr) => {
    attr.setUsage(T.DynamicDrawUsage);
    return { attr, base: attr.array.slice() };
  });
  mesh.geometry.computeBoundingSphere();
  // Leave room for the extended dance range even when the lock
  // swings out of its original bounding sphere.
  mesh.geometry.boundingSphere.radius += limit * 1.6 + 60;
  const chain = { nodes, rows, attrs, local, thick, gain, limit, frequency, length };
  for (const n of nodes) {
    n.anchor = n.rest.clone();
    n.goal = n.rest.clone();
    n.shift = new V();
  }
  // Use the trailing part of the fitted centreline, rather than the
  // very last point (which may curl back across a neighbouring lock).
  if (length > 600 && nodes[count].rest.z < 0) {
    const mid = nodes[Math.round(count * 0.75)].rest;
    const side = clamp((mid.x * 0.7 + nodes[count].rest.x * 0.3) / 360, -1, 1);
    const outer = smoothstep(length, 840, 1290);
    mesh.geometry.boundingSphere.radius += length * 0.55;
    chain.fan = {
      direction: new V(
        side * (1.25 - 0.25 * Math.abs(side)),
        0.18 + 0.19 * Math.abs(side),
        -0.55 + 0.45 * Math.abs(side)
      ),
      response: 19 - 7 * outer + 3 * Math.abs(side),
      freedom: 0.56 + 0.37 * outer + 0.19 * Math.abs(side),
      amount: 0,
      speed: 0,
    };
  }
  return chain;
}

const dir = new V(),
  diff = new V(),
  tmp = new V(),
  offset = new V(),
  rotation = new Q();
function deform({ nodes, rows, attrs, local, thick }) {
  const end = nodes.length - 1;
  for (let i = 0; i <= end; i++) {
    const n = nodes[i];
    n.delta.copy(n.p).applyMatrix4(local).sub(tmp.copy(n.rest).applyMatrix4(local));
    if (!n.weight) continue;
    // Minimum swing transports the entire painted cross section and keeps
    // the fitted twist. Bound the swing near tightly curled/returning tips.
    const a = nodes[i - 1],
      b = nodes[Math.min(i + 1, end)];
    dir.copy(b.rest).sub(a.rest).transformDirection(local);
    diff.copy(b.p).sub(a.p).transformDirection(local);
    n.rotation.setFromUnitVectors(dir, diff);
    const angle = 2 * Math.acos(clamp(n.rotation.w, -1, 1));
    if (angle > 0.38) n.rotation.slerp(identity, 1 - 0.38 / angle);
  }
  const last = rows.length - 1;
  for (let j = 0; j <= last; j++) {
    const { center, i, t } = rows[j];
    if (!nodes[i + 1].weight) continue;
    const a = nodes[i],
      b = nodes[i + 1];
    rotation.slerpQuaternions(a.rotation, b.rotation, t);
    // Hermite interpolation of displacement leaves the original high
    // resolution helix intact, rather than resampling it as a polygon.
    offset.copy(a.delta).lerp(b.delta, t * t * (3 - 2 * t));
    if (a.weight)
      offset.addScaledVector(tmp.subVectors(b.delta, nodes[i - 1].delta), 0.5 * t * (1 - t) ** 2);
    offset.addScaledVector(
      tmp.subVectors(nodes[Math.min(i + 2, end)].delta, a.delta),
      -0.5 * t * t * (1 - t)
    );
    offset.add(center).sub(tmp.copy(center).applyQuaternion(rotation));
    basis.makeRotationFromQuaternion(rotation);
    for (let k = 0; k < attrs.length; k++) {
      const { attr, base } = attrs[k];
      transformRow(base, attr.array, j * 13, 13, k === 0);
      if (thick && j && j < last)
        transformRow(base, attr.array, (last + 1) * 13 + (j - 1) * 11, 11, k === 0);
    }
  }
  for (const { attr } of attrs) attr.needsUpdate = true;
}
const identity = new Q(),
  basis = new T.Matrix4();
// One rotation per row shared by positions, normals and hair tangents.
function transformRow(base, out, start, count, translate) {
  const e = basis.elements,
    tx = translate ? offset.x : 0,
    ty = translate ? offset.y : 0,
    tz = translate ? offset.z : 0;
  for (let i = start * 3; i < (start + count) * 3; i += 3) {
    const x = base[i],
      y = base[i + 1],
      z = base[i + 2];
    out[i] = x * e[0] + y * e[4] + z * e[8] + tx;
    out[i + 1] = x * e[1] + y * e[5] + z * e[9] + ty;
    out[i + 2] = x * e[2] + y * e[6] + z * e[10] + tz;
  }
}

// A proxy can already touch the designed silhouette. Only prevent deeper
// penetration, so enabling physics doesn't resize a fitted lock at rest.
function collide(n, capsules) {
  for (const { a, axis, radius } of capsules) {
    diff.subVectors(n.p, a);
    diff.addScaledVector(axis, -clamp(diff.dot(axis) / axis.lengthSq(), 0, 1));
    if (diff.lengthSq() >= radius * radius) continue;
    // Use the supporting plane on the rest side. A radial push from
    // inside the elbow could send a fast strand out through the far side.
    tmp.subVectors(n.rest, a);
    tmp.addScaledVector(axis, -clamp(tmp.dot(axis) / axis.lengthSq(), 0, 1));
    const distance = tmp.length();
    if (distance < 1e-6) continue;
    const depth =
      Math.min(radius, distance) - distance - diff.subVectors(n.p, n.rest).dot(tmp) / distance;
    if (depth > 0) n.p.addScaledVector(tmp, depth / distance);
  }
}

// Match nearby locks at comparable heights. Only resist closing the
// gap; overlapping tips in the original style are deliberately allowed.
function bundleLinks(chains) {
  const links = [];
  const locks = chains.filter((chain) => chain.fan);
  for (const [i, a] of locks.entries()) {
    for (const b of locks.slice(i + 1)) {
      for (const n of a.nodes) {
        if (n.weight < 0.15) continue;
        let best = 135 ** 2,
          match;
        for (const m of b.nodes) {
          if (m.weight < 0.15) continue;
          const d = n.rest.distanceToSquared(m.rest);
          if (d < best) {
            best = d;
            match = m;
          }
        }
        if (!match || best < 20 ** 2) continue;
        const axis = n.rest.clone().sub(match.rest).normalize();
        links.push({ a: n, b: match, axis, span: Math.sqrt(best) });
      }
    }
  }
  return links;
}

function spreadLocks(links, strength) {
  for (const { a, b, axis, span } of links) {
    const gap = diff.subVectors(a.p, b.p).dot(axis);
    const closing = 0.72 * span - gap;
    if (closing <= 0) continue;
    const push = Math.min(closing, 35) * strength * dt * 170;
    a.v.addScaledVector(axis, push * a.weight);
    b.v.addScaledVector(axis, -push * b.weight);
  }
}

// The authored curls already hang under gravity when upright. Transport
// their segment directions into a hanging frame, progressively releasing
// the lock from the scalp. No change in segment length or axial twist.
const down = new V(0, -1, 0),
  gravity = new V(),
  swing = new Q();
function hangingPose(chains, inverse, strength, steps, initial) {
  gravity.copy(down).transformDirection(inverse);
  const tilt = Math.acos(clamp(-gravity.y, -1, 1));
  const amount = clamp(strength, 0, 1.3) * smoothstep(tilt, 0, 0.075);
  swing.setFromUnitVectors(down, gravity);
  for (const { nodes, fan } of chains) {
    if (!fan) continue;
    for (let i = 1; i < nodes.length; i++) {
      const n = nodes[i],
        prev = nodes[i - 1];
      if (!n.weight) continue;
      if (tilt < 1e-5 || !amount) n.goal.copy(n.rest);
      else {
        const release = smoothstep(n.weight, 0, 0.14);
        rotation.slerpQuaternions(identity, swing, Math.min(0.67 / tilt, amount * release));
        n.goal.subVectors(n.rest, prev.rest).applyQuaternion(rotation).add(prev.goal);
      }
      if (initial) n.p.copy(n.anchor.copy(n.goal));
      n.shift.subVectors(n.goal, n.anchor).divideScalar(steps);
    }
  }
  return tilt * amount;
}

function integrate(chain, relative, options, capsules, wind, spin, spread, hang) {
  const { nodes, gain, limit, frequency, length } = chain;
  // Linearized pendulum around the already gravity-shaped rest curve.
  // Allow the loose lengths to trail a turn without throwing the
  // fringe across the eyes. At 100% retain the original response.
  const extra = (clamp(options.hairSwing ?? 1, 0.5, 2.5) - 1) * smoothstep(gain, 0.14, 0.8);
  const travel = limit * (1 + 0.4 * extra);
  const spring = (frequency ** 2 * options.stiffness + 2200 / length) / (1 + 0.32 * extra);
  const damping = Math.exp(-options.drag * Math.sqrt(spring) * dt);
  // A damped radial response to angular speed squared, with a different
  // opening and recovery time for each length and layer.
  const fan = chain.fan;
  let open = 0;
  if (fan) {
    const rate = fan.response;
    const target = smoothstep(spin, 1.8, 24) * spread * fan.freedom;
    if (!spread) fan.speed = fan.amount = 0;
    fan.speed += dt * (rate * rate * (target - fan.amount) - 1.6 * rate * fan.speed);
    fan.amount = clamp(fan.amount + dt * fan.speed, 0, 1.35);
    open = fan.amount;
  }
  for (const n of nodes) {
    if (!n.weight) continue;
    diff.copy(n.p).applyMatrix4(relative).sub(n.p);
    n.anchor.add(n.shift);
    n.p.add(n.shift);
    diff.sub(n.shift);
    n.v.multiplyScalar(damping).addScaledVector(tmp.subVectors(n.anchor, n.p), spring * dt);
    if (open) n.v.addScaledVector(fan.direction, dt * spring * open * travel * n.weight);
    if (extra > 0 && spin) {
      const force = dt * n.weight * gain * extra * spin;
      n.v.x += n.rest.x * force;
      n.v.z += n.rest.z * force;
    }
    if (options.wind) wind.apply(n.v, n.rest, n.weight, dt * 15000 * gain);
    n.p
      .addScaledVector(n.v, dt)
      .addScaledVector(
        diff,
        gain *
          options.inertia *
          n.weight *
          (1 + extra) *
          (1 - 0.5 * open) *
          (fan ? 1 - 0.72 * smoothstep(hang, 0.02, 0.24) : 1)
      );
    n.delta.subVectors(n.p, n.rest);
  }
  // Smooth adjacent displacement, not curvature in the original design.
  for (let i = 1; i < nodes.length - 1; i++) {
    const n = nodes[i];
    if (n.weight)
      n.p.lerp(
        tmp
          .copy(nodes[i - 1].delta)
          .add(nodes[i + 1].delta)
          .multiplyScalar(0.5)
          .add(n.rest),
        0.18
      );
  }
  // Spend extra iterations only where a sharp turn or a contact
  // leaves a long lock visibly stretched after the regular passes.
  for (let pass = 0; pass < 10; pass++) {
    if (pass >= 3) {
      if (!fan || (!spread && !hang)) break;
      let stretched = false;
      for (let i = 1; i < nodes.length; i++) {
        const n = nodes[i];
        if (n.p.distanceToSquared(nodes[i - 1].p) > (1.045 * n.span) ** 2) {
          stretched = true;
          break;
        }
      }
      if (!stretched) break;
    }
    for (let i = 1; i < nodes.length; i++) {
      const n = nodes[i],
        a = nodes[i - 1];
      if (!n.weight) continue;
      dir.subVectors(n.p, a.p);
      const k = (1 - n.span / (dir.length() || 1)) / (n.weight + a.weight);
      a.p.addScaledVector(dir, k * a.weight);
      n.p.addScaledVector(dir, -k * n.weight);
    }
    // Finish the length sweep before projecting contacts. Moving the
    // previous node for the next segment can undo its collision response.
    for (const n of nodes) {
      if (!n.weight) continue;
      // Reserve part of the travel for spreading. Otherwise all locks
      // hit the same lateral stop on the first fast frame of a turn.
      if (open) {
        const reach = travel * n.weight;
        const center = tmp.copy(n.anchor).addScaledVector(fan.direction, reach * open * 0.68);
        n.p
          .sub(center)
          .clampLength(0, reach * (1 - 0.52 * open))
          .add(center);
      }
      if (options.collisions) collide(n, capsules);
      n.p
        .sub(n.anchor)
        .clampLength(0, travel * n.weight)
        .add(n.anchor);
    }
  }
  let energy = 0;
  for (const n of nodes) {
    if (!n.weight) continue;
    // Feed a fraction of constraint impulses back into the local velocity.
    diff.subVectors(n.p, n.rest);
    n.v
      .addScaledVector(tmp.subVectors(diff, n.delta), 0.25 / dt)
      .clampLength(0, travel * frequency * 1.6);
    energy = Math.max(energy, n.p.distanceToSquared(n.anchor), n.v.lengthSq() / spring);
  }
  return energy;
}

export function hairPhysics(root) {
  const chains = [];
  let pivot;
  root.traverseVisible((m) => {
    if (!m.isMesh || !m.userData.section?.startsWith("hair-")) return;
    const chain = bind(m);
    if (chain) {
      chains.push(chain);
      pivot = m.parent;
    }
  });
  if (!chains.length) return;
  const links = bundleLinks(chains);
  const current = new T.Matrix4(),
    previous = new T.Matrix4(),
    relative = new T.Matrix4();
  const wind = windField();
  let lastTime,
    lastGravity,
    quiet = 0,
    active = false;
  function sample(angle) {
    pivot.updateWorldMatrix(true, false);
    // Orbiting the camera is equivalent to counter-rotating the actor.
    current.makeRotationY(-degToRad(angle)).multiply(pivot.matrixWorld);
  }
  function reset(angle) {
    sample(angle);
    previous.copy(current);
    lastTime = lastGravity = undefined;
    quiet = 0;
    if (active)
      for (const { nodes, attrs, fan } of chains) {
        if (fan) fan.speed = fan.amount = 0;
        for (const n of nodes) {
          n.p.copy(n.rest);
          n.anchor.copy(n.rest);
          n.goal.copy(n.rest);
          n.shift.setScalar(0);
          n.v.setScalar(0);
        }
        for (const { attr, base } of attrs) {
          attr.array.set(base);
          attr.needsUpdate = true;
        }
      }
    active = false;
  }
  function advance(now, angle, options, capsules) {
    sample(angle);
    const strength = options.hairGravity ?? 1;
    const still = !options.wind && current.equals(previous) && strength === lastGravity;
    if (still && (!active || quiet >= 180)) return false;
    if (!still) quiet = 0;
    lastGravity = strength;
    if (lastTime != null && now - lastTime > 350) reset(angle);
    const elapsed = lastTime == null ? 1 / 60 : (now - lastTime) / 1000;
    const steps = Math.min(12, Math.floor(elapsed / dt));
    if (steps < 1) return true;
    lastTime = now - 1000 * ((elapsed / dt) % 1) * dt;
    relative.copy(current).invert();
    const hang = hangingPose(chains, relative, strength, steps, !active);
    // A seek samples a static equilibrium. Do not inject velocity from
    // strain or fan settings until the first real motion sample arrives.
    if (!active && !options.wind && current.equals(previous)) {
      if (hang) {
        for (const chain of chains) {
          if (!chain.fan) continue;
          if (options.collisions) for (const n of chain.nodes) if (n.weight) collide(n, capsules);
          deform(chain);
        }
        active = true;
      }
      return false;
    }
    if (options.wind) wind.orient(relative, options);
    relative.multiply(previous);
    previous.copy(current);
    const yaw = Math.atan2(relative.elements[8], relative.elements[10]);
    const spin = Math.min(64, (yaw / elapsed) ** 2) * options.inertia * 0.55;
    const spread = clamp(options.hairSpread ?? 1, 0, 1.5);
    // The shortest rotation is continuous across -180°/+180°. Interpolating
    // matrix entries directly would shrink the sheet during a fast flick.
    tmp.setFromMatrixPosition(relative).divideScalar(steps);
    rotation.setFromRotationMatrix(relative).slerp(identity, 1 - 1 / steps);
    relative.makeRotationFromQuaternion(rotation).setPosition(tmp);
    let energy = 0;
    active = true;
    for (let s = 0; s < steps; s++) {
      energy = 0;
      if (options.wind) wind.sample(now / 1000 - (steps - 1 - s) * dt);
      if (spread) spreadLocks(links, spread);
      for (const chain of chains)
        energy = Math.max(
          energy,
          integrate(chain, relative, options, capsules, wind, spin, spread, hang)
        );
    }
    if (still && hang > 0) quiet += steps;
    if (!options.wind && !hang && energy < 0.01) {
      reset(angle);
      return false;
    }
    for (const chain of chains) deform(chain);
    return true;
  }
  return { advance, reset, count: chains.length };
}
