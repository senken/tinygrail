import * as T from "three";

// XPBD multipliers live for one fixed substep. The fitted pose may
// already carry tension against the thigh. Only constrain extra strain.
export function fabricConstraints(links, dt) {
  const delta = new T.Vector3();
  function begin(options) {
    const fabric = options.fabric ?? 1,
      bend = options.bend ?? 1;
    for (const l of links) {
      l.lambda = 0;
      const compliance =
        l.kind === "warp"
          ? 2e-6 / fabric
          : l.kind === "weft"
            ? 1.8e-5 / fabric
            : l.kind === "shear"
              ? 1.2e-4 / fabric
              : 5e-4 / bend;
      l.alpha = compliance / (dt * dt);
    }
  }
  function project(reverse) {
    for (let i = 0; i < links.length; i++) {
      const l = links[reverse ? links.length - 1 - i : i];
      const { a, b, length, bias, alpha } = l;
      delta.subVectors(b.p, a.p);
      const d = delta.length();
      if (d < 1e-7) continue;
      const strain = d - length;
      // A folded weft can unfold up to its cut length without stretching.
      const c = strain - T.MathUtils.clamp(strain, Math.min(0, bias), Math.max(l.ease, bias));
      const dl = (-c - alpha * l.lambda) / (a.weight + b.weight + alpha);
      l.lambda += dl;
      a.p.addScaledVector(delta, (-a.weight * dl) / d);
      b.p.addScaledVector(delta, (b.weight * dl) / d);
    }
  }
  return { begin, project };
}

// Cloth particles on the render grid. Exclude material neighbours in
// pattern space, including the duplicate vertex on the closing seam.
// The cell size is the contact diameter. Visit each pair only once.
export function selfContact(cut) {
  const { width, pos, rest } = cut;
  const stride = width - 1;
  const cells = new Int32Array(65536),
    next = new Int32Array(pos.count);
  const points = pos.array;
  const gap = 0.014;
  const inv = 1 / gap;
  const offsets = [];
  for (let x = -1; x <= 1; x++)
    for (let y = -1; y <= 1; y++)
      for (let z = -1; z <= 1; z++) offsets.push(x * 7919 + y * 101 + z);
  // Limit reversal of nearby tangents before relaxing the cut. Resolving
  // distance alone can push a vertex already across a fold farther through.
  function untangle(base) {
    function edge(a, b) {
      const x = base[a] - base[b],
        y = base[a + 1] - base[b + 1],
        z = base[a + 2] - base[b + 2];
      const len = x * x + y * y + z * z;
      const dx = points[a] - points[b],
        dy = points[a + 1] - points[b + 1],
        dz = points[a + 2] - points[b + 2];
      // Keep just over half of the original tangent before the final
      // length pass, particularly at the edge of a palm-pinned fold.
      const error = 0.52 * len - (x * dx + y * dy + z * dz);
      if (error <= 0 || len < 1e-12) return;
      const fixed = b < width * 3;
      const r = (error / len) * (fixed ? 1 : 0.5);
      points[a] += x * r;
      points[a + 1] += y * r;
      points[a + 2] += z * r;
      if (!fixed) {
        points[b] -= x * r;
        points[b + 1] -= y * r;
        points[b + 2] -= z * r;
      }
    }
    for (let pass = 0; pass < 2; pass++)
      for (let i = width; i < pos.count; i++) {
        const j = i % width;
        if (j === stride) continue;
        const l = j === 0 ? i + stride - 1 : i - 1;
        const r = j === stride - 1 ? i - stride + 1 : i + 1;
        edge(i * 3, l * 3);
        edge(i * 3, (i - width) * 3);
        edge(i * 3, (l - width) * 3);
        edge(i * 3, (r - width) * 3);
      }
  }
  function project(base) {
    cells.fill(-1);
    let hits = 0;
    for (let i = 0; i < pos.count; i++) {
      if (i % width === stride) continue;
      const a = 3 * i,
        x = points[a],
        y = points[a + 1],
        z = points[a + 2];
      const cell = Math.floor(x * inv) * 7919 + Math.floor(y * inv) * 101 + Math.floor(z * inv);
      for (const offset of offsets) {
        for (let j = cells[(cell + offset) & 65535]; j >= 0; j = next[j]) {
          const b = 3 * j;
          const dx = points[a] - points[b],
            dy = points[a + 1] - points[b + 1],
            dz = points[a + 2] - points[b + 2];
          const dist2 = dx * dx + dy * dy + dz * dz;
          if (dist2 >= gap * gap) continue;
          const rx = rest[a] - rest[b],
            ry = rest[a + 1] - rest[b + 1],
            rz = rest[a + 2] - rest[b + 2];
          const base2 = rx * rx + ry * ry + rz * rz;
          if (base2 < gap * gap * 2.25 || i < width) continue;
          const d = Math.sqrt(base2);
          const distance = (dx * rx + dy * ry + dz * rz) / d;
          const push = (Math.min(gap, gap - distance) / d) * (j < width ? 1 : 0.5);
          points[a] += rx * push;
          points[a + 1] += ry * push;
          points[a + 2] += rz * push;
          if (j >= width) {
            points[b] -= rx * push;
            points[b + 1] -= ry * push;
            points[b + 2] -= rz * push;
          }
          hits++;
        }
      }
      next[i] = cells[cell & 65535];
      cells[cell & 65535] = i;
    }
    untangle(base);
    for (let i = 0; i < pos.count; i += width)
      pos.setXYZ(i + stride, pos.getX(i), pos.getY(i), pos.getZ(i));
    return hits;
  }
  return project;
}
