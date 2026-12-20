// Visible runs only, in the original six 512 px cells. [y, left, right]
// landmarks identify which ink lines to follow, not the hidden geometry.
// Each tag names one physical leaf, independently of the mesh array order.
const parts = [
  ["face", 1],
  ["face", 3],
  ["face", 4],
  ["face", 5, -1],
  ["face", 5, 1],
  ["face", 6, -1],
  ["face", 6, 1],
  ["waves", 6],
  ["waves", 18],
  ["waves", 7],
  ["waves", 21],
  ["waves", 10],
  ["curl", 7, -1],
  ["curl", 7, 1],
];
export function lockTag(lock, side) {
  return (
    1 +
    parts.findIndex(([kind, id, s]) => kind === lock.kind && id === lock.id && (!s || s === side))
  );
}
// Entries are [view, one-based part tag, sparse guide]. A tag is
// always the same leaf even if it appears in more than one view.
// prettier-ignore
const seeds=[
  // Centre, flanking bangs, temples and hanging curls.
  [0,1,[[135,244,302],[167,232,311],[201,228,315],[232,231,312],[254,238,304],[272,252,293],[284,270,293]]],
  [0,2,[[150,202,236],[183,190,230],[207,184,222],[234,182,209],[260,182,194]]],
  [0,3,[[150,308,347],[182,314,359],[210,322,365],[233,337,369],[258,353,370]]],
  [0,4,[[165,161,197],[210,148,184],[255,145,182],[291,153,186],[315,167,195],[329,190,206]]],
  [0,5,[[165,352,391],[210,365,403],[254,369,406],[289,366,400],[316,354,385],[329,344,363]]],
  [0,13,[[353,164,201],[382,177,212],[411,185,216],[433,173,207],[456,161,185]]],
  [0,14,[[353,349,385],[381,338,372],[409,334,365],[433,343,377],[455,366,392]]],
  // Obliques. Stop at the overlaps instead of mirroring the far side.
  [1,1,[[135,162,208],[171,145,214],[202,141,214],[238,143,208],[268,157,194],[286,173,198]]],
  [1,5,[[139,237,273],[176,252,300],[206,269,313],[237,280,323],[274,282,327],[307,273,310],[329,256,289]]],
  [1,7,[[146,279,315],[184,304,335],[216,316,348],[266,326,355],[301,316,352],[330,295,337],[348,268,312]]],
  [1,11,[[209,345,398],[259,357,418],[306,379,431],[351,406,435],[391,434,460],[425,469,490]]],
  [3,1,[[125,287,332],[165,278,351],[198,278,357],[233,289,354],[263,304,345],[276,319,344]]],
  [3,4,[[132,208,251],[166,194,231],[206,180,223],[242,173,223],[276,175,229],[302,190,238],[319,222,251]]],
  [3,6,[[132,170,209],[174,149,193],[207,134,179],[239,123,172],[280,120,176],[310,143,196],[334,178,225]]],
  [3,12,[[191,97,151],[236,91,135],[276,89,122],[324,85,115],[375,58,96],[421,26,59]]],
  // The side sweep already has its own full profile objective. Add the
  // adjacent temple and the inner hanging curl separately in each view.
  [2,7,[[135,194,255],[175,211,275],[214,220,286],[259,222,296],[297,219,295],[332,217,275],[350,212,246]]],
  [2,14,[[359,231,283],[381,221,274],[406,204,251],[434,196,225],[460,201,220]]],
  [4,6,[[124,258,325],[160,238,310],[200,225,301],[246,219,301],[285,222,306],[317,245,307],[338,281,313]]],
  [4,13,[[349,238,291],[379,248,304],[408,265,319],[435,293,330],[463,303,324]]],
  // Rear V and adjacent curtains. The sketch merges all three at the part.
  [5,8,[[127,208,287],[172,209,290],[222,207,294],[266,208,292],[310,215,284],[357,230,267],[389,241,255]]],
  [5,9,[[157,171,209],[215,152,207],[277,146,210],[327,144,219],[369,141,232],[408,142,248]]],
  [5,10,[[158,290,327],[217,294,334],[279,289,335],[326,279,328],[369,266,319],[407,253,309]]]
];

