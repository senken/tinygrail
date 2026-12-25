import * as T from "three";

const V = T.Vector3;
const { clamp } = T.MathUtils;

// The pattern is immutable, even on a seek, reload, or return to a held pose.
// Store the actual edge lengths, including the fine pleats absent in the cage.
export function pattern(mesh, width) {
  const pos = mesh.geometry.attributes.position;
  const rest = pos.array.slice();
  const edges = new Float64Array(pos.count),
    columns = new Float64Array(width);
  const edge = new V(),
    above = new V(),
    next = new V();
  for (let i = width; i < pos.count; i++) {
    edges[i] = edge.fromArray(rest, i * 3).distanceTo(above.fromArray(rest, (i - width) * 3));
    columns[i % width] += edges[i];
  }
  const across = new Float64Array(pos.count);
  for (let i = 1; i < pos.count; i++)
    if (i % width)
      across[i] = edge.fromArray(rest, i * 3).distanceTo(above.fromArray(rest, (i - 1) * 3));
  function narrow() {
    for (let j = width; j < pos.count; j += width) {
      const center = j + Math.floor(width / 2);
      for (const step of [-1, 1]) {
        next.fromBufferAttribute(pos, center);
        for (let i = center + step; i >= j && i < j + width; i += step) {
          edge
            .fromBufferAttribute(pos, i)
            .sub(next)
            .clampLength(0, across[Math.max(i, i - step)] * 1.02);
          next.add(edge);
          pos.setXYZ(i, next.x, next.y, next.z);
        }
      }
    }
  }
  // Walk down the original tangents of the candidate surface, never the
  // corrected previous segment. Adjusting both endpoints drags the hem out.
  function longitudinal() {
    for (let j = 0; j < width; j++) {
      above.fromBufferAttribute(pos, j);
      next.copy(above);
      for (let i = j + width; i < pos.count; i += width) {
        edge.fromBufferAttribute(pos, i).sub(above);
        above.fromBufferAttribute(pos, i);
        const length = edge.length();
        next.addScaledVector(edge, clamp(length, edges[i] * 0.99, edges[i] * 1.01) / (length || 1));
        pos.setXYZ(i, next.x, next.y, next.z);
      }
    }
  }
  // Let each ring slide around the legs. Distribute the available
  // circumference by the original arc lengths, including the pleats.
  const ring = new Float32Array(width * 3);
  const arc = new Float64Array(width),
    target = new Float64Array(width);
  function relaxRings() {
    const end = width - 1;
    for (let j = width; j < pos.count; j += width) {
      ring.set(pos.array.subarray(3 * j, 3 * (j + width)));
      for (let k = 1; k <= end; k++) {
        arc[k] =
          arc[k - 1] + next.fromArray(ring, k * 3).distanceTo(above.fromArray(ring, k * 3 - 3));
        target[k] = target[k - 1] + across[j + k];
      }
      const scale = arc[end] / target[end];
      let shift = 0;
      for (let k = 0; k < end; k++) shift += arc[k] - scale * target[k];
      shift /= end;
      let k = 1;
      for (let i = 0; i < end; i++) {
        let d = target[i] * scale + shift;
        if (d < 0) d += arc[end];
        if (d >= arc[end]) d -= arc[end];
        if (d < arc[k - 1]) k = 1;
        while (k < end && arc[k] < d) k++;
        const t = (d - arc[k - 1]) / (arc[k] - arc[k - 1] || 1);
        next.fromArray(ring, 3 * k - 3).lerp(above.fromArray(ring, 3 * k), t);
        pos.setXYZ(j + i, next.x, next.y, next.z);
      }
      pos.setXYZ(j + end, pos.getX(j), pos.getY(j), pos.getZ(j));
    }
  }
  // In strong gusts the last width pass can pull the pointed apron
  // hem lengthwise. Limit the extra excursion relative to the fitted
  // pose as a whole, keeping neighboring columns and the seam together.
  function limitGust(base) {
    let gain = 1;
    for (let j = 0; j < width; j++) {
      let length = 0,
        posed = 0;
      for (let i = j + width; i < pos.count; i += width) {
        length += next
          .fromBufferAttribute(pos, i)
          .distanceTo(above.fromBufferAttribute(pos, i - width));
        posed += next.fromArray(base, 3 * i).distanceTo(above.fromArray(base, 3 * (i - width)));
      }
      const max = 1.02 * columns[j];
      if (length > max && length > posed)
        gain = Math.min(gain, Math.max(0, (max - posed) / (length - posed)));
    }
    if (gain < 1)
      for (let i = 0; i < base.length; i++)
        pos.array[i] = base[i] + (pos.array[i] - base[i]) * gain;
  }
  // Redistributing width can introduce local strain between two
  // neighbouring rows, especially where a valley ends at the lace.
  // Relax those edges in both directions with a shared seam vertex.
  function easeCreases() {
    function ease(i, k, max, pin) {
      next.fromBufferAttribute(pos, i);
      above.fromBufferAttribute(pos, k);
      edge.subVectors(next, above);
      const d = edge.length();
      // Preserve a minimum edge length, even on the inside of a
      // sharp fold. Otherwise a crest can collapse onto its neighbour.
      const target = clamp(d, 0.85 * max, max);
      if (d === target || d < 1e-9) return;
      edge.multiplyScalar((1 - target / d) * (pin ? 1 : 0.5));
      next.sub(edge);
      pos.setXYZ(i, next.x, next.y, next.z);
      if (!pin) {
        above.add(edge);
        pos.setXYZ(k, above.x, above.y, above.z);
      }
    }
    for (let pass = 0; pass < 5; pass++) {
      for (let j = width; j < pos.count; j += width) {
        for (let i = j; i < j + width - 1; i++) {
          ease(i, i - width, edges[i] * 1.022, j === width);
          ease(
            i,
            i === j ? j + width - 2 : i - 1,
            across[i === j ? j + width - 1 : i] * 1.03,
            false
          );
        }
      }
    }
    for (let j = width; j < pos.count; j += width)
      pos.setXYZ(j + width - 1, pos.getX(j), pos.getY(j), pos.getZ(j));
  }
  function limit(base) {
    longitudinal();
    if (mesh.name === "Skirt") {
      relaxRings();
      longitudinal();
      relaxRings();
      easeCreases();
    }
    if (mesh.name === "Apron") {
      for (let i = 0; i < 3; i++) {
        narrow();
        longitudinal();
      }
      narrow();
    }
    if (base) limitGust(base);
  }
  return { rest, edges, across, columns, width, limit, pos };
}

