import { applySheet, facePatch, keepTriangles } from "./sheet-uv.js";
import * as T from "three";
import { MMDLoader } from "three/addons/loaders/MMDLoader.js";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";

// Paint two matching irises into Gene's eye atlas, leaving the whites intact.
function irisMap(source) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1024;
  const c = canvas.getContext("2d");
  c.drawImage(source.image, 0, 0, 1024, 1024);
  for (const x of [255, 769]) {
    c.save();
    c.translate(x, 296);
    c.scale(0.9, 1);
    function ellipse(x, y, w, h, color) {
      c.fillStyle = color;
      c.beginPath();
      c.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
      c.fill();
    }
    ellipse(0, 0, 266, 270, "#111435");
    const ramp = c.createLinearGradient(0, -230, 0, 171);
    for (const [t, col] of [
      [0, "#10102f"],
      [0.32, "#152055"],
      [0.63, "#3159b8"],
      [0.86, "#53b9fa"],
      [1, "#98ecff"],
    ])
      ramp.addColorStop(t, col);
    ellipse(0, 5, 237, 242, ramp);
    for (let i = 0; i < 50; i++) {
      c.save();
      c.rotate((i * Math.PI) / 25);
      ellipse(0, 178, 3, 22 + 14 * Math.sin(i * 17), "#e6ffff20");
      c.restore();
    }
    ellipse(0, -39, 94, 135, "#0d1848");
    ellipse(0, -52, 73, 105, "#0c1234");
    ellipse(0, 128, 97, 44, "#9af5ff");
    ellipse(-109, -111, 49, 50, "#ffffff");
    ellipse(94, 65, 24, 26, "#f5ffff");
    ellipse(-28, 18, 12, 21, "#c3efff");
    c.restore();
  }
  const tex = new T.CanvasTexture(canvas);
  tex.flipY = false;
  tex.colorSpace = T.SRGBColorSpace;
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  return tex;
}