// Trace an ink valley or a strong step with a smooth path through a
// narrow corridor. Weak, ambiguous shading falls back toward the seed.
function edge(pixels, keys, col) {
  const radius = 8,
    span = 2 * radius + 1,
    first = keys[0][0],
    last = keys.at(-1)[0];
  const path = [],
    parents = [];
  let cost = new Float32Array(span),
    j = 1;
  for (let y = first; y <= last; y++) {
    while (keys[j][0] < y) j++;
    const a = keys[j - 1],
      b = keys[j];
    const x = a[col] + ((b[col] - a[col]) * (y - a[0])) / (b[0] - a[0]);
    const luma = (u) => {
      const k = 4 * (512 * y + u);
      return (pixels[k] + 2 * pixels[k + 1] + pixels[k + 2]) / 4;
    };
    const next = new Float32Array(span),
      prev = new Uint8Array(span);
    for (let i = 0; i < span; i++) {
      let v = Infinity;
      for (let q = Math.max(0, i - 2); q <= Math.min(span - 1, i + 2); q++) {
        const candidate = cost[q] + 2.5 * (q - i) ** 2;
        if (candidate < v) {
          v = candidate;
          prev[i] = q;
        }
      }
      const u = Math.round(x) + i - radius,
        l = luma(u - 3),
        r = luma(u + 3);
      const stroke = Math.max(0, (l + r) / 2 - luma(u));
      const strength = Math.min(35, stroke + 0.32 * Math.abs(l - r));
      next[i] = v + 0.34 * (i - radius) ** 2 - strength;
    }
    path.push(x);
    parents.push(prev);
    cost = next;
  }
  let k = cost.indexOf(Math.min(...cost));
  for (let i = path.length - 1; i >= 0; i--) {
    path[i] += k - radius;
    k = parents[i][k];
  }
  return path.map((x, i) => (2 * x + (path[i - 1] ?? x) + (path[i + 1] ?? x)) / 4);
}
const cache = new WeakMap();
export function visibleLocks(image) {
  if (cache.has(image)) return cache.get(image);
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  const g = c.getContext("2d", { willReadFrequently: true });
  const guides = [];
  for (let view = 0; view < 6; view++) {
    g.drawImage(image, (view % 3) * 512, view >= 3 ? 512 : 0, 512, 512, 0, 0, 512, 512);
    const pixels = g.getImageData(0, 0, 512, 512).data;
    for (const [v, tag, keys] of seeds) {
      if (view !== v) continue;
      const left = edge(pixels, keys, 1),
        right = edge(pixels, keys, 2);
      const rows = left.map((x, i) => [keys[0][0] + i, x, Math.max(x + 1, right[i])]);
      guides.push({ view, tag, rows });
    }
  }
  cache.set(image, guides);
  return guides;
}

// Reserve the high bit of reference alpha for valid samples. Positive
// tags win over the exclusion margin. Outside these spans there is no
// penalty for another card hiding this leaf. All tags fit in six bits.
export function markLocks(ref, guides, W, H, N) {
  for (const { view, tag, rows } of guides) {
    for (let y = 0; y < H; y++) {
      const row = rows[Math.floor(((y + 0.5) * 512) / H) - rows[0][0]];
      if (!row) continue;
      const [, l, r] = row;
      for (let x = 0; x < W; x++) {
        const u = ((x + 0.5) * 512) / W;
        if (u < l - 18 || u > r + 18) continue;
        const k = 4 * ((y * N + view) * W + x);
        if (!ref[k + 3]) continue;
        if (u >= l && u <= r && ref[k]) ref[k + 3] = 128 + tag;
        else if (ref[k + 3] === 255 && (u < l || u > r)) ref[k + 3] = 192 + tag;
      }
    }
  }
}
