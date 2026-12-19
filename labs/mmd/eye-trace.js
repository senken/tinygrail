// Trace a compact alpha island around its detected centroid. Sample subpixel
// rays, then fit cubic handles by least squares. Split at the largest residual.
const sub = (a, b) => a.map((x, k) => x - b[k]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const unit = (v) => v.map((x) => x / (Math.hypot(...v) || 1));
const move = (p, d, s) => p.map((x, k) => x + d[k] * s);
const point = (p) => p.map((x) => +x.toFixed(3)).join(" ");
function fit(samples, first, last, tolerance) {
  const a = samples[first],
    b = samples[last],
    n = samples.length - 1;
  const tangent = (i) => unit(sub(samples[(i + 1) % n], samples[(i + n - 1) % n]));
  const u = tangent(first),
    v = tangent(last).map((x) => -x);
  let aa = 0,
    ab = 0,
    bb = 0,
    ar = 0,
    br = 0;
  const basis = [];
  for (let i = first + 1; i < last; i++) {
    const t = (i - first) / (last - first),
      s = 1 - t;
    const left = 3 * s * s * t,
      right = 3 * s * t * t;
    const rhs = samples[i].map(
      (x, k) => x - a[k] * (s * s * s + left) - b[k] * (t * t * t + right)
    );
    aa += left * left;
    ab += left * right * dot(u, v);
    bb += right * right;
    ar += left * dot(rhs, u);
    br += right * dot(rhs, v);
    basis.push({ left, right, rhs, i });
  }
  const det = aa * bb - ab * ab,
    span = Math.hypot(...sub(b, a));
  const limit = (x) => (x > 0 && x < span * 1.4 ? x : span / 3);
  const du = limit((ar * bb - br * ab) / det),
    dv = limit((br * aa - ar * ab) / det);
  let worst = tolerance,
    split;
  for (const { left, right, rhs, i } of basis) {
    const err = Math.hypot(...move(move(rhs, u, -left * du), v, -right * dv));
    if (err > worst) {
      worst = err;
      split = i;
    }
  }
  if (split && last - first > 3)
    return fit(samples, first, split, tolerance) + fit(samples, split, last, tolerance);
  return " C" + point(move(a, u, du)) + " " + point(move(b, v, dv)) + " " + point(b);
}
export function traceSpot(canvas, center, radius) {
  const ctx = canvas.getContext("2d"),
    size = canvas.width,
    ratio = size / 48;
  const d = ctx.getImageData(0, 0, size, size).data;
  const read = (x, y) => d[4 * (y * size + x) + 3] || 0;
  function alpha(dx, dy) {
    const x = (center.x + dx + 24) * ratio - 0.5,
      y = (center.y + dy + 24) * ratio - 0.5,
      i = Math.floor(x),
      j = Math.floor(y);
    return (
      ((1 - x + i) * read(i, j) + (x - i) * read(i + 1, j)) * (1 - y + j) +
      ((1 - x + i) * read(i, j + 1) + (x - i) * read(i + 1, j + 1)) * (y - j)
    );
  }
  const peak = alpha(0, 0);
  const samples = [];
  for (let j = 0; j < 64; j++) {
    const a = (j * Math.PI) / 32,
      c = Math.cos(a),
      s = Math.sin(a);
    let r = 0.1;
    while (r < 4 && alpha(r * c, r * s) > peak * 0.48) r += 0.04;
    if (peak < 12 || r >= 4) r = radius;
    samples.push([r * c, r * s]);
  }
  samples.push(samples[0]);
  let path = "M" + point(samples[0]);
  for (let j = 0; j < 64; j += 16) path += fit(samples, j, j + 16, 0.115);
  return path + " Z";
}
