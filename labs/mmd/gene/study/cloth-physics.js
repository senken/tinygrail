import * as T from "three";
import { scale } from "./neck.js";
import { lineHem } from "./cloth-mask.js";
import { handDrape } from "./hand-drape.js";
import { windField } from "./wind.js";
import { pattern, support, apronClearance } from "./drape.js";
import { strainView } from "./cloth-strain.js";
import { fabricConstraints, selfContact } from "./xpbd.js";

const V = T.Vector3;
const { clamp, smoothstep, degToRad } = T.MathUtils;
const dt = 1 / 120;
// Leave room for the inner lace and the last redistribution of width
// after wind displaces the skirt. Static support uses the actual leg.
const windClearance = 12;
const tmp = new V(),
  delta = new V(),
  other = new V();

// Sample the actual skinned legs in short sections. Membership follows
// the rest pattern, so a raised knee doesn't get mixed with the other leg.
function obstacles(root) {
  const skin = root.getObjectByName("VRoidBody").geometry.attributes;
  const hands = root.getObjectByName("VRoidHands").geometry.attributes.position;
  const sections = new Map();
  for (let i = 0; i < skin.position.count; i++) {
    const y = skin.position.getY(i) * 500;
    if (y < 130 || y > 555 || skin.armWeight.getX(i) > 0.1) continue;
    const key = Math.sign(skin.position.getX(i)) * Math.floor(y / 24);
    if (!sections.has(key)) sections.set(key, { ids: [], center: new V() });
    sections.get(key).ids.push(i);
  }
  const legs = [...sections.values()];
  const palms = [new T.Box3(), new T.Box3()];
  // The imported hand vertices alternate sides in several batches.
  const side = Uint8Array.from({ length: hands.count }, (_, i) => +(hands.getX(i) > 0));
  const box = new T.Box3();
  function update() {
    for (const group of legs) {
      box.makeEmpty();
      for (const i of group.ids) box.expandByPoint(tmp.fromBufferAttribute(skin.position, i));
      box.getCenter(group.center).multiplyScalar(500);
      let r = 0;
      for (const i of group.ids)
        r = Math.max(
          r,
          tmp
            .fromBufferAttribute(skin.position, i)
            .multiplyScalar(500)
            .distanceToSquared(group.center)
        );
      group.radius = Math.sqrt(r) + 6;
    }
    for (const palm of palms) palm.makeEmpty();
    for (let i = 0; i < hands.count; i++)
      palms[side[i]].expandByPoint(tmp.fromBufferAttribute(hands, i).multiplyScalar(500));
  }
  function restrict(base, point, padding = 0) {
    // Preserve the tailored clearance around fingers near the side seams.
    const space = Math.min(palms[0].distanceToPoint(base), palms[1].distanceToPoint(base));
    if (space < 55) point.lerp(base, 1 - smoothstep(space, 4, 55));
    for (const leg of legs) {
      const { center } = leg;
      const radius = leg.radius + padding;
      if (center.distanceToSquared(point) >= radius * radius) continue;
      // Project onto the outward side of the leg. Do not expand cloth
      // already fitted against a masked part of the thigh.
      const d = delta.subVectors(base, center).length();
      if (d < 1e-6) continue;
      const push = Math.min(d, radius) - other.subVectors(point, center).dot(delta) / d;
      if (push > 0) point.addScaledVector(delta, push / d);
    }
  }
  function space(point) {
    let gap = Infinity;
    for (const { center, radius } of legs) gap = Math.min(gap, point.distanceTo(center) - radius);
    return gap;
  }
  return { update, restrict, space };
}

