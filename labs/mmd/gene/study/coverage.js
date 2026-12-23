import * as T from "three";
import { garments } from "./cloth-mask.js";

const indices = new WeakMap();
const palette = [0xc9d7e5, ...garments.map((g) => g[3])].map(
  (color) => new T.MeshBasicMaterial({ color, side: T.DoubleSide })
);
function maskedFaces(g, worn) {
  const mask = g.attributes.clothMask ?? g.attributes.coveredBy;
  if (!mask) return;
  let cache = indices.get(g);
  if (!cache || cache.version !== mask.version) {
    cache = { version: mask.version, sets: new Map() };
    indices.set(g, cache);
  }
  if (cache.sets.has(worn)) return cache.sets.get(worn);
  const src = g.index.array,
    zones = mask.array;
  const bins = palette.map(() => []);
  for (let i = 0; i < src.length; i += 3) {
    const a = src[i],
      b = src[i + 1],
      c = src[i + 2];
    const u = zones[a] & worn,
      v = zones[b] & worn,
      w = zones[c] & worn;
    // Only remove fully covered triangles. Permit adjacent pieces to
    // share the waist and shoulder seam, including old stored masks.
    const covered =
      u && v && w && (g.attributes.clothMask || !((zones[a] | zones[b] | zones[c]) & ~worn));
    const part = covered ? 32 - Math.clz32(u & v & w || u & v || u & w || v & w || u) : 0;
    bins[part].push(a, b, c);
  }
  const visible = new T.BufferAttribute(new src.constructor(bins[0]), 1);
  const result = { visible, bins };
  cache.sets.set(worn, result);
  return result;
}

const caps = new WeakMap();
function scalpIndex(g) {
  if (!caps.has(g)) {
    const p = g.attributes.position,
      src = g.index.array,
      selected = [];
    const inside = (i) => p.getY(i) > 68 || (p.getZ(i) < -4 && p.getY(i) > -72);
    for (let i = 0; i < src.length; i += 3) {
      const a = src[i],
        b = src[i + 1],
        c = src[i + 2];
      if (!inside(a) || !inside(b) || !inside(c)) selected.push(a, b, c);
    }
    caps.set(g, new T.BufferAttribute(new src.constructor(selected), 1));
  }
  return caps.get(g);
}

// Build once per assembly. The hair fitter draws head and hair in separate
// passes, so it passes its actual cap group explicitly after solo filtering.
export function coverage(root, cap) {
  const skin = root.getObjectByName("VRoidBody");
  const feet = root.getObjectByName("VRoidFeet");
  const hands = root.getObjectByName("VRoidHands");
  const scalp = root.getObjectByName("Scalp");
  const parts = garments.map(([name, , flag]) => [root.getObjectByName(name), flag]);
  let crown = cap;
  const accessories = [];
  root.traverse((m) => {
    if (!cap && m.userData.section === "hair-crown") crown = m;
    if (m.userData.section === "outfit" || m.userData.section?.startsWith("hair-"))
      accessories.push(m);
  });
  const shown = (m) => m?.visible && (m.layers.isEnabled(0) || m.layers.isEnabled(1));
  return (inspect = false) => {
    let worn = 0;
    for (const [mesh, flag] of parts) if (shown(mesh)) worn |= flag;
    const restore = [];
    const set = (obj, key, value) => {
      const old = obj[key];
      obj[key] = value;
      restore.push(() => (obj[key] = old));
    };
    const counts = garments.map(() => 0);
    if (inspect) {
      for (const m of accessories) set(m, "visible", false);
      if (hands) set(hands, "material", palette[0]);
    }
    for (const m of [skin, feet]) {
      if (!m || (!worn && !inspect)) continue;
      const g = m.geometry;
      const masks = maskedFaces(g, worn);
      if (!masks) {
        if (m === feet && worn & 8) set(m, "visible", false);
        continue;
      }
      const { visible, bins } = masks;
      for (let j = 0; j < counts.length; j++) counts[j] += bins[j + 1].length / 3;
      if (inspect) {
        // Use the very same triangle sets as the real preview and GLB.
        if (!masks.debug) {
          const groups = [];
          let start = 0;
          bins.forEach((ids, materialIndex) => {
            if (ids.length) groups.push({ start, count: ids.length, materialIndex });
            start += ids.length;
          });
          masks.debug = {
            groups,
            index: new T.BufferAttribute(new g.index.array.constructor(bins.flat()), 1),
          };
        }
        set(m, "material", palette);
        set(g, "groups", masks.debug.groups);
        set(g, "index", masks.debug.index);
      } else if (!visible.count) set(m, "visible", false);
      else set(g, "index", visible);
    }
    if (scalp && shown(crown)) set(scalp.geometry, "index", scalpIndex(scalp.geometry));
    const reset = () => {
      for (const undo of restore) undo();
    };
    reset.counts = counts;
    return reset;
  };
}
