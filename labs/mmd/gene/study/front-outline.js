// Rasterize just the outside of the full-resolution triangle mesh in
// reference coordinates. This inspection is independent of the 192 px
// search mask, the turntable camera and the editor's visibility toggles.
export function traceFront(canvas, image, model, showArcs) {
  const g = canvas.getContext("2d");
  g.setTransform(canvas.width / 512, 0, 0, canvas.height / 512, 0, 0);
  g.drawImage(image, 0, 0, 512, 512, 0, 0, 512, 512);
  const left = new Float32Array(486).fill(Infinity);
  const right = new Float32Array(486).fill(-Infinity);
  function scan({ mesh }, arc) {
    const { scale, position } = mesh.parent;
    const p = mesh.geometry.attributes.position;
    const x = (i) => 277 + (p.getX(i) * scale.x) / 1.35;
    const y = (i) => 388 - (170 + position.y + p.getY(i) * scale.y) / 1.35;
    const edges = mesh.geometry.index.array;
    for (let k = 0; k < edges.length; k++) {
      const a = edges[k],
        b = edges[k % 3 === 2 ? k - 2 : k + 1];
      const ya = y(a),
        yb = y(b);
      const lo = Math.max(96, Math.ceil(Math.min(ya, yb) - 0.5)),
        hi = Math.min(486, Math.ceil(Math.max(ya, yb) - 0.5));
      if (lo >= hi) continue;
      const xa = x(a),
        slope = (x(b) - xa) / (yb - ya);
      for (let h = lo; h < hi; h++) {
        const u = xa + slope * (h + 0.5 - ya);
        left[h] = Math.min(left[h], u);
        right[h] = Math.max(right[h], u);
      }
    }
    const colour = { ear: "#00c5d5", shoulder: "#cc33be", outer: "#1fbd6f" }[arc];
    if (showArcs && colour) {
      g.beginPath();
      for (let i = 6; i < p.count; i += 13) g.lineTo(x(i), y(i));
      g.lineWidth = 2.4;
      g.strokeStyle = colour;
      g.stroke();
    }
  }
  for (const part of model.fixed) if (part.label) scan(part);
  model.locks.forEach((part, i) => scan(part, model.rigs?.[i].arc));
  // Check the native cell as well. Raster quantization in the search
  // mask can make shifts below 2.67 reference pixels invisible.
  const reference = document.createElement("canvas");
  reference.width = reference.height = 512;
  const ctx = reference.getContext("2d");
  ctx.drawImage(image, 0, 0, 512, 512, 0, 0, 512, 512);
  const pixels = ctx.getImageData(0, 0, 512, 512).data;
  let total = 0,
    count = 0;
  for (let h = 96; h < left.length; h++) {
    if (!Number.isFinite(left[h])) continue;
    let lo = 512,
      hi = 0;
    for (let x = 0; x < 512; x++) {
      const k = 4 * (512 * h + x),
        r = pixels[k],
        g = pixels[k + 1],
        b = pixels[k + 2];
      if (b > r + 23 && b > g + 15 && r < 181 && b > 62) {
        lo = Math.min(x, lo);
        hi = x + 1;
      }
    }
    if (lo >= hi) continue;
    total += Math.abs(left[h] - lo) + Math.abs(right[h] - hi);
    count += 2;
  }
  for (const edge of [left, right]) {
    g.beginPath();
    for (let h = 96; h < edge.length; h++) if (Number.isFinite(edge[h])) g.lineTo(edge[h], h + 0.5);
    g.strokeStyle = "#ff692b";
    g.lineWidth = 1.75;
    g.stroke();
  }
  return { count, mae: count ? total / count : NaN };
}