// Extra bending mode of the free edge. Inertia excites the ring at
// the actual panel normals; a tension wave and rotational lag carry
// the disturbance around the hem after the waist has stopped turning.
function hemWaves(nodes, width, apron) {
  const rim = nodes.slice(-width);
  const panels = rim.map((n, i) => {
    const angle = (i * 2 * Math.PI) / width,
      x = Math.sin(angle),
      z = Math.cos(angle);
    const span = nodes[i].rest.y - n.rest.y;
    const ease = clamp((span - 245) / 75, 0, 1);
    // Short panels recover sooner. The front carries an additional layer.
    const mass = (0.78 + 0.44 * ease) * (apron ? 1 + 0.25 * Math.max(0, z) ** 4 : 1);
    // Broad folds in the cut catch more air on the exposed side.
    const radius = (k) => {
      const v = rim[(i + k + width) % width].rest;
      return Math.hypot(v.x, v.z - 12);
    };
    const ridge = clamp((radius(0) - 0.5 * (radius(-3) + radius(3))) / 15, -1, 1);
    return { x, z, mass, ridge, height: 0, v: 0, next: 0, velocity: 0, target: 0 };
  });
  function reset() {
    for (const p of panels) p.height = p.v = 0;
  }
  let flow = 0,
    damping = 0,
    restoring = 0;
  function prepare(rate, options, contacts) {
    const strength = clamp(options.hemWave ?? 1, 0, 1.5);
    if (!strength) {
      reset();
      return false;
    }
    restoring = 0.75 + 0.44 * (options.bend ?? 1);
    damping = Math.exp(-dt * 7 * options.fabricDrag);
    flow = clamp(((rate * dt * width) / (2 * Math.PI)) * 0.38, -0.45, 0.45);
    const turn = Math.min(1, (rate * rate) / 42);
    for (let i = 0; i < width; i++) {
      const p = panels[i];
      const tangent = tmp
        .subVectors(rim[(i + 1) % width].base, rim[(i + width - 1) % width].base)
        .normalize();
      const lag = rim[i].lag;
      const normalSpeed = clamp((tangent.x * lag.z - tangent.z * lag.x) / dt, -1200, 1200);
      const clearance = smoothstep(contacts.space(rim[i].base), 0, 48);
      p.target =
        (turn * (10 + 32 * p.x * p.x + 28 * p.ridge) + 0.044 * normalSpeed) * strength * clearance;
    }
    return true;
  }
  function advance() {
    for (let i = 0; i < width; i++) {
      const l = (i + width - 1) % width,
        r = (i + 1) % width;
      const p = panels[i],
        a = panels[l],
        b = panels[r];
      const upstream = flow > 0 ? a : b;
      const h = T.MathUtils.lerp(p.height, upstream.height, Math.abs(flow));
      const v = T.MathUtils.lerp(p.v, upstream.v, Math.abs(flow));
      const laplace = a.height + b.height - 2 * p.height;
      const force = 165 * (p.target - restoring * h) + 300 * laplace;
      p.velocity = (v + (dt * force) / p.mass) * damping;
      p.next = clamp(h + p.velocity * dt, -22, 54);
    }
    let energy = 0;
    for (const p of panels) {
      p.v = p.velocity;
      p.height = p.next;
      energy = Math.max(energy, (p.v * p.v) / 165, p.height * p.height);
    }
    return energy;
  }
  function apply(drive = false) {
    for (let i = width; i < nodes.length; i++) {
      const n = nodes[i],
        p = panels[i % width];
      const amount = p.height * n.weight * (0.45 + 0.55 * n.weight);
      // Tilt about the waist rather than stretching the column. The
      // ordinary surface pass still enforces contact and arc lengths.
      const waist = nodes[i % width].base;
      const radius = (n.base.x - waist.x) * p.x + (n.base.z - waist.z) * p.z;
      const slope = (radius + amount * 0.5) / Math.max(1, waist.y - n.base.y);
      if (drive) {
        n.impulse.copy(n.pressure).negate();
        n.pressure.set(p.x * amount, slope * amount, p.z * amount);
        n.impulse.add(n.pressure);
      } else {
        n.smooth.x += p.x * amount;
        n.smooth.z += p.z * amount;
        n.smooth.y += slope * amount;
      }
    }
  }
  return { prepare, advance, apply, reset };
}

