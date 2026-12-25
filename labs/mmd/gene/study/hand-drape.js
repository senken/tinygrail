import { Vector3 as V, MathUtils } from "three";
import { lineHem } from "./cloth-mask.js";

const { smoothstep, clamp } = MathUtils;
// Pattern-space contact layer. Keep the free (wind + XPBD) solution and
// material displacement separate: a stationary hand must not dig in on
// each repaint. Both layers sample the same 3D pressure field.
export function handDrape(root, cuts, legs) {
  const panels = Array.from(cuts, ([mesh, cut]) => ({
    mesh,
    cut,
    color: mesh.geometry.attributes.color?.array.slice(),
    free: cut.pos.array.slice(),
    displacement: new Float32Array(cut.pos.array.length),
  }));
  const waist = panels[0].cut.pos.getY(0) * 500;
  let previous = [],
    lastTime,
    dirty = false,
    relaxing = false;
  const v = new V(),
    offset = new V(),
    delta = new V(),
    slip = new V(),
    normal = new V();
  function refresh(mesh) {
    const g = mesh.geometry;
    g.attributes.position.needsUpdate = true;
    g.computeVertexNormals();
    g.computeBoundingSphere();
  }
  function restore() {
    if (!dirty) return;
    for (const { mesh, cut, free, color } of panels) {
      cut.pos.array.set(free);
      if (color) {
        mesh.geometry.attributes.color.array.set(color);
        mesh.geometry.attributes.color.needsUpdate = true;
      }
      refresh(mesh);
    }
    lineHem(root);
    dirty = false;
  }
  function reset() {
    previous = [];
    lastTime = undefined;
    relaxing = false;
    for (const p of panels) p.displacement.fill(0);
  }
  // Trace moving fingertip, palm and cuff volumes. Intermediate contacts
  // transfer pressure even when a fast pass ends on the other side.
  function trace(probes, push, dt, stiffness) {
    const loads = [];
    for (const [i, probe] of probes.entries()) {
      const { center, radius } = probe;
      const old = previous[i];
      const distance = old ? old.center.distanceTo(center) : 0;
      const count = clamp(Math.ceil(distance / 10), 1, 16);
      probe.drag = new V();
      if (Math.min(center.y, old?.center.y ?? Infinity) > waist + 4) continue;
      for (let j = 1; j <= count; j++) {
        const t = j / count;
        const p = old ? old.center.clone().lerp(center, t) : center.clone();
        if (p.y > waist) continue;
        const depth = push(p, radius, normal);
        if (!depth) continue;
        const n = normal.clone().normalize();
        const anchor = p.addScaledVector(n, depth - radius);
        // The cloth takes the compliant part of overlap. At the belt
        // and over the thigh the arm takes progressively more of it.
        const amount =
          Math.min(18, (depth * 0.92) / stiffness) * smoothstep(waist - anchor.y, 0, 48);
        if (amount < 0.1) continue;
        const drag = new V();
        if (old) {
          // Dry friction: stick to a material point up to the Coulomb
          // limit, then slide. Remove the free motion of that point.
          slip.subVectors(center, old.center);
          if (old.material) {
            const { panel, index, at } = old.material;
            slip.sub(v.fromBufferAttribute(panel.cut.pos, index).multiplyScalar(500).sub(at));
          }
          drag
            .copy(old.drag)
            .multiplyScalar(Math.exp(-dt * 8))
            .addScaledVector(slip, 0.36 * t);
          drag.addScaledVector(n, -drag.dot(n)).clampLength(0, 0.38 * amount);
          if (j === count) probe.drag.copy(drag);
        }
        loads.push({
          anchor,
          n,
          drag,
          amount: amount * (0.25 + 0.75 * t),
          probe: j === count ? probe : null,
          nearest: Infinity,
        });
      }
    }
    previous = probes;
    return loads;
  }
  function deform(panel, loads, dt) {
    const { cut, free, displacement } = panel;
    const { pos, width } = cut;
    free.set(pos.array);
    const release = Math.exp(-dt * 18);
    let changed = false;
    for (let i = width; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).multiplyScalar(500);
      const h = waist - v.y;
      let weight = 0;
      offset.setScalar(0);
      for (const load of loads) {
        const { anchor, n, amount, drag, probe } = load;
        delta.subVectors(v, anchor);
        const d2 = delta.lengthSq();
        if (d2 > 105 * 105) continue;
        if (probe && d2 < load.nearest) {
          load.nearest = d2;
          probe.material = { panel, index: i, at: v.clone() };
        }
        const across = delta.x * n.z - delta.z * n.x;
        const y = delta.y;
        const behind = delta.dot(n);
        const support = 1 - smoothstep(Math.abs(behind), 22, 62);
        if (!support) continue;
        const footprint = Math.exp((-across * across) / 2400 - (y * y) / 3200);
        // Excess width buckles into two outward ridges along the edge
        // of the compressed area. Widen them toward the free hem.
        const ridge = Math.abs(across) - 52 + clamp(y * 0.22, -16, 12);
        const wrinkle = 0.46 * Math.exp((-ridge * ridge) / 200 - (y * y) / 2600);
        const influence = support * (1 - smoothstep(d2, 72 ** 2, 105 ** 2));
        const strength = influence * amount * (footprint + wrinkle);
        if (strength < 0.025) continue;
        const pressure = amount * influence * (wrinkle - footprint);
        offset.addScaledVector(n, pressure * strength);
        offset.y += 0.32 * pressure * strength;
        offset.addScaledVector(drag, influence * footprint * strength);
        weight += strength;
      }
      if (weight) offset.multiplyScalar(1 / weight);
      delta.fromArray(displacement, 3 * i);
      // A hard switch between loading and unloading can split adjacent
      // vertices on a rapid change of sliding direction.
      const mix = 1 - release * (1 - smoothstep(offset.length() - delta.length(), -2, 2));
      delta.lerp(offset, mix);
      if (delta.lengthSq() < 0.0025) {
        delta.setScalar(0).toArray(displacement, 3 * i);
        continue;
      }
      const room = legs.space(v);
      delta.clampLength(0, Math.min(19 * smoothstep(h, 0, 64), Math.max(0, room - 5)));
      delta.toArray(displacement, 3 * i);
      if (!delta.lengthSq()) continue;
      changed = true;
      v.add(delta).multiplyScalar(0.002);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    return changed;
  }
  // Limit additional warp/weft strain in the contact patch only.
  // A global re-fit here would lift the entire apron for a single finger.
  function relax({ cut, free, displacement, mesh, color }) {
    const { pos, width, edges, across } = cut;
    const xyz = pos.array;
    const closed = mesh.name === "Skirt";
    const last = width - 1;
    function edge(i, j, rest) {
      const a = 3 * i,
        b = 3 * j;
      const x = xyz[a] - xyz[b],
        y = xyz[a + 1] - xyz[b + 1],
        z = xyz[a + 2] - xyz[b + 2];
      const dx = free[a] - free[b],
        dy = free[a + 1] - free[b + 1],
        dz = free[a + 2] - free[b + 2];
      const previous = dx * dx + dy * dy + dz * dz;
      // Preserve the local tangent of the already-draped panel. A
      // distance-only constraint cannot tell when an edge reverses.
      const pin = j < width;
      const ux = x - dx,
        uy = y - dy,
        uz = z - dz;
      const shear = ux * ux + uy * uy + uz * uz;
      if (shear > 0.13 * previous) {
        const s = (1 - Math.sqrt((0.13 * previous) / shear)) * (pin ? 1 : 0.5);
        xyz[a] -= ux * s;
        xyz[a + 1] -= uy * s;
        xyz[a + 2] -= uz * s;
        if (!pin) {
          xyz[b] += ux * s;
          xyz[b + 1] += uy * s;
          xyz[b + 2] += uz * s;
        }
        return;
      }
      const max = Math.max(previous, 1.04 * rest * rest);
      const min = Math.min(previous, 0.78 * rest * rest);
      const d = x * x + y * y + z * z;
      if (!d || (d <= max && d >= min)) return;
      const correction = (1 - Math.sqrt((d > max ? max : min) / d)) * (pin ? 1 : 0.5);
      xyz[a] -= x * correction;
      xyz[a + 1] -= y * correction;
      xyz[a + 2] -= z * correction;
      if (!pin) {
        xyz[b] += x * correction;
        xyz[b + 1] += y * correction;
        xyz[b + 2] += z * correction;
      }
    }
    for (let pass = 0; pass < 5; pass++) {
      for (let i = width; i < pos.count; i++) {
        const col = i % width;
        if (closed && col === last) continue;
        edge(i, i - width, edges[i]);
        if (col) edge(i, i - 1, across[i]);
        else if (closed) edge(i, i + last - 1, across[i + last]);
      }
    }
    const colors = mesh.geometry.attributes.color;
    for (let i = width; i < pos.count; i++) {
      const a = 3 * i;
      if (closed && i % width === last)
        pos.setXYZ(i, pos.getX(i - last), pos.getY(i - last), pos.getZ(i - last));
      delta.fromArray(xyz, a).sub(v.fromArray(free, a)).multiplyScalar(500);
      delta.toArray(displacement, a);
      // Both prints are unlit. Shade the depression from actual signed
      // radial displacement, always relative to the original vertex tint.
      if (color) {
        v.y = 0;
        v.z -= 0.024;
        const amount = delta.dot(v.normalize());
        const light = clamp(1 + amount * 0.025, 0.67, 1.12);
        colors.setXYZ(i, color[a] * light, color[a + 1] * light, color[a + 2] * light);
      }
    }
    if (color) colors.needsUpdate = true;
  }
  function press(probes, push, time, options) {
    let dt = (time - lastTime) / 1000;
    if (!(dt > 0 && dt <= 0.16)) {
      reset();
      dt = 1 / 30;
    }
    lastTime = time;
    const loads = trace(probes, push, dt, clamp(Math.sqrt(options.fabric ?? 1), 0.75, 1.6));
    if (!loads.length && !relaxing) return false;
    relaxing = false;
    for (const panel of panels) if (deform(panel, loads, dt)) relaxing = true;
    if (!relaxing) return false;
    for (const panel of panels) {
      relax(panel);
      // Keep a smaller contact gap under pressure than in free flight.
      panel.cut.clearance?.(0.0045);
      refresh(panel.mesh);
    }
    lineHem(root);
    dirty = true;
    return (p) => {
      let load = 0;
      for (const { anchor, amount } of loads) {
        load = Math.max(
          load,
          amount * (1 - smoothstep(p.distanceToSquared(anchor), 48 ** 2, 105 ** 2))
        );
      }
      return 5 * smoothstep(load, 0, 6) * smoothstep(waist - p.y, 0, 55);
    };
  }
  return { press, restore, reset };
}
