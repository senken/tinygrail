import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { loadImage, unpackModel } from "./model-store.js";
import { applySkin, referencePaint, yaw } from "./head-paint.js";
import { fitCoverage } from "./cloth-mask.js";
import { coverage } from "./coverage.js";
import { summerSleeves, summerPrint } from "./summer.js";
import { handClearance, sleeveCenters } from "./tailor.js";
import { hairPalette } from "./hair-palette.js";
import { scale, height, joinHead, proportions, skinNormals } from "./neck.js";
export { height, scale };
export function paintHead(root, params = {}) {
  referencePaint.value = params.frontSource === false ? 0 : 1;
  root.traverse((mesh) => {
    if (mesh.isMesh && mesh.userData.section === "body") applySkin(mesh.material, false);
    if (!mesh.isMesh || mesh.userData.section !== "head") return;
    const cap = Array.isArray(mesh.material);
    for (const m of [mesh.material].flat()) applySkin(m, mesh.name === "Face", cap);
  });
  return ({ s, c }) => {
    const active = params.turn && !params.holdout;
    yaw.value.set(active ? -2 * s * Math.max(0, c) : 0, active ? s * (1 - Math.abs(c)) ** 3 : 0);
  };
}
export async function getHead({ records, urls }) {
  if (records[3]) {
    const { model, skull } = records[3];
    // Previously saved heads can still be used, minus the old double neck.
    const root = await unpackModel({
      ...model,
      meshes: model.meshes.filter((m) => m.name !== "Neck"),
    });
    return { root, skull };
  }
  const { defaultHead } = await import("../../contour.js");
  return defaultHead(urls.head);
}
export function nativeRecord(record) {
  return record?.model.meshes.some((m) => m.name === "VRoidBody" && m.attributes.clothMask);
}
export async function getBody({ records, urls }, fresh = false) {
  if (!fresh && nativeRecord(records[2])) return unpackModel(records[2].model);
  const loader = new GLTFLoader();
  const [{ scene: base }, { scene: original }, sheet, { presetBody }] = await Promise.all([
    loader.loadAsync("bases/base-female.vrm"),
    loader.loadAsync("astra.glb"),
    loadImage(urls.sheet),
    import("./preset-body.js"),
  ]);
  const parts = [];
  original.traverse((m) => {
    if (m.isMesh) parts.push(m);
  });
  const root = presetBody(base, parts, sheet);
  root.scale.setScalar(scale / 0.002);
  root.position.y = height(1094);
  root.children.forEach(
    (m) => (m.userData.section = m.name.startsWith("VRoid") ? "body" : "outfit")
  );
  if (!fresh) {
    if (records[2]) fitBody(root)(records[2].params);
    else fitCoverage(root)(() => 0);
  }
  return root;
}
// Keep the garment in the same reference frame as the limbs and anchor
// the neck seam. Always re-evaluate from the original, never a prior edit.
export function deform(root, filter, transform) {
  const targets = root.children.filter(filter).map((m) => {
    const pos = m.geometry.attributes.position;
    return { m, pos, rest: pos.array.slice() };
  });
  return (params) => {
    for (const { m, pos, rest } of targets) {
      for (let i = 0; i < pos.count; i++) {
        const x = rest[3 * i] / 0.002,
          row = 1094 - rest[3 * i + 1] / 0.002,
          z = rest[3 * i + 2] / 0.002;
        const [u, v, w] = transform(x, row, z, m.name, params, i);
        pos.setXYZ(i, u * 0.002, (1094 - v) * 0.002, w * 0.002);
      }
      pos.needsUpdate = true;
      if (m.userData.section === "body") skinNormals(m.geometry);
      else m.geometry.computeVertexNormals();
      m.geometry.computeBoundingSphere();
    }
  };
}
export function fitBody(root) {
  const measure = fitCoverage(root);
  const change = deform(
    root,
    () => true,
    (x, y, z, name, p) => proportions(x, y, z, p)
  );
  return (p) => {
    change(p);
    const shape = [p.width, p.height, p.legs, p.depth, p.neck].join("/");
    measure(() => shape);
  };
}