// One periodic grid for the skirt and an open grid for the apron. The first
// row is fixed. Only the pose target changes during animation.
function sheet(mesh, closed) {
  const width = closed ? 36 : 15,
    height = closed ? 9 : 8;
  const index = (x, y) => y * width + ((x + width) % width);
  const nodes = [],
    links = [];
  const link = (a, b, k, kind = "bend") => links.push({ a: nodes[a], b: nodes[b], k, kind });
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const t = j / (height - 1);
      nodes.push({
        id: closed ? j * 5 * 181 + i * 5 : j * 6 * 43 + i * 3,
        weight: t * t,
        base: new V(),
        previous: new V(),
        offset: new V(),
        smooth: new V(),
        v: new V(),
        p: new V(),
        predicted: new V(),
        lag: new V(),
        pressure: new V(),
        impulse: new V(),
        fold: 0,
      });
    }
  for (let j = 1; j < height; j++)
    for (let i = 0; i < width; i++) {
      const a = index(i, j);
      link(a, index(i, j - 1), 0.76, "warp");
      if (closed || i > 0) link(a, index(i - 1, j), 0.56, "weft");
      if (closed || i > 0) link(a, index(i - 1, j - 1), 0.21, "shear");
      if (closed || i < width - 1) link(a, index(i + 1, j - 1), 0.21, "shear");
      if (j > 1) link(a, index(i, j - 2), 0.12);
      if (closed || i > 1) link(a, index(i - 2, j), 0.08);
    }
  for (const n of nodes)
    n.rest = new V()
      .fromBufferAttribute(mesh.geometry.attributes.position, n.id)
      .multiplyScalar(500);
  for (const l of links) {
    l.length = l.a.rest.distanceTo(l.b.rest);
    l.ease = 0;
    if (closed && l.kind === "weft") {
      const pos = mesh.geometry.attributes.position;
      let arc = 0;
      for (let i = l.b.id; i < l.b.id + 5; i++)
        arc +=
          tmp.fromBufferAttribute(pos, i).distanceTo(delta.fromBufferAttribute(pos, i + 1)) * 500;
      l.ease = Math.max(0, arc - l.length);
    }
  }
  function tension() {
    for (const { a, b, k, length } of links) {
      delta.subVectors(b.p, a.p);
      const d = delta.length();
      if (d <= length) continue;
      const correction = (k * (1 - length / d)) / (a.weight + b.weight);
      a.p.addScaledVector(delta, correction * a.weight);
      b.p.addScaledVector(delta, -correction * b.weight);
    }
  }
  // Second differences of displacement relative to the supporting
  // surface. Periodic around the skirt, free at the bottom edge.
  function bendGrid(input, output, gain) {
    for (let j = 1; j < height; j++)
      for (let i = 0; i < width; i++) {
        const n = nodes[index(i, j)];
        delta
          .copy(nodes[index(i - 1, j)][input])
          .add(nodes[index(i + 1, j)][input])
          .addScaledVector(n[input], -2);
        if (j < height - 1)
          delta
            .add(nodes[index(i, j - 1)][input])
            .add(nodes[index(i, j + 1)][input])
            .addScaledVector(n[input], -2);
        n[output].addScaledVector(delta, gain);
      }
  }
  function fit(contact, contacts, settings) {
    for (const [i, n] of nodes.entries()) {
      contact.place(n, i % width);
      n.predicted.copy(n.p);
    }
    // Let panels slide around the raised thigh. Resolve tension across
    // the gores while keeping the front outside the support envelope.
    for (let pass = 0; pass < 10; pass++) {
      tension();
      for (const n of nodes) {
        const loss = delta.subVectors(n.predicted, n.p).dot(contact.axis);
        if (loss > 0) n.p.addScaledVector(contact.axis, loss);
      }
    }
    settle(contact, contacts, settings);
    for (const n of nodes) n.smooth.subVectors(n.p, n.rest);
  }
  function settle(contact, contacts, { gravity = 1, bend = 1, fold = 1 }) {
    for (const n of nodes) n.gather = 0;
    if (!gravity) return;
    for (const n of nodes) n.predicted.copy(n.p);
    // Project gravity into the tangent space of each inextensible
    // vertical edge. Neighbouring chains share load through bending.
    for (let i = 0; i < width; i++) {
      const load = (contact.load(i) * gravity) / (0.6 + 0.4 * bend);
      for (let j = 1; j < height; j++) {
        const n = nodes[index(i, j)],
          above = nodes[index(i, j - 1)];
        const free = smoothstep(contacts.space(n.predicted), 3, 68);
        const force = load * free * (0.22 + (0.72 * j) / (height - 1));
        delta.subVectors(n.predicted, above.predicted);
        const length = delta.length();
        delta.y -= force * length;
        n.p.copy(above.p).add(delta.setLength(length));
        contacts.restrict(n.predicted, n.p);
      }
    }
    for (let pass = 0; pass < 6; pass++) {
      for (const n of nodes) n.smooth.subVectors(n.p, n.predicted);
      bendGrid("smooth", "p", 0.1 * bend);
      tension();
      for (const n of nodes) if (n.weight) contacts.restrict(n.predicted, n.p);
    }
    // A shortened chord leaves width to fold. Convert that slack to
    // fold depth instead of flattening it into the print.
    for (let j = 1; j < height; j++)
      for (let i = 0; i < width; i++) {
        const n = nodes[index(i, j)],
          l = nodes[index(i - 1, j)],
          r = nodes[index(i + 1, j)];
        const span = l.predicted.distanceTo(r.predicted),
          chord = l.p.distanceTo(r.p);
        const slack = Math.sqrt(Math.max(0, span * span - chord * chord));
        n.gather = fold * Math.min(5, 0.14 * slack) * smoothstep(contacts.space(n.p), 6, 60);
      }
  }
  function capture() {
    for (const n of nodes)
      n.base.fromBufferAttribute(mesh.geometry.attributes.position, n.id).multiplyScalar(500);
    for (const l of links) l.bias = l.a.base.distanceTo(l.b.base) - l.length;
  }
  function bind(u, v) {
    const x = u * (closed ? width : width - 1),
      y = clamp(v, 0, 1) * (height - 1);
    const i = Math.floor(x),
      j = Math.min(height - 2, Math.floor(y));
    const tx = x - i,
      ty = y - j;
    return {
      a: nodes[index(i, j)],
      b: nodes[index(i + 1, j)],
      c: nodes[index(i, j + 1)],
      d: nodes[index(i + 1, j + 1)],
      tx,
      ty,
    };
  }
  const material = fabricConstraints(links, dt);
  function solve(options, wind, contacts, flare) {
    const xpbd = options.xpbd !== false;
    const extra = clamp(options.clothSwing ?? 1, 0.5, 2.5) - 1;
    const spring = ((closed ? 110 : 165) * options.fabric) / (1 + 0.25 * extra);
    const travel = (closed ? 65 : 32) * (1 + 0.35 * extra);
    // Dampen short waves by restoring the curvature of the fitted pose.
    // Read last step's offsets so this stays independent of sweep order.
    if (closed && !xpbd) bendGrid("offset", "v", dt * 180 * (options.bend ?? 1));
    const damping = Math.exp(-dt * Math.sqrt(spring) * options.fabricDrag);
    for (const n of nodes) {
      n.p.copy(n.base);
      if (!n.weight) continue;
      n.v.multiplyScalar(damping).addScaledVector(n.offset, -spring * dt);
      if (closed && flare) {
        const force = dt * n.weight * flare;
        n.v.x += n.base.x * force;
        n.v.z += n.base.z * force;
      }
      if (options.wind) {
        wind.apply(n.v, n.base, n.weight, dt * (closed ? 7100 : 4500), scale);
        // Slipstream lifts the free edge. The fitted bell already includes
        // the static balance between gravity and fabric stiffness.
        n.v.y += dt * n.weight * options.wind * (closed ? 1600 : 850);
      }
      if (closed && xpbd) {
        n.v.addScaledVector(n.pressure, dt * spring * 1.55);
        n.p.add(n.impulse);
      }
      n.p.add(n.offset).addScaledVector(n.v, dt).add(n.lag);
      n.predicted.copy(n.p);
    }
    if (xpbd) material.begin(options);
    for (let pass = 0; pass < (xpbd ? 4 : 3); pass++) {
      if (xpbd) material.project(pass % 2 === 1);
      else
        for (const { a, b, k, length, bias } of links) {
          delta.subVectors(b.p, a.p);
          const distance = delta.length() || 1;
          // Correct additional strain without reapplying contact stress as a force.
          const strain = distance - length;
          const correction =
            (k * (strain - clamp(bias, Math.min(0, strain), Math.max(0, strain)))) /
            (distance * (a.weight + b.weight));
          a.p.addScaledVector(delta, correction * a.weight);
          b.p.addScaledVector(delta, -correction * b.weight);
        }
      for (const n of nodes) {
        if (!n.weight) continue;
        const d = delta.subVectors(n.p, n.base);
        d.clampLength(0, n.weight * travel * (closed && xpbd ? 1.1 : 1));
        if (!closed) {
          d.x = clamp(d.x, -15 * n.weight, 15 * n.weight);
          d.z = Math.max(0, d.z);
        }
        n.p.copy(n.base).add(d);
        if (closed) contacts.restrict(n.base, n.p, windClearance);
      }
    }
    let energy = 0;
    for (const n of nodes) {
      if (!n.weight) continue;
      n.offset.subVectors(n.p, n.base);
      n.v.addScaledVector(delta.subVectors(n.p, n.predicted), 0.24 / dt).clampLength(0, 700);
      energy = Math.max(energy, n.offset.lengthSq(), n.v.lengthSq() / spring);
    }
    return energy;
  }
  // Filter the displacement only, leaving the fine embroidered pleats
  // intact. Wrap across the skirt seam but keep apron edges independent.
  function smooth(options) {
    const blend = options.xpbd === false ? 0.25 : 0.205;
    for (let j = 1; j < height; j++)
      for (let i = 0; i < width; i++) {
        const n = nodes[index(i, j)];
        const left = nodes[index(closed ? i - 1 : Math.max(0, i - 1), j)];
        const right = nodes[index(closed ? i + 1 : Math.min(width - 1, i + 1), j)];
        // Convert local compression to depth along the authored creases.
        // Tension opens them again without changing the embroidered phase.
        if (closed && options.xpbd !== false) {
          const chord = left.base.distanceTo(right.base);
          const compressed = (chord - left.p.distanceTo(right.p)) / Math.max(1, chord);
          n.fold =
            clamp(50 * compressed, -4, 6) *
            Math.min(1.5, 2 * (options.fold ?? 1)) *
            Math.sqrt(n.weight);
        }
        n.smooth
          .copy(n.offset)
          .multiplyScalar(1 - 2 * blend)
          .addScaledVector(left.offset, blend)
          .addScaledVector(right.offset, blend);
        if (j < height - 1)
          n.smooth.lerp(
            tmp
              .copy(nodes[index(i, j - 1)].offset)
              .add(nodes[index(i, j + 1)].offset)
              .multiplyScalar(0.5),
            0.25
          );
      }
  }
  // The proxy nodes can pass on either side of one another under high
  // shear. Bound their relative displacement before interpolation so the
  // fine surface can resolve a fold from the correct side.
  function limitShear(options) {
    const excess = smoothstep(options.clothSwing ?? 1, 1.9, 2.5);
    const maxSlope = 0.46 - 0.16 * excess;
    for (let k = 0; k < 4; k++)
      for (const l of links) {
        if (l.kind === "bend") continue;
        const a = l.a,
          b = l.b;
        const u = delta.subVectors(a.smooth, b.smooth);
        const d = u.length(),
          lim = l.length * maxSlope;
        if (d <= lim) continue;
        const scale = (d - lim) / d / (a.weight + b.weight);
        a.smooth.addScaledVector(u, -scale * a.weight);
        b.smooth.addScaledVector(u, scale * b.weight);
      }
    // Ease the amplified displacement uniformly at extreme settings.
    // Scaling individual tips instead introduces shear at the trim.
    if (excess) for (const n of nodes) n.smooth.multiplyScalar(1 - 0.2 * excess);
  }
  return { nodes, width, bind, capture, solve, smooth, fit, limitShear };
}