// Fit a supporting plane to each sector of the skirt, using the full
// skinned leg, not just its joint centre. A lifted leg can already have
// crossed the original skirt: a nearest-point push would then go inward.
export function support(root, cut) {
  const { position, armWeight } = root.getObjectByName("VRoidBody").geometry.attributes;
  const { rest, width } = cut;
  const sectors = 36;
  const stride = (3 * (width - 1)) / sectors;
  const waist = rest[1] * 500;
  const ids = [];
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i) * 500;
    if (y < waist - 95 && y > waist - 420 && armWeight.getX(i) < 0.1) ids.push(i);
  }
  const planes = Array.from({ length: sectors }, (_, i) => {
    const a = (i * 2 * Math.PI) / sectors;
    const x = Math.sin(a),
      z = Math.cos(a);
    const start = i * stride,
      end = 3 * width * 30 + start;
    const slope =
      ((rest[end] - rest[start]) * x + (rest[end + 2] - rest[start + 2]) * z) /
      (rest[1] - rest[end + 1]);
    return { x, z, origin: 500 * (rest[start] * x + rest[start + 2] * z), slope, rotation: 0 };
  });
  const axis = new V();
  let tilt = 0,
    fall = 0;
  function update({ gravity = 1, bend = 1 } = {}) {
    fall = gravity / (0.6 + 0.4 * bend);
    tilt = 0;
    axis.setScalar(0);
    for (const p of planes) {
      let slope = 0;
      for (const i of ids) {
        const h = waist - position.getY(i) * 500;
        if (h < 75) continue;
        const out = 500 * (p.x * position.getX(i) + p.z * position.getZ(i)) - p.origin;
        slope = Math.max(slope, (out + 15) / h);
      }
      // Rotate the cloth around the waist until it is tangent to the leg.
      // Ease out the contact over neighboring panels.
      p.restSlope ??= Math.max(slope, p.slope);
      p.rotation = Math.max(0, Math.atan(slope) - Math.atan(p.restSlope) - 0.005);
      tilt = Math.max(tilt, p.rotation);
      axis.x += p.x * p.rotation;
      axis.z += p.z * p.rotation;
    }
    if (!tilt) return false;
    axis.normalize();
    // Share the swing across the hem, allowing the far side to trail.
    // Moving only the contacted sector stretches the adjoining panels.
    for (const p of planes) {
      const facing = axis.x * p.x + axis.z * p.z;
      p.load = T.MathUtils.smoothstep(tilt, 0, 0.33) * T.MathUtils.smoothstep(facing, -0.2, 0.85);
      p.rotation = tilt * (0.8 + 0.2 * facing);
    }
    return true;
  }
  function place(node, col) {
    const p = planes[col];
    const r = node.rest,
      h = waist - r.y;
    // Keep the trailing hip clear of the standing leg.
    const back = Math.max(0, -axis.x * p.x - axis.z * p.z);
    const a = p.rotation * (1 - 0.5 * back * (1 - T.MathUtils.smoothstep(h, 100, 245)));
    const s = Math.sin(a),
      c = Math.cos(a);
    const radial =
      r.dot(axis) - 500 * (axis.x * rest[col * stride] + axis.z * rest[col * stride + 2]);
    // Folds take up some of the width perpendicular to the swing.
    const tuck = ((r.x * axis.z - r.z * axis.x) * 0.28 * tilt * h) / 300;
    const out = h * s + radial * (c - 1);
    node.p
      .set(r.x - axis.z * tuck, waist - h * c + radial * s, r.z + axis.x * tuck)
      .addScaledVector(axis, out);
  }
  function lift(point, cut) {
    // Use the apron centre as its hinge. Fade in the curvature below
    // the seam so the entire waist stays pinned, including its corners.
    const h = cut.rest[1] * 500 - point.y,
      mid = 3 * Math.floor(cut.width / 2);
    const radial = point.dot(axis) - 500 * (axis.x * cut.rest[mid] + axis.z * cut.rest[mid + 2]);
    const a = tilt * (0.8 + 0.2 * axis.z) * (1 - 0.32 * fall),
      c = Math.cos(a),
      s = Math.sin(a);
    const fade = T.MathUtils.smoothstep(h, 0, 100);
    point.addScaledVector(axis, h * s + radial * (c - 1) * fade);
    point.y += h * (1 - c) + radial * s * fade;
  }
  update();
  return { update, place, lift, axis, load: (col) => planes[col].load };
}