// Extract a compact independent surface from one PMX material group.
// This avoids including hidden costumes or unused PMX vertices in the GLB.
function extract(g, id, keep = () => true) {
  const { start, count } = g.groups[id],
    src = g.attributes.position;
  const remap = new Map(),
    indices = [],
    uv = [],
    ids = [];
  for (let j = start; j < start + count; j += 3) {
    const face = [...g.index.array.slice(j, j + 3)];
    if (
      !keep(
        face.map((i) => src.getY(i)),
        face
      )
    )
      continue;
    for (const i of face) {
      if (!remap.has(i)) {
        remap.set(i, ids.length);
        ids.push(i);
        uv.push(g.attributes.uv.getX(i), g.attributes.uv.getY(i));
      }
      indices.push(remap.get(i));
    }
  }
  const geo = new T.BufferGeometry();
  geo.setIndex(indices);
  geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  const pos = new T.Float32BufferAttribute(new Float32Array(ids.length * 3), 3);
  geo.setAttribute("position", pos);
  function fit(fn) {
    ids.forEach((i, j) => {
      const [x, y, z] = fn(src.getX(i), src.getY(i), src.getZ(i), i);
      pos.setXYZ(j, x * 0.002, (1094 - y) * 0.002, z * 0.002);
    });
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
  }
  return { geo, fit };
}
async function loadGene() {
  const manager = new T.LoadingManager();
  const loaded = new Promise((ok, fail) => {
    manager.onLoad = ok;
    manager.onError = fail;
  });
  const [gene] = await Promise.all([
    new MMDLoader(manager).loadAsync("gene/Gene_light.pmx"),
    loaded,
  ]);
  return gene;
}
let cachedGene;
export async function fitGene(outfit, sheet) {
  const gene = await (cachedGene ??= loadGene());
  const g = gene.geometry,
    root = new T.Group();
  const map = (i) => gene.material[i].map;
  const native = map(4),
    blue = sheet ? native : irisMap(native);
  function add(name, geo, texture, tint = 0xffffff) {
    const m = new T.Mesh(
      geo,
      new T.MeshLambertMaterial({ map: texture, color: tint, side: T.DoubleSide })
    );
    m.name = name;
    root.add(m);
    return m;
  }
  const face = extract(g, 3),
    eye = extract(
      g,
      4,
      (_, tri) =>
        !tri.every((i) => {
          const u = g.attributes.uv.getX(i),
            v = g.attributes.uv.getY(i);
          return v > -0.41 && Math.abs(u - 0.5) < 0.1;
        })
    ),
    hands = extract(g, 1);
  // Gene's brows and lashes occupy separate islands in the face atlas.
  const uv = face.geo.attributes.uv,
    tints = [];
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i),
      v = uv.getY(i);
    tints.push(
      ...(v < 0.165 && Math.abs(u - 0.5) > 0.23
        ? v > 0.11
          ? [0.25, 0.19, 0.27]
          : [0.1, 0.064, 0.105]
        : [1, 1, 1])
    );
  }
  face.geo.setAttribute("color", new T.Float32BufferAttribute(tints, 3));
  const skin = add("GeneFace", face.geo, map(3));
  skin.material = new T.MeshBasicMaterial({ map: map(3), vertexColors: true, side: T.DoubleSide });

  const eyes = add("GeneEyes", eye.geo, blue);
  eyes.material = new T.MeshBasicMaterial({ map: blue, side: T.DoubleSide });
  add("GeneHands", hands.geo, map(1));
  // Take the hand in bind pose, anchored at the wrist. Roll its palm
  // toward the skirt, preserving the original nails and finger spacing.
  const wrist = gene.skeleton.getBoneByName("左手首").getWorldPosition(new T.Vector3());
  hands.fit((x, y, z) => {
    const s = Math.sign(x),
      dx = Math.abs(x) - wrist.x,
      dy = y - wrist.y;
    const along = (0.862 * dx - 0.507 * dy) * 34,
      up = (0.507 * dx + 0.862 * dy) * 34,
      thumb = (z - wrist.z) * 34;
    const across = up * 0.46 - thumb * 0.888;
    return [
      s * (158 + 0.51 * along + 0.86 * across),
      540 + 0.86 * along - 0.51 * across,
      7 + up * 0.888 + thumb * 0.46,
    ];
  });
  // The PMX includes integrated clothing. Only retain exposed leg spans.
  const legs = extract(g, 2, (ys) => Math.min(...ys) > 2.92 && Math.max(...ys) < 9.6);
  legs.fit((x, y, z) => {
    const t = T.MathUtils.smoothstep(y, 3.5, 5);
    return [
      (x - 0.91 * Math.sign(x)) * (35 + t * 16) + Math.sign(x) * (51 - 4 * t),
      1094 - y * 48,
      (z - 0.16 - 0.12 * t) * (32 + 10 * t),
    ];
  });
  add("GeneLegs", legs.geo, null, 0xffe2d1);
  const mouth = g.morphAttributes.position[gene.morphTargetDictionary.mouthSmile];
  const bell = (x, w) => Math.exp(-((x / w) ** 2));
  function smoothShade(y, z, n) {
    return (
      T.MathUtils.smoothstep(y, 237, 252) *
      T.MathUtils.smoothstep(z, 18, 32) *
      Math.max(0, 0.8 - n) *
      0.32
    );
  }
  function adjust(size, smile, custom) {
    function head(x, y, z, i) {
      const delta = (k) =>
        ((mouth.array[i * 3 + k] - g.attributes.position.array[i * 3 + k]) * smile) / 100;
      x += delta(0);
      y += delta(1);
      z += delta(2);
      const w =
        bell(y - 17.94, 0.54) *
        bell(Math.abs(x) - 0.48, 0.6) *
        T.MathUtils.smoothstep(z, 0.36, 0.82);
      x += w * (x - Math.sign(x) * 0.48) * size * 0.004;
      y += w * (y - 17.94) * size * 0.0048;
      const lips = bell(y - 17.15, 0.23) * bell(x, 0.53) * T.MathUtils.smoothstep(z, 0.65, 1);
      x *= 1 - (sheet ? 0.83 : 0.46) * lips;
      if (sheet) {
        x += Math.sign(x) * w * 0.085;
        y += (y - 17.94) * 0.085 * w;
        if (g.attributes.uv.getY(i) > 0.11 && g.attributes.uv.getY(i) < 0.165 && y > 18.19)
          y += 0.135;
        y += lips * 0.036;
        y -= w * 0.02;
      }
      z -= 0.129 * bell(y - 17.5, 0.22) * bell(x, 0.22) * T.MathUtils.smoothstep(z, 1, 1.4);
      return [
        x * (sheet ? 58 : 55) * (1 + (sheet ? 0.025 : 0.096) * bell(y - 17, 0.45)),
        208 + (17.94 - y) * 41,
        z * 53 + 6,
      ];
    }
    face.fit(head);
    const p = face.geo.attributes.position,
      col = face.geo.attributes.color;
    for (let j = 0; j < p.count; j++) {
      const x = Math.abs(p.getX(j)) / 0.002,
        y = 1094 - p.getY(j) / 0.002,
        z = p.getZ(j) / 0.002;
      const blush = bell(x - 36, 16) * bell(y - 224, 8) * T.MathUtils.smoothstep(z, 28, 50);
      const jaw = sheet ? smoothShade(y, z, face.geo.attributes.normal.getZ(j)) : 0;
      const shade =
        jaw +
        0.08 * bell(y - 187, 14) +
        0.07 * T.MathUtils.smoothstep(x, 38, 66) +
        (sheet ? 0.15 : 0.05) * bell(y - 256, 7);
      col.setXYZ(
        j,
        tints[3 * j] * (1 - shade * 0.55),
        tints[3 * j + 1] * (1 - shade - (sheet ? 0.042 : 0.32) * blush),
        tints[3 * j + 2] * (1 - shade * 0.65 - (sheet ? 0.032 : 0.22) * blush)
      );
    }
    col.needsUpdate = true;
    eye.fit((x, y, z, i) => {
      const iris = g.attributes.uv.getY(i) < -0.458;
      if (iris) {
        const dx = x - Math.sign(x) * 0.472;
        x += dx * 0.32;
        y += (y - 17.94) * 0.36 - 0.008;
        z -= dx * Math.sign(x) * 0.09;
      }
      return head(x, y, z, i);
    });
    eyes.material.map = custom ? iris : native;
  }

  // Remap the garment in sheet space to the new neck, hairline and sock seam.
  for (const src of outfit) {
    if (["Face", "Eyes", "Hands"].includes(src.name)) continue;
    const geo = src.geometry.clone(),
      p = geo.attributes.position;
    if (src.name === "Legs") {
      const indices = geo.index.array,
        kept = [];
      for (let i = 0; i < indices.length; i += 3)
        if (p.getY(indices[i]) < 0.313) kept.push(...indices.subarray(i, i + 3));
      // Drop unreferenced leg vertices as well as their faces from the outfit.
      keepTriangles(geo, kept);
    }
    if (src.name === "Hair" || src.name === "Bodice")
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i) / 0.002,
          y = 1094 - p.getY(i) / 0.002,
          z = p.getZ(i) / 0.002;
        if (src.name === "Bodice" && y < 290) {
          const scale = 1 + 0.14 * (1 - T.MathUtils.smoothstep(y, 264, 290));
          p.setXYZ(i, x * scale * 0.002, p.getY(i), z * scale * 0.002);
        }
        if (src.name === "Hair" && z > 42) {
          const fringe = bell(y - 198, 35) * bell(x, 56);
          p.setY(i, p.getY(i) + 0.012 * fringe);
        }
      }
    geo.computeVertexNormals();
    const m = new T.Mesh(geo, src.material);
    m.name = src.name;
    root.add(m);
  }
  const iris = sheet ? applySheet(sheet, root, native) : blue;
  adjust(26, 18, true);
  if (sheet) facePatch(sheet, skin);
  return { root, adjust };
}