function interpolate(out, { a, b, c, d, tx, ty }) {
  return out.copy(a.smooth).lerp(b.smooth, tx).lerp(other.copy(c.smooth).lerp(d.smooth, tx), ty);
}

// Attach the ties to the moving skirt. The apron receives
// the underlying displacement plus its own constrained flutter.
function surface(mesh, skirt, apron, hem, cut) {
  const g = mesh.geometry,
    pos = g.attributes.position;
  const original = cut?.rest ?? pos.array.slice();
  const base = original.slice();
  const main = mesh.name === "Skirt",
    bib = mesh.name === "Apron";
  // The original hem gives the sign of each valley and ridge. Keep
  // that phase up the panel so moving the knee cannot flip a crease.
  const pleats = main
    ? Array.from({ length: 180 }, (_, i) => {
        const radius = (k) => {
          const j = 181 * 40 + ((k + 180) % 180);
          return Math.hypot(pos.getX(j), pos.getZ(j) - 0.024) * 500;
        };
        const depth = radius(i) - 0.5 * (radius(i - 4) + radius(i + 4));
        const angle = (i * Math.PI) / 90;
        return new V(Math.sin(angle), 0, Math.cos(angle)).multiplyScalar(clamp(depth / 10, -1, 1));
      })
    : null;
  const refs = Array.from({ length: pos.count }, (_, i) => {
    const x = pos.getX(i) * 500,
      y = pos.getY(i) * 500,
      z = pos.getZ(i) * 500;
    let u = (i % 181) / 180,
      v = Math.floor(i / 181) / 40;
    if (!main) {
      u = Math.atan2(x, z - 12) / (2 * Math.PI);
      const side = Math.sin(2 * Math.PI * u);
      v = (hem.waist - y) / (hem.front + (hem.side - hem.front) * side * side);
    }
    return {
      ref: skirt.bind(u, v),
      weight: bib && i < 43 ? 0 : 1,
      free: bib ? apron.bind((i % 43) / 42, Math.floor(i / 43) / 42) : null,
    };
  });
  const separate = main ? selfContact(cut) : null;
  function render(contacts, fitting, options) {
    const source = contacts ? base : original;
    for (let i = 0; i < refs.length; i++) {
      const { ref, weight, free } = refs[i];
      const point = interpolate(tmp, ref).multiplyScalar(weight);
      if (main && (fitting || options.xpbd !== false)) {
        const { a, b, c, d, tx, ty } = ref;
        const field = fitting ? "gather" : "fold";
        const depth = T.MathUtils.lerp(
          T.MathUtils.lerp(a[field], b[field], tx),
          T.MathUtils.lerp(c[field], d[field], tx),
          ty
        );
        point.addScaledVector(pleats[i % 180], depth);
      }
      if (free) point.add(interpolate(delta, free));
      const origin = originPoint.fromArray(source, 3 * i).multiplyScalar(500);
      if (fitting && bib) fitting.lift(point.copy(origin), cut);
      else point.add(origin);
      contacts?.restrict(origin, point, main ? windClearance : 0);
      pos.setXYZ(i, point.x * 0.002, point.y * 0.002, point.z * 0.002);
    }
    if (separate && contacts && options.xpbd !== false && options.selfCollision !== false)
      separate(base);
    cut?.limit(contacts ? base : null);
    cut?.clearance?.();
    pos.needsUpdate = true;
    g.computeVertexNormals();
    g.computeBoundingSphere();
  }
  const originPoint = new V();
  return {
    capture(fitting) {
      if (fitting) {
        render(null, fitting);
        base.set(pos.array);
      } else {
        base.set(original);
        this.reset();
      }
    },
    render,
    reset() {
      pos.array.set(base);
      pos.needsUpdate = true;
      g.computeVertexNormals();
      g.computeBoundingSphere();
    },
  };
}

