import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { loadImage, unpackModel } from "./model-store.js";
import { applySkin, referencePaint, yaw } from "./head-paint.js";
import { hairPalette } from "./hair-palette.js";
import { scale, height, neckFactor, fitNeck, seamNormals } from "./neck.js";
export { height, scale };
export function paintHead(root, params = {}) {
  referencePaint.value = params.frontSource === false ? 0 : 1;
  root.traverse((mesh) => {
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
  const loadHead = async () => {
    const { defaultHead } = await import("../../contour.js");
    return defaultHead(urls.head);
  };
  const head = records[3]
    ? { root: await unpackModel(records[3].model), skull: records[3].skull }
    : await loadHead();
  const neck = head.root.getObjectByName("Neck");
  const amount = records[2]?.params.neck;
  // Legacy head records include extra shoulder triangles. Replace just
  // that connector when fitting a new body to an existing face.
  if (amount != null && !neck.geometry.attributes.restNeck) {
    neck.geometry = (await loadHead()).root.getObjectByName("Neck").geometry;
  }
  fitNeck(neck, amount);
  return head;
}
export async function getBody({ records, urls }, fresh = false) {
  if (!fresh && records[2]) return unpackModel(records[2].model);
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
        const [u, v, w] = transform(x, row, z, m.name, params);
        pos.setXYZ(i, u * 0.002, (1094 - v) * 0.002, w * 0.002);
      }
      pos.needsUpdate = true;
      m.geometry.computeVertexNormals();
      m.geometry.computeBoundingSphere();
    }
  };
}
export function fitBody(root, neck) {
  const smooth = seamNormals(root.getObjectByName("VRoidBody"), neck);
  const body = deform(
    root,
    () => true,
    (x, y, z, name, p) => {
      const shoulder = T.MathUtils.smoothstep(y, 271, 318);
      const collar =
        y >= 288
          ? 1
          : T.MathUtils.lerp(
              neckFactor(y, p.neck),
              1,
              T.MathUtils.smoothstep(Math.hypot(x, z), 29, 52)
            );
      const width = 1 + (p.width - 100) * 0.01 * shoulder;
      const h =
        y +
        Math.max(0, y - 271) * (p.height - 100) * 0.01 +
        Math.max(0, y - 578) * (p.legs - 100) * 0.01;
      return [x * width * collar, h, z * (1 + (p.depth - 100) * 0.01 * shoulder) * collar];
    }
  );
  return (p) => {
    body(p);
    fitNeck(neck, p.neck);
    smooth();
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
  return (dressed) => {
    for (const { m, paint } of meshes) {
      if (m.userData.section === "outfit") m.layers.set(dressed ? 0 : 2);
      else m.material = dressed ? paint : clay;
    }
  };
}
export function fitOutfit(root) {
  const cloth = root.children.filter((m) => m.userData.section === "outfit");
  for (const m of cloth) m.material = m.material.clone();
  const change = deform(
    root,
    (m) => cloth.includes(m),
    (x, y, z, name, p) => {
      if (name === "ShoesAndSocks" || name === "Tail") return [x, y, z];
      const skirt = ["Skirt", "Lining", "Apron", "Sash"].includes(name);
      const flare = skirt ? (p.flare - 100) * 0.01 * T.MathUtils.smoothstep(y, 440, 705) : 0;
      const slack = 1 + (p.fit - 100) * 0.01 * T.MathUtils.smoothstep(y, 268, 340) + flare;
      return [x * slack, skirt ? y + Math.max(0, y - 430) * (p.length - 100) * 0.01 : y, z * slack];
    }
  );
  return (p) => {
    change(p);
    for (const m of cloth) {
      m.visible = m.name === "Tail" ? p.tail : ["Apron", "Sash"].includes(m.name) ? p.apron : true;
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
  let target, turn, updateHair;
  function mount(root, head, params = {}) {
    target?.removeFromParent();
    target = root;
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
  function draw(angle = 0, shot = "full") {
    const a = T.MathUtils.degToRad(angle),
      s = Math.sin(a),
      c = Math.cos(a);
    const [size, y] = {
      full: [3100, -1010],
      bust: [1600, -375],
      face: [660, 25],
      neck: [620, -178],
      dress: [1600, -960],
    }[shot];
    camera.left = -(camera.right = (size * 0.5 * canvas.width) / canvas.height);
    camera.bottom = -(camera.top = size * 0.5);
    camera.position.set(4000 * s, y, 4000 * c);
    key.position.set(4 * s - 3 * c, 5, 4 * c + 3 * s);
    camera.lookAt(0, y, 0);
    camera.updateProjectionMatrix();
    turn({ s: -s, c });
    updateHair(c);
    camera.layers.set(0);
    renderer.render(scene, camera);
    renderer.copyFramebufferToTexture(frame);
    renderer.autoClear = false;
    camera.layers.set(1);
    renderer.render(scene, camera);
    renderer.autoClear = true;
  }
  return { mount, draw };
}
export async function showAssembly(ctx, canvas) {
  const body = await getBody(ctx);
  const v = viewer(canvas);
  return (head) => {
    const root = new T.Group();
    root.add(head, body);
    v.mount(root);
    v.draw();
  };
}