// Project front skirt triangles onto the apron in pattern space. Use a
// single extra hinge angle: pushing individual points through the trim
// would distort the print and create sharp creases.
export function apronClearance(skirt, cut) {
  const { pos, width } = cut;
  const p = skirt.geometry.attributes.position,
    indices = skirt.geometry.index.array;
  const bins = new Map(),
    next = new Int32Array(pos.count);
  const cell = (x) => Math.floor(x * 40);
  const waist = pos.getY(0);
  const a = new V(),
    b = new V(),
    c = new V();
  function separate(clearance) {
    bins.clear();
    for (let i = width; i < pos.count; i++) {
      const key = cell(pos.getY(i)) * 256 + cell(pos.getX(i));
      next[i] = bins.get(key) ?? -1;
      bins.set(key, i);
    }
    let angle = 0;
    for (let i = 0; i < indices.length; i += 3) {
      a.fromBufferAttribute(p, indices[i]);
      b.fromBufferAttribute(p, indices[i + 1]);
      c.fromBufferAttribute(p, indices[i + 2]);
      if (Math.max(a.z, b.z, c.z) < 0) continue;
      const left = cell(Math.min(a.x, b.x, c.x)),
        right = cell(Math.max(a.x, b.x, c.x));
      const bottom = cell(Math.min(a.y, b.y, c.y)),
        top = cell(Math.max(a.y, b.y, c.y));
      b.sub(a);
      c.sub(a);
      const det = b.x * c.y - b.y * c.x;
      if (Math.abs(det) < 1e-10) continue;
      for (let y = bottom; y <= top; y++)
        for (let x = left; x <= right; x++) {
          for (let j = bins.get(y * 256 + x); j >= 0; j = next[j]) {
            const dx = pos.getX(j) - a.x,
              dy = pos.getY(j) - a.y;
            const u = (dx * c.y - dy * c.x) / det,
              v = (dy * b.x - dx * b.y) / det;
            if (u < 0 || v < 0 || u + v > 1) continue;
            const gap = pos.getZ(j) - (a.z + u * b.z + v * c.z);
            const h = waist - pos.getY(j);
            if (h > 0) angle = Math.max(angle, (clearance - gap) / Math.max(0.08, h));
          }
        }
    }
    if (angle < 1e-4) return false;
    const sin = Math.sin(angle),
      cos = Math.cos(angle);
    for (let i = width; i < pos.count; i++) {
      const h = waist - pos.getY(i),
        z =
          pos.getZ(i) -
          T.MathUtils.lerp(
            pos.getZ(i % width),
            pos.getZ(Math.floor(width / 2)),
            T.MathUtils.smoothstep(h, 0, 0.14)
          );
      pos.setXYZ(i, pos.getX(i), waist - h * cos + z * sin, pos.getZ(i) + h * sin + z * (cos - 1));
    }
    return true;
  }
  // A lifted edge can meet a different pleat. Check once more in its
  // new position instead of assuming a flat supporting surface.
  return (clearance = 0.007) => {
    if (separate(clearance)) separate(clearance);
  };
}
