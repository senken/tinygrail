import * as T from "three";
import { MMDLoader } from "three/addons/loaders/MMDLoader.js";

export const styles = ["短波波", "双马尾", "丸子头", "长卷发", "高马尾", "侧麻花"];
const { smoothstep: smooth } = T.MathUtils;
const bell = (x, w) => Math.exp(-(x * x) / (w * w));

// Use the texture's luminance for shading while keeping the original glints.
function tint(material, eye) {
  const uniform = { value: new T.Color() };
  material.uniforms.pigment = uniform;
  material.fragmentShader =
    "uniform vec3 pigment;\n" +
    material.fragmentShader.replace(
      "#include <map_fragment>",
      `
 #include <map_fragment>
 float luma=dot(diffuseColor.rgb,vec3(.21,.72,.07));
 ${
   eye
     ? `diffuseColor.rgb=mix(pigment*min(1.4,luma*5.0),vec3(1.),smoothstep(.38,.9,luma));`
     : `diffuseColor.rgb=pigment*(.26+1.08*luma)+vec3(.23*smoothstep(.72,1.,luma));`
 }
 `
    );
  return uniform.value;
}

// Tapered strands along a spline. All points are in Gene's standing coordinates.
function hairGroup(style) {
  const group = new T.Group();
  const mats = [0.68, 0.9, 1.08].map(() => new T.MeshStandardMaterial({ roughness: 0.68 }));
  function lock(points, radius, tone = 1, taper = true) {
    const path = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p)));
    const geo = new T.TubeGeometry(path, 24, 1, 10, false);
    const pos = geo.attributes.position,
      v = new T.Vector3();
    for (let i = 0; i <= 24; i++) {
      const t = i / 24,
        center = path.getPointAt(t);
      const r =
        radius * (taper ? Math.pow(1 - t, 0.52) * (0.78 + 0.55 * Math.sin(t * Math.PI)) : 0.95);
      for (let j = i * 11; j < (i + 1) * 11; j++) {
        v.fromBufferAttribute(pos, j).sub(center).multiplyScalar(r).add(center);
        pos.setXYZ(j, v.x, v.y, v.z);
      }
    }
    geo.computeVertexNormals();
    group.add(new T.Mesh(geo, mats[tone]));
  }
  for (const s of [-1, 1]) {
    if (style === 1 || style === 4) {
      if (style === 4 && s < 0) continue;
      const x = style === 1 ? 1.06 : 0,
        z = style === 1 ? -0.52 : -1.05;
      for (let j = -2; j <= 2; j++) {
        const d = j * 0.19;
        lock(
          [
            [x * s, 18.91, z],
            [(x + 0.76 + d) * s, (style === 4 ? 20.34 : 19.32) - d * d, z - 0.67],
            [s * (x + 1.19 + d), 17.55, z - 1.17 + d],
            [s * (x + 1.1 + d), 15.46 + d, z - 1.45],
            [s * (x + 1.6 + d), 14.55 + d * 2, z - 1.75 + d],
          ],
          0.33,
          j === 0 ? 2 : Math.abs(j) % 2
        );
      }
    }
    if (style === 2) {
      const bun = new T.Mesh(new T.SphereGeometry(0.68, 32, 24), mats[1]);
      bun.position.set(s * 1.23, 19.21, -0.42);
      group.add(bun);
      for (let i = -2; i <= 2; i++) {
        const ring = new T.Mesh(
          new T.TorusGeometry(Math.sqrt(0.45 - i * i * 0.045), 0.08, 10, 36),
          mats[i % 2 ? 0 : 2]
        );
        ring.position.copy(bun.position);
        ring.position.x += s * i * 0.2;
        ring.rotation.y = 1.32;
        ring.rotation.z = 0.4;
        group.add(ring);
      }
    }
    if (style === 3) {
      for (let j = 0; j < 8; j++) {
        const x = (j + 0.25) * 0.19,
          z = -1.25 + 0.4 * x;
        lock(
          [
            [s * x * 0.67, 18.88, z + 0.23],
            [s * x, 17, z - 0.1],
            [s * (x + 0.38), 15.56, z - 0.62],
            [s * (x + 0.24), 13.82, z - 0.98],
            [s * (x + 0.64), 12.25 + Math.sin(j) * 0.56, z - 0.32],
          ],
          0.32 + j * 0.024,
          j % 3
        );
      }
    }
    if (style === 5 && s === 1) {
      for (let i = 0; i < 3; i++) {
        const pts = Array.from({ length: 22 }, (_, j) => {
          const a = j * 0.89 + (2 * i * Math.PI) / 3;
          return [
            1.06 + 0.2 * Math.sin(a) + 0.81 * smooth(j, 0, 6),
            17.64 - j * 0.253,
            -0.46 + 0.21 * Math.cos(a) + 2.37 * smooth(j, 1, 10),
          ];
        });
        lock(pts, 0.31, i, false);
      }
      lock(
        [
          [1.87, 12.6, 1.92],
          [1.86, 12.14, 1.9],
          [2.21, 11.53, 1.82],
        ],
        0.36
      );
    }
  }
  return {
    group,
    paint: (color) =>
      mats.forEach((m, i) => m.color.set(color).multiplyScalar([0.68, 0.9, 1.08][i])),
  };
}