export async function saveGene(meshes, clothingOnly = false, uv = false) {
  const scene = new T.Scene();
  if (!clothingOnly)
    scene.userData.credit =
      "Adapted CG-CA Gene (c) 2023 Nagoya Institute of Technology, Moonshot R&D Goal 1 Avatar Symbiotic Society. https://github.com/mmdagent-ex/gene CC BY 4.0 https://creativecommons.org/licenses/by/4.0/ — fitted face, eyes, hands and legs; custom outfit.";
  for (const m of meshes) {
    if (
      clothingOnly &&
      ![
        "Bodice",
        "Sleeves",
        "Skirt",
        "Apron",
        "Embroidery",
        "Lining",
        "Sash",
        "Legs",
        "Headpiece",
      ].includes(m.name)
    )
      continue;
    const mat = m.userData.paint;
    const part = new T.Mesh(
      m.geometry,
      mat.isMeshBasicMaterial
        ? mat
        : new T.MeshStandardMaterial({
            map: mat.map,
            color: mat.color,
            vertexColors: mat.vertexColors,
            side: T.DoubleSide,
            roughness: 0.86,
          })
    );
    part.name = m.name === "Legs" ? "ShoesAndSocks" : m.name;
    scene.add(part);
  }
  const data = await new GLTFExporter().parseAsync(scene, { binary: true });
  const url = URL.createObjectURL(new Blob([data], { type: "model/gltf-binary" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = uv
    ? clothingOnly
      ? "Astra-UV-Outfit.glb"
      : "Astra-UV.glb"
    : clothingOnly
      ? "Astra-Outfit.glb"
      : "Astra-Gene.glb";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