// Preview layers affect only the camera. The saved body always carries
// the matching outfit and its original materials for later steps.
export function bodyPreview(root) {
  const clay = new T.MeshStandardMaterial({ color: 0x9db8cd, roughness: 1, side: T.DoubleSide });
  const meshes = [];
  root.traverse((m) => {
    if (m.isMesh) meshes.push({ m, paint: m.material });
  });
  return (dressed, showHead = true) => {
    for (const { m, paint } of meshes) {
      if (m.userData.section === "outfit") m.layers.set(dressed ? 0 : 2);
      else {
        if (m.userData.section === "head") m.layers.set(showHead ? 0 : 2);
        m.material = dressed ? paint : clay;
      }
    }
  };
}
export function fitOutfit(root, assembly) {
  const hair = [];
  assembly.traverse((m) => {
    if (m.userData.section?.startsWith("hair-")) hair.push(m);
  });
  const cloth = root.children.filter((m) => m.userData.section === "outfit");
  for (const m of cloth) m.material = m.material.clone();
  const measure = fitCoverage(root);
  const sleeve = root.getObjectByName("Sleeves"),
    skirt = root.getObjectByName("Skirt");
  const normal = sleeve.geometry,
    original = sleeve.material,
    fabric = skirt.material.map;
  const cropped = summerSleeves(normal),
    cotton = new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide });
  const print = summerPrint();
  const skirtUV = skirt.geometry.attributes.uv;
  const clearance = handClearance(root);
  const waist = 1094 - skirt.geometry.attributes.position.getY(0) * 500;
  function cut(geometry) {
    sleeve.geometry = geometry;
    const axis = sleeveCenters(sleeve);
    return deform(
      root,
      (m) => m === sleeve,
      (x, y, z, name, p, i) => {
        const center = axis(i),
          k = p.fit / 100;
        return [center.x + (x - center.x) * k, y, center.y + (z - center.y) * k];
      }
    );
  }
  const short = cut(cropped),
    long = cut(normal);
  const change = deform(
    root,
    (m) => cloth.includes(m) && m !== sleeve,
    (x, y, z, name, p, i) => {
      if (name === "ShoesAndSocks" || name === "Tail") return [x, y, z];
      const skirt = ["Skirt", "Lining", "Apron", "Sash"].includes(name);
      const drop = Math.max(0, y - waist);
      const summer = skirt && p.style === "summer";
      const pleats =
        summer && name === "Skirt" ? 0.025 * Math.cos(40 * Math.PI * skirtUV.getX(i)) : 0;
      const flare = skirt
        ? ((p.flare - 100) * 0.01 + (summer ? -0.18 : 0) + pleats) *
          T.MathUtils.smoothstep(drop, 0, 253)
        : 0;
      const slack = 1 + (p.fit - 100) * 0.01 * T.MathUtils.smoothstep(y, 268, 340) + flare;
      const h = skirt ? y + drop * (((summer ? 0.68 : 1) * p.length) / 100 - 1) : y;
      return [skirt ? clearance(x * slack, h, z * slack) : x * slack, h, z * slack];
    }
  );
  let dimensions;
  return (p) => {
    const summer = p.style === "summer";
    const version = [p.style, p.fit, p.length, p.flare].join("/");
    if (dimensions !== version) {
      sleeve.geometry = summer ? cropped : normal;
      sleeve.material = summer ? cotton : original;
      skirt.material.map = summer ? print : fabric;
      (summer ? short : long)(p);
      change(p);
      measure((name) =>
        name === "ShoesAndSocks"
          ? 0
          : name === "Skirt"
            ? version
            : name === "Sleeves"
              ? [summer, p.fit].join("/")
              : p.fit
      );
      dimensions = version;
    }
    for (const m of hair) m.visible = p.wearHair !== false;
    const show = {
      Tail: p.tail,
      Apron: p.apron,
      Sash: p.apron,
      Sleeves: p.longSleeves,
      ShoesAndSocks: p.shoes,
    };
    for (const m of cloth) {
      m.visible = show[m.name] !== false;
      m.material.color.set(
        ["Bodice", "Skirt", "Lining", "Sleeves", "ShoesAndSocks"].includes(m.name)
          ? p.dye
          : "#ffffff"
      );
    }
  };
}
export function viewer(canvas) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    preserveDrawingBuffer: true,
  });
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-1, 1, 1, -1, 1, 9000);
  const key = new T.DirectionalLight(0xffffff, 1.35);
  const fill = new T.HemisphereLight(0xffffff, 0xe1e2ff, 2.5);
  scene.add(key, fill);
  const frame = new T.FramebufferTexture(canvas.width, canvas.height);
  let target, turn, updateHair, cover;
  function mount(root, head, params = {}) {
    target?.removeFromParent();
    target = root;
    cover = coverage(root);
    scene.add(root);
    turn = paintHead(root, head);
    const groups = {},
      flat = [];
    root.traverse((m) => {
      if (!m.isMesh) return;
      const type = m.userData.section;
      if (!type?.startsWith("hair-")) return;
      const key = type.slice(5);
      if (key === "flat") flat.push(m.material);
      else (groups[key] ??= { children: [] }).children.push({ userData: { paint: m.material } });
      m.layers.set(1);
    });
    const palette = hairPalette(groups, flat[0]);
    updateHair = (c) =>
      palette(
        params.matchHair ?? true,
        +params.fiberLight / 100 || 0,
        (+params.veilStrength / 100 || 0) * T.MathUtils.smoothstep(c, -0.08, 0.52),
        frame
      );
  }
  function footwearShot() {
    const mesh = target.getObjectByName("ShoesAndSocks") ?? target.getObjectByName("VRoidFeet");
    const box = new T.Box3().setFromObject(mesh, true);
    const span = box.max.y - box.min.y;
    return [Math.max(540, span + 190), box.min.y + span * 0.5 + 24];
  }
  function draw(angle = 0, shot = "full", inspect = false, framing = {}) {
    const a = T.MathUtils.degToRad(angle),
      s = Math.sin(a),
      c = Math.cos(a);
    const [size, y] =
      shot === "feet"
        ? footwearShot()
        : {
            full: [3100, -1010],
            dance: [3260, -945],
            bust: [target.userData.action && !canvas.closest(".paired") ? 2130 : 1600, -375],
            face: [660, 25],
            hair: [1480, -245],
            neck: [620, -178],
            dress: [1600, -960],
            knee: [650, -1500],
            leftWrist: [390, -500],
            rightWrist: [390, -500],
            leftElbow: [470, -500],
            rightElbow: [470, -500],
          }[shot];
    // Pan in screen space so tracked close-ups keep following their joint.
    const { pitch = 0, zoom = 1, panX = 0, panY = 0 } = framing;
    const h = size / zoom, w = (h * canvas.width) / canvas.height;
    camera.left = w * (-0.5 - panX);
    camera.right = w * (0.5 - panX);
    camera.bottom = h * (-0.5 + panY);
    camera.top = h * (0.5 + panY);
    const focus = target.userData.focus;
    const center = new T.Vector3(0, y, 0);
    if (shot === "face" && focus) center.copy(focus);
    if (shot === "knee" && target.userData.kneeFocus) center.copy(target.userData.kneeFocus);
    if (
      ["leftElbow", "rightElbow", "leftWrist", "rightWrist"].includes(shot) &&
      target.userData[shot]
    )
      center.copy(target.userData[shot]);
    if (shot === "hair" && focus) center.add(focus);
    const elevation = T.MathUtils.degToRad(pitch);
    const radius = 4000 * Math.cos(elevation);
    camera.position.set(radius * s, 4000 * Math.sin(elevation), radius * c).add(center);
    key.position.set(4 * s - 3 * c, 5, 4 * c + 3 * s);
    camera.lookAt(center);
    camera.updateProjectionMatrix();
    turn({ s: -s, c });
    updateHair(c);
    const restore = cover(inspect);
    try {
      camera.layers.set(0);
      renderer.render(scene, camera);
      renderer.copyFramebufferToTexture(frame);
      renderer.autoClear = false;
      camera.layers.set(1);
      renderer.render(scene, camera);
    } finally {
      restore();
      renderer.autoClear = true;
    }
    return restore.counts;
  }
  return { mount, draw, camera };
}
export async function assemble(ctx, body, dressed) {
  const { root: head, skull } = await getHead(ctx);
  const group = new T.Group();
  group.add(body, head);
  let hairParams = ctx.records[4]?.params;
  if (dressed) {
    joinHead(body, head);
    if (ctx.records[4]) group.add(await unpackModel(ctx.records[4].model));
    else {
      const { defaultHair, hairDefaults } = await import("./hair-model.js");
      group.add(await defaultHair(ctx.urls, head, skull));
      hairParams = hairDefaults;
    }
  }
  return { root: group, hairParams };
}

export async function showAssembly(ctx, canvas) {
  const body = await getBody(ctx);
  const v = viewer(canvas);
  let undo;
  return (head) => {
    undo?.();
    undo = joinHead(body, head);
    const root = new T.Group();
    root.add(head, body);
    v.mount(root);
    v.draw();
  };
}