export async function avatar() {
  const manager = new T.LoadingManager();
  const loader = new MMDLoader(manager);
  const ready = new Promise((resolve, reject) => {
    manager.onLoad = resolve;
    manager.onError = (url) => reject(Error(url));
  });
  const [model] = await Promise.all([loader.loadAsync("gene/Gene_light.pmx"), ready]);
  const stand = await new Promise((resolve, reject) =>
    loader.loadAnimation("gene/motion/stand.vmd", model, resolve, undefined, reject)
  );
  const mixer = new T.AnimationMixer(model);
  mixer.clipAction(stand).play();
  mixer.update(0);
  model.updateMatrixWorld(true);
  model.morphTargetInfluences[model.morphTargetDictionary["髪留なし"]] = 1;
  const g = model.geometry,
    pos = g.attributes.position;
  const base = new Float32Array(pos.array.length);
  const part = new Uint8Array(pos.count);
  for (const group of g.groups) {
    for (let j = group.start; j < group.start + group.count; j++)
      part[g.index.array[j]] = group.materialIndex;
  }
  const v = new T.Vector3();
  for (let i = 0; i < pos.count; i++) model.getVertexPosition(i, v).toArray(base, i * 3);
  // Bake once. Editing a neutral mesh keeps proportions independent of animation.
  // Vertex morphs are absolute positions in this PMX loader. Cache sparse
  // offsets instead of re-skinning or uploading all 184 keys on every edit.
  const shapes = [
    ["brows", "上", 0.007],
    ["brows", "browDown", -0.006],
    ["openness", "eyeWide", 0.007],
    ["openness", "eyeSquint", -0.008],
    ["smile", "mouthSmile", 0.009],
    ["smile", "mouthFrownLeft", -0.008],
    ["smile", "mouthFrownRight", -0.008],
    ["pupil", "pupil_decrease_geo", -0.006],
    ["pupil", "pupil_decrease_geo", 0.003, true],
  ].map(([key, name, factor, invert]) => {
    const target = g.morphAttributes.position[model.morphTargetDictionary[name]];
    const offsets = [];
    target.array.forEach((n, i) => {
      if (n !== pos.array[i]) offsets.push([i, (n - pos.array[i]) * (invert ? -1 : 1)]);
    });
    return { key, factor, offsets };
  });
  const source = base.slice();
  g.morphAttributes = {};
  const root = new T.Group(),
    mesh = new T.Mesh(g, model.material);
  mesh.frustumCulled = false;
  root.add(mesh);
  const hair = tint(model.material[0], false),
    iris = tint(model.material[4], true);
  const extras = styles.map((_, i) => hairGroup(i));
  extras.forEach((e) => root.add(e.group));
  function apply(p) {
    base.set(source);
    for (const { key, factor, offsets } of shapes) {
      const w = p[key] * factor;
      if (w > 0) for (const [j, d] of offsets) base[j] += w * d;
    }
    hair.set(p.hair);
    iris.set(p.iris);
    const leg = 1 + p.legs * 0.002,
      torso = 1 + p.torso * 0.0014,
      head = 1 + p.head * 0.0018;
    const neck = 10 * leg + 6 * torso;
    const width = 1 + p.width * 0.00165;
    const length = 1 + p.length * 0.0013;
    const volume = 1 + p.volume * (p.volume < 0 ? 0.00045 : 0.0013);
    const skullY = (y) => neck + head * (2 + (y - 18) * length);
    extras.forEach(({ group, paint }, id) => {
      group.visible = id === p.style;
      if (!group.visible) return;
      paint(p.hair);
      const sy = head * length * (id === 2 ? 1 : 1 + p.hairLength * 0.004);
      group.scale.set(width * head * volume, sy, head);
      group.position.y = skullY(19) - 19 * sy;
    });
    for (let i = 0; i < pos.count; i++) {
      const x = base[i * 3],
        y = base[i * 3 + 1],
        z = base[i * 3 + 2],
        m = part[i];
      let X = x,
        Y = y,
        Z = z;
      if (m === 0 || (m >= 3 && m !== 7)) {
        const ax = Math.abs(x),
          s = Math.sign(x);
        if (m === 0) {
          const ends = 1 - smooth(y, 16.3, 18.65);
          const bang =
            smooth(z, 0.94, 1.34) *
            (1 - smooth(Math.abs(x), 0.32, 0.76)) *
            (1 - smooth(y, 18.1, 19.25));
          X += bang * p.fringe * 0.004;
          Y += Math.abs(p.fringe) * 0.004 * bang;
          X *= volume * (1 + ends * 0.08);
          Y -= ends * p.hairLength * 0.006;
          Z *= 1.04 + Math.max(0, p.volume) * 0.0005;
        } else {
          const front = smooth(z, 0.38, 0.92);
          const eye =
            front * bell(y - 17.94, 0.45) * bell(ax - 0.48, 0.54) * (1 - smooth(ax, 0.74, 0.97));
          const mouth = front * bell(y - 17.04, 0.29) * bell(x, 0.44);
          X += s * eye * ((ax - 0.48) * p.eyeSize * 0.003 + p.spacing * 0.00085);
          Y += eye * ((y - 17.94) * p.eyeSize * 0.0036 + (ax - 0.48) * p.tilt * 0.0037);
          X += mouth * x * p.mouth * 0.005;
          Y += mouth * p.lips * 0.0011;
          Z += bell(y - 17.49, 0.18) * bell(x, 0.18) * front * p.nose * 0.001;
          X *= 1 + p.jaw * 0.0023 * bell(y - 16.96, 0.66);
          Y -= p.chin * 0.0025 * bell(y - 16.68, 0.37);
        }
        // Keep the base of the neck attached to the collar at all scales.
        const blend = m === 3 ? smooth(y, 16.18, 16.71) : 1;
        X *= 1 + blend * (width * head - 1);
        Y = T.MathUtils.lerp(neck + (y - 16) * torso, skullY(Y), blend);
        Z *= 1 + blend * (head - 1);
      } else {
        const shoulder = bell(y - 14.85, 2.15);
        X *= 1 + shoulder * p.shoulders * 0.0019 + bell(y - 11.15, 1.7) * p.waist * 0.0016;
        Y = y < 10 ? y * leg : 10 * leg + (y - 10) * torso;
      }
      pos.setXYZ(i, X, Y, Z);
    }
    pos.needsUpdate = true;
    g.computeVertexNormals();
    return { face: skullY(18), height: skullY(20) };
  }
  return { root, apply };
}
