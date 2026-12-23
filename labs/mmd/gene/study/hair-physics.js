import * as T from "three";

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
  mesh.geometry.boundingSphere.radius += limit + 60;
  return { nodes, rows, attrs, local, thick, gain, limit, frequency, length };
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

// Advect the gusts across the head and slightly delay their arrival at
// the ends. Nearby sheets share a wave, even when their row counts differ.
function applyWind(n, wind, gain, gust) {
  const phase = wind.time - n.rest.dot(wind.axis) / 1450 - n.weight * 0.16;
  const ripple = Math.sin(6.1 * phase + n.rest.y * 0.003);
  const pressure = 1 + gust * (0.55 * Math.sin(2.6 * phase) + 0.32 * ripple);
  const force = dt * wind.strength * gain * n.weight;
  n.v
    .addScaledVector(wind.axis, force * pressure)
    .addScaledVector(wind.up, force * (0.14 + gust * 0.23 * ripple))
    .addScaledVector(wind.across, force * gust * 0.21 * Math.sin(4.4 * phase));
}

function integrate(chain, relative, options, capsules, wind) {
  const { nodes, gain, limit, frequency, length } = chain;
  // Linearized pendulum around the already gravity-shaped rest curve.
  const spring = frequency ** 2 * options.stiffness + 2200 / length;
  const damping = Math.exp(-options.drag * Math.sqrt(spring) * dt);
  for (const n of nodes) {
    if (!n.weight) continue;
    diff.copy(n.p).applyMatrix4(relative).sub(n.p);
    n.v.multiplyScalar(damping).addScaledVector(tmp.subVectors(n.rest, n.p), spring * dt);
    if (options.wind) applyWind(n, wind, gain, options.gust);
    n.p.addScaledVector(n.v, dt).addScaledVector(diff, gain * options.inertia * n.weight);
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
  for (let pass = 0; pass < 3; pass++) {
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
      if (options.collisions) collide(n, capsules);
      n.p
        .sub(n.rest)
        .clampLength(0, limit * n.weight)
        .add(n.rest);
    }
  }
  let energy = 0;
  for (const n of nodes) {
    if (!n.weight) continue;
    // Feed a fraction of constraint impulses back into the local velocity.
    diff.subVectors(n.p, n.rest);
    n.v
      .addScaledVector(tmp.subVectors(diff, n.delta), 0.25 / dt)
      .clampLength(0, limit * frequency * 1.6);
    energy = Math.max(energy, diff.lengthSq(), n.v.lengthSq() / spring);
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
  const current = new T.Matrix4(),
    previous = new T.Matrix4(),
    relative = new T.Matrix4();
  const wind = { axis: new V(), up: new V(), across: new V(), time: 0, strength: 0 };
  let lastTime,
    active = false;
  function sample(angle) {
    pivot.updateWorldMatrix(true, false);
    // Orbiting the camera is equivalent to counter-rotating the actor.
    current.makeRotationY(-degToRad(angle)).multiply(pivot.matrixWorld);
  }
  function reset(angle) {
    sample(angle);
    previous.copy(current);
    lastTime = undefined;
    if (active)
      for (const { nodes, attrs } of chains) {
        for (const n of nodes) {
          n.p.copy(n.rest);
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
    if (!active && !options.wind && current.equals(previous)) return false;
    const elapsed = lastTime == null ? 1 / 60 : (now - lastTime) / 1000;
    if (elapsed > 0.35) {
      reset(angle);
      return Boolean(options.wind);
    }
    const steps = Math.min(12, Math.floor(elapsed / dt));
    if (steps < 1) return true;
    lastTime = now - 1000 * ((elapsed / dt) % 1) * dt;
    relative.copy(current).invert();
    if (options.wind) {
      // The UI describes screen-space directions. Transform them into
      // pivot space for both camera orbits and animated head rotations.
      const a = degToRad(options.direction);
      wind.axis.set(Math.cos(a), 0, -Math.sin(a)).transformDirection(relative);
      wind.up.set(0, 1, 0).transformDirection(relative);
      wind.across.crossVectors(wind.axis, wind.up);
      wind.strength = options.wind * 15000;
    }
    relative.multiply(previous);
    previous.copy(current);
    // The shortest rotation is continuous across -180°/+180°. Interpolating
    // matrix entries directly would shrink the sheet during a fast flick.
    tmp.setFromMatrixPosition(relative).divideScalar(steps);
    rotation.setFromRotationMatrix(relative).slerp(identity, 1 - 1 / steps);
    relative.makeRotationFromQuaternion(rotation).setPosition(tmp);
    let energy = 0;
    active = true;
    for (let s = 0; s < steps; s++) {
      energy = 0;
      if (options.wind) wind.time += dt;
      for (const chain of chains)
        energy = Math.max(energy, integrate(chain, relative, options, capsules, wind));
    }
    if (!options.wind && energy < 0.01) {
      reset(angle);
      return false;
    }
    for (const chain of chains) deform(chain);
    return true;
  }
  return { advance, reset, count: chains.length };
}
