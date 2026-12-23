import * as T from "three";

// Per-vertex requirements in the neutral pose. A triangle disappears only
// if all its vertices are covered and every required garment is worn.
const SHIRT = 1,
  SLEEVES = 2,
  SKIRT = 4,
  SOCKS = 8;
export function bodyCover(row, x, armWeight) {
  if (row > 948) return SOCKS;
  if (armWeight > 0.5) return row < 532 ? SLEEVES : 0;
  if (row < 282 || row > 604) return 0;
  if (row < 370 && armWeight > 0.28 && Math.abs(x) > 48) return SHIRT | SLEEVES;
  return row < 438 ? SHIRT : SKIRT;
}

const indices = new WeakMap();
function subset(g, key, hidden) {
  let cache = indices.get(g);
  if (!cache) indices.set(g, (cache = new Map()));
  if (!cache.has(key)) {
    const src = g.index.array,
      selected = [];
    for (let i = 0; i < src.length; i += 3) {
      const a = src[i],
        b = src[i + 1],
        c = src[i + 2];
      if (!hidden(a, b, c)) selected.push(a, b, c);
    }
    cache.set(key, new T.BufferAttribute(new src.constructor(selected), 1));
  }
  return cache.get(key);
}

function bodyIndex(g, worn) {
  const zones = g.attributes.coveredBy.array;
  return subset(
    g,
    worn,
    (a, b, c) =>
      zones[a] && zones[b] && zones[c] && ((zones[a] | zones[b] | zones[c]) & ~worn) === 0
  );
}

function scalpIndex(g) {
  const p = g.attributes.position;
  // The fitted cap covers the dome and occiput. Leave the thin strip
  // adjoining the ears, the face and the nape intact.
  const inside = (i) => p.getY(i) > 68 || (p.getZ(i) < -4 && p.getY(i) > -72);
  return subset(g, "cap", (a, b, c) => inside(a) && inside(b) && inside(c));
}

// Build once per assembly. The hair fitter draws head and hair in separate
// passes, so it passes its actual cap group explicitly after solo filtering.
export function coverage(root, cap) {
  const skin = root.getObjectByName("VRoidBody");
  const feet = root.getObjectByName("VRoidFeet");
  const scalp = root.getObjectByName("Scalp");
  const parts = [
    ["Bodice", SHIRT],
    ["Sleeves", SLEEVES],
    ["Skirt", SKIRT],
    ["ShoesAndSocks", SOCKS],
  ].map(([name, flag]) => [root.getObjectByName(name), flag]);
  let crown = cap;
  if (!cap)
    root.traverse((m) => {
      if (m.userData.section === "hair-crown") crown = m;
    });
  const shown = (m) => m?.visible && (m.layers.isEnabled(0) || m.layers.isEnabled(1));
  return () => {
    let worn = 0;
    for (const [mesh, flag] of parts) if (shown(mesh)) worn |= flag;
    const restore = [];
    function replace(m, index) {
      const g = m.geometry,
        full = g.index;
      g.setIndex(index);
      restore.push(() => g.setIndex(full));
    }
    if (worn && skin?.geometry.attributes.coveredBy) replace(skin, bodyIndex(skin.geometry, worn));
    if (worn & SOCKS && feet?.visible) {
      feet.visible = false;
      restore.push(() => (feet.visible = true));
    }
    if (scalp && shown(crown)) replace(scalp, scalpIndex(scalp.geometry));
    return () => {
      for (const reset of restore) reset();
    };
  };
}