export function clothPhysics(root) {
  const part = (name) => root.getObjectByName(name);
  const skirt = part("Skirt"),
    bib = part("Apron");
  const pos = skirt?.geometry.attributes.position;
  if (!pos || pos.count !== 181 * 41) return;
  const main = sheet(skirt, true);
  const apron =
    bib?.visible && bib.geometry.attributes.position.count === 43 * 43 ? sheet(bib, false) : null;
  const grids = apron ? [main, apron] : [main];
  const waves = hemWaves(main.nodes, main.width, apron);
  const waist = pos.getY(0) * 500;
  const hem = {
    waist,
    front: waist - pos.getY(181 * 40) * 500,
    side: waist - pos.getY(181 * 40 + 45) * 500,
  };
  const cuts = new Map([[skirt, pattern(skirt, 181)]]);
  if (apron) {
    const cut = pattern(bib, 43);
    cut.clearance = apronClearance(skirt, cut);
    cuts.set(bib, cut);
  }
  const contact = support(root, cuts.get(skirt));
  const surfaces = [skirt, part("Sash"), apron && bib]
    .filter((m) => m?.visible)
    .map((m) => surface(m, main, apron, hem, cuts.get(m)));
  const contacts = obstacles(root),
    wind = windField();
  const frame = new T.Matrix4(),
    previous = new T.Matrix4(),
    relative = new T.Matrix4();
  const hands = handDrape(root, cuts, contacts);
  let active = false,
    lastTime;
  const torso = new T.Quaternion(),
    belt = new V(0, waist, 0);
  function capture(chest, reuseDrape = false, settings = {}) {
    hands.restore();
    // Feed a fraction of torso movement into inertia around the belt,
    // even in gestures with stationary feet. Keep the actual belt pinned.
    torso.identity().slerp(chest, 0.34);
    contacts.update();
    // VMD gestures often move only the upper body. Keep updating hand
    // contacts and inertia, but refit the skirt only when the legs move.
    if (reuseDrape) return;
    const fitting = contact.update(settings);
    if (fitting) main.fit(contact, contacts, settings);
    for (const s of surfaces) s.capture(fitting ? contact : null);
    for (const g of grids) g.capture();
    lineHem(root);
  }
  function sample(angle) {
    frame.makeRotationY(-degToRad(angle));
    relative
      .makeRotationFromQuaternion(root.quaternion)
      .setPosition(tmp.copy(root.position).divideScalar(scale));
    frame.multiply(relative);
    relative
      .makeRotationFromQuaternion(torso)
      .setPosition(tmp.copy(belt).applyQuaternion(torso).negate().add(belt));
    frame.multiply(relative);
  }
  function reset(angle, settle = false) {
    hands.restore();
    if (!settle) hands.reset();
    sample(angle);
    previous.copy(frame);
    lastTime = undefined;
    waves.reset();
    for (const g of grids)
      for (const n of g.nodes) {
        n.previous.copy(n.base);
        n.offset.setScalar(0);
        n.pressure.setScalar(0);
        n.impulse.setScalar(0);
        n.v.setScalar(0);
      }
    if (active) {
      for (const s of surfaces) s.reset();
      lineHem(root);
    }
    active = false;
  }
  function advance(now, angle, options) {
    sample(angle);
    if (
      !active &&
      !options.wind &&
      frame.equals(previous) &&
      grids.every((g) => g.nodes.every((n) => n.previous.equals(n.base)))
    )
      return false;
    const elapsed = lastTime == null ? 1 / 60 : (now - lastTime) / 1000;
    if (elapsed > 0.35) {
      reset(angle);
      return Boolean(options.wind);
    }
    const steps = Math.min(12, Math.floor(elapsed / dt));
    if (steps < 1) {
      // Skinning has already refreshed the base arrays for this frame.
      if (active) render(options);
      return true;
    }
    lastTime = now - 1000 * ((elapsed / dt) % 1) * dt;
    relative.copy(frame).invert();
    if (options.wind) wind.orient(relative, options);
    relative.multiply(previous);
    previous.copy(frame);
    // Scale the motion of the belt, not the static fit over the legs.
    // The apron already rides the skirt, so only amplify its flutter a little.
    const swing = clamp(options.clothSwing ?? 1, 0.5, 2.5);
    // The fabric fans out with angular speed squared. Cap the speed
    // so a dropped frame or a bad tracking sample cannot kick the hem.
    const yaw = Math.atan2(relative.elements[8], relative.elements[10]);
    const flare = Math.min(64, (yaw / elapsed) ** 2) * Math.max(0, swing - 1) * 0.7;
    for (const g of grids)
      for (const n of g.nodes) {
        n.lag
          .copy(n.previous)
          .applyMatrix4(relative)
          .sub(n.base)
          .multiplyScalar(
            (n.weight * (g === main ? 0.62 * swing : 0.27 * Math.sqrt(swing))) / steps
          );
        n.previous.copy(n.base);
      }
    const ripple = waves.prepare(yaw / elapsed, options, contacts);
    if (options.xpbd === false) for (const n of main.nodes) n.pressure.setScalar(0);
    active = true;
    let energy = 0;
    for (let step = 0; step < steps; step++) {
      if (options.wind) wind.sample(now / 1000 - (steps - 1 - step) * dt);
      energy = 0;
      if (ripple) energy = Math.max(energy, waves.advance());
      if (options.xpbd !== false) waves.apply(true);
      for (const g of grids) energy = Math.max(energy, g.solve(options, wind, contacts, flare));
    }
    if (!options.wind && energy < 0.003) {
      reset(angle, true);
      return false;
    }
    render(options);
    return true;
  }
  function render(options) {
    for (const g of grids) g.smooth(options);
    if (options.xpbd === false) waves.apply();
    else if (options.selfCollision !== false) main.limitShear(options);
    for (const s of surfaces) s.render(contacts, null, options);
    lineHem(root);
  }
  return { advance, reset, capture, press: hands.press, apron: !!apron, inspect: strainView(cuts) };
}
