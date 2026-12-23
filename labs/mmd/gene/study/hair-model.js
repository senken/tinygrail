import * as T from "three";
import { hairStudy } from "../../sheet-uv.js";
import { loadImage } from "./model-store.js";
import { flatAtlas } from "./flat-atlas.js";
import { hairPalette } from "./hair-palette.js";
import { forkEnds, ribbonHair } from "./ribbon-hair.js";
import { splitHair } from "./split-hair.js";
import { hairCards } from "./hair-cards.js";
import { capture } from "./strand-fit.js";

export const hairDefaults = {
  hairMethod: "radial",
  hairLength: 100,
  alignHair: true,
  twist: 90,
  turns: 1.2,
  coilRadius: 100,
  hairBend: 100,
  hairGap: 5,
  templeInset: 10,
  leafDepth: 35,
  subdivide: true,
  bendDirections: 1.6,
  jointRear: true,
  straightUV: true,
  flatAtlas: true,
  matchHair: true,
  veilStrength: 65,
  fiberLight: 85,
};

// Both the interactive fitter and a direct visit to steps 5/6 start with
// the same source sheets, split pieces, radial rigs and painted surfaces.
export async function hairKit(urls, head, skull) {
  const [sheet, six, atlas, straight] = await Promise.all(
    [urls.sheet, urls.hair, "gene/study/locks.png", "gene/study/locks-flat.png"].map(loadImage)
  );
  const flat = flatAtlas(straight);
  const { root, groups, resize, conform } = hairStudy(sheet);
  const applyCards = hairCards(six, groups);
  const split = splitHair(atlas, groups);
  const ribbons = ribbonHair(groups);
  const fork = forkEnds(ribbons.cards);
  const palette = hairPalette(groups, flat.material);
  function prepare(p) {
    const radial = p.hairMethod === "radial";
    const method = radial ? "split" : p.hairMethod;
    const enabled = radial || p.ribbons;
    const length = +p.hairLength / 100,
      twist = enabled ? +p.twist / 100 : 0,
      turns = +p.turns,
      radius = +p.coilRadius / 100,
      bend = +p.hairBend / 100;
    flat.restore();
    resize(length, p.alignHair);
    ribbons(enabled, radial ? 0 : twist, radial ? 0 : turns, length, p.alignHair, radial);
    conform(skull, radial);
    if (radial) groups.crown.scale.x *= 0.94;
    applyCards(method, bend);
    const next = split(
      method === "split",
      head.getObjectByName("Face"),
      bend,
      +p.hairGap,
      0,
      ["leftLock", "centerLock", "rightLock"].map((id) => radial || p[id]),
      !radial && p.searchFringe,
      twist,
      turns,
      !radial && enabled,
      radial,
      p.straightUV
    );
    const config = radial
      ? {
          length,
          twist,
          turns,
          radius,
          joint: p.jointRear,
          bend,
          inset: +p.templeInset,
          thickness: +p.leafDepth / 100,
          subdivide: p.subdivide,
          directions: +p.bendDirections,
          gap: +p.hairGap,
        }
      : null;
    function finish() {
      fork(enabled, radial ? 0 : +p.fork / 100);
      if (radial && p.straightUV && p.flatAtlas)
        flat.apply([...next.pieces, ...ribbons.radialCards]);
    }
    return { next, config, finish };
  }
  return { root, groups, sheet, six, ribbons, palette, prepare };
}

// Export the entire selected pose even when inspecting one strand in clay.
export function hairGroup(groups, model) {
  const root = new T.Group();
  const add = (mesh, name, geometry = mesh.geometry) => {
    const mat = mesh.userData.paint;
    const copy = new T.Mesh(geometry, mat);
    mesh.updateWorldMatrix(true, false);
    copy.applyMatrix4(mesh.matrixWorld);
    copy.name = name;
    copy.userData.section = "hair-" + mat.customProgramCacheKey().replace("whale-hair-", "");
    root.add(copy);
  };
  if (model?.rigs) {
    add(groups.crown.children[0], "发帽");
    model.locks.forEach(({ mesh, surface }, i) =>
      add(mesh, model.rigs[i].title, surface?.render())
    );
  } else {
    for (const [group, node] of Object.entries(groups)) {
      if (group === "stand") continue;
      node.children.forEach((mesh, i) => {
        if (mesh.visible) add(mesh, group + "-" + i);
      });
    }
  }
  return root;
}

export async function defaultHair(urls, head, skull) {
  const { groups, ribbons, prepare } = await hairKit(urls, head, skull);
  const { next, config, finish } = prepare(hairDefaults);
  const model = capture(next, ribbons.radialCards, groups, head.children, {
    ...config,
    widths: new Map(),
  });
  model.apply(model.baseline);
  finish();
  return hairGroup(groups, model);
}
