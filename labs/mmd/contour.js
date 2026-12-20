import { outfitDepth } from "./gene/study/outfit-depth.js";
import { flatAtlas } from "./gene/study/flat-atlas.js";
import { strandStudy } from "./gene/study/strand-study.js";
import { hairPalette } from "./gene/study/hair-palette.js";
import { forkEnds, ribbonHair } from "./gene/study/ribbon-hair.js";
import * as T from "three";
import { splitHair } from "./gene/study/split-hair.js";
import { hairCards } from "./gene/study/hair-cards.js";
import { hairStudy } from "./sheet-uv.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import {
  adapt,
  eyeSurface,
  facePaint,
  frontPaint,
  paintedIndex,
  irisOffsets,
} from "./face-study.js";
const faceIds = new Map();
let study;
const $ = (id) => document.getElementById(id);
const H = 396,
  mid = 256,
  top = 30;
const sheet = new Image();
sheet.src = "whale-six.png";
// Cell registration: local skull centre, crown and chin. Rear height inferred from front.
// Last two numbers are the lowest usable left/right silhouette rows below the crown.
const views = [
  ["正面", 0, 253, 30, 426, 379, 379],
  ["左前", 45, 255, 30, 426, 392, 352],
  ["左侧", 90, 262, 29, 415, 391, 355],
  ["右前", -45, 255, 30, 426, 352, 392],
  ["右侧", -90, 250, 30, 416, 355, 391],
  ["背面", 180, 252, 31, 427, 372, 372],
].map(([name, angle, x, y, bottom, left, right], i) => {
  const a = T.MathUtils.degToRad(angle);
  return {
    name,
    angle,
    x,
    y,
    scale: H / (bottom - y),
    limit: [left, right],
    c: Math.cos(a),
    s: -Math.sin(a),
    i,
  };
});
const sequence = (n) => Array.from({ length: n }, (_, i) => i);
function reference(v) {
  const cell = document.createElement("article");
  cell.innerHTML =
    '<canvas width="512" height="512"></canvas><div class="row"><div>' +
    v.name +
    " · " +
    Math.abs(v.angle) +
    "°</div><span></span></div>";
  $("grid").append(cell);
  v.ctx = cell.querySelector("canvas").getContext("2d");
  v.score = cell.querySelector("span");
  v.ctx.canvas.onclick = () => {
    const focus = $("grid").classList.toggle("focus");
    for (const el of $("grid").children) el.hidden = focus && el !== cell;
  };
  const bg = document.createElement("canvas");
  bg.width = bg.height = 512;
  const ctx = bg.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, 512, 512);
  ctx.drawImage(
    sheet,
    (v.i % 3) * 512,
    Math.floor(v.i / 3) * 512,
    512,
    512,
    mid - v.x * v.scale,
    top - v.y * v.scale,
    512 * v.scale,
    512 * v.scale
  );
  v.bg = bg;
  const data = ctx.getImageData(0, top, 512, H).data;
  v.ref = sequence(H).map((y) => {
    let lo = Infinity,
      hi = -Infinity;
    for (let x = 0; x < 512; x++) {
      const j = (y * 512 + x) * 4;
      if (data[j + 1] < 215) {
        lo = Math.min(lo, x - mid);
        hi = Math.max(hi, x - mid);
      }
    }
    return [lo, hi];
  });
}
const points = [],
  edges = [],
  parts = [];
// Merge normals across duplicated UV seam vertices without merging UVs.
const seams = [];
// Subdivide long crown edges once. Keep the original edges for the
// displacement solver so turning the dome off reproduces the old fit.
const splits = [],
  coarseEdges = [];
function refineCrown() {
  coarseEdges.push(...edges);
  edges.length = 0;
  for (const p of parts) {
    if (!p.face && !p.scalp) continue;
    const { offset, uv, index, mesh } = p,
      geo = mesh.geometry;
    const added = [],
      tex = Array.from(uv.array),
      cache = new Map(),
      tri = [];
    const midpoint = (a, b) => {
      const key = Math.min(a, b) * uv.count + Math.max(a, b);
      if (cache.has(key)) return cache.get(key);
      const u = points[offset + a],
        v = points[offset + b];
      if (Math.max(u[1], v[1]) > 230 || Math.hypot(...u.map((q, k) => q - v[k])) < 20) return -1;
      const id = uv.count + added.length;
      added.push(u.map((q, k) => (q + v[k]) / 2));
      splits.push([offset + id, offset + a, offset + b]);
      tex.push((uv.getX(a) + uv.getX(b)) / 2, (uv.getY(a) + uv.getY(b)) / 2);
      cache.set(key, id);
      return id;
    };
    for (let j = 0; j < index.count; j += 3) {
      const ids = Array.from(index.array.slice(j, j + 3));
      const m = ids.map((a, i) => midpoint(a, ids[(i + 1) % 3]));
      const n = m.filter((k) => k >= 0).length;
      if (!n) {
        tri.push(...ids);
        continue;
      }
      while (m[0] < 0 || (n === 2 && m[1] < 0)) {
        ids.push(ids.shift());
        m.push(m.shift());
      }
      const [a, b, c] = ids,
        [u, v, w] = m;
      if (n === 1) tri.push(a, u, c, u, b, c);
      if (n === 2) tri.push(a, u, c, u, v, c, u, b, v);
      if (n === 3) tri.push(a, u, w, u, b, v, w, v, c, u, v, w);
    }
    const end = offset + uv.count;
    points.splice(end, 0, ...added);
    for (const q of parts) if (q.offset >= end) q.offset += added.length;
    for (const [id, i] of faceIds) if (i >= end) faceIds.set(id, i + added.length);
    for (const e of coarseEdges)
      if (e[0] >= end) {
        e[0] += added.length;
        e[1] += added.length;
      }
    geo.setIndex(tri);
    geo.setAttribute("uv", new T.Float32BufferAttribute(tex, 2));
    geo.setAttribute(
      "position",
      new T.Float32BufferAttribute(new Float32Array((tex.length / 2) * 3), 3)
    );
    p.index = geo.index;
    p.uv = geo.attributes.uv;
    p.originalCount = uv.count;
  }
  for (const p of parts) if (p.skin) addEdges(p.index.array, p.offset, p.uv.count, p.neck);
}
function addEdges(tri, offset, count, neck) {
  const seen = new Set();
  for (let j = 0; j < tri.length; j++) {
    const a = tri[j],
      b = tri[j % 3 === 2 ? j - 2 : j + 1],
      key = Math.min(a, b) * count + Math.max(a, b);
    if (!seen.has(key)) edges.push([offset + a, offset + b, neck]);
    seen.add(key);
  }
}
// Fit one axis-aligned ellipsoid to the registered upper silhouettes.
// At each scanline the 45° support radius is sqrt((rx²+rz²)/2).
function skullFit(training, clearance) {
  let best;
  for (let cy = 166; cy <= 182; cy++) {
    const ry = cy - clearance;
    let rx = Infinity,
      rz = Infinity,
      diag = Infinity;
    for (const v of training) {
      let limit = Infinity;
      for (let y = Math.max(4, clearance + 1); y <= 220; y++) {
        const [l, r] = v.ref[y];
        const f = Math.sqrt(1 - ((y - cy) / ry) ** 2);
        // Reference edges are pixel centers. Reserve half a pixel for rounding.
        limit = Math.min(limit, (Math.min(-l, r) - clearance - 0.5) / f);
      }
      if (Math.abs(v.angle) === 45) diag = Math.min(diag, limit);
      else if (Math.abs(v.angle) === 90) rz = Math.min(rz, limit);
      else rx = Math.min(rx, limit);
    }
    const scale = Math.min(1, (diag * Math.SQRT2) / Math.hypot(rx, rz));
    rx *= scale;
    rz *= scale;
    // Maximize the horizontal section without rewarding a lower crown center.
    const area = rx * rz;
    if (!best || area > best.area) best = { rx, ry, rz, cy, area };
  }
  return best;
}
function dome(vertices, fit) {
  const out = vertices.slice();
  for (const [id, a, b] of splits) out[id] = out[a].map((p, k) => (p + out[b][k]) / 2);
  if (!fit) return out;
  const { rx, ry, rz, cy } = fit;
  const ease = T.MathUtils.smoothstep;
  for (const part of parts) {
    if (!part.face && !part.scalp) continue;
    for (let i = part.offset; i < part.offset + part.uv.count; i++) {
      const [x, y, z] = out[i];
      const face = ease(z, 72, 132);
      // Blend out above the sockets. Keep the projecting central forehead
      // constrained longer than the brow at either side.
      const brow = face * (1 - ease(z, 144, 164));
      const w = 1 - ease(y, 220 - 27 * face - 40 * brow, 246 - 43 * brow);
      if (!w) continue;
      const s = T.MathUtils.lerp(1, 1 / Math.hypot(x / rx, (y - cy) / ry, z / rz), w);
      out[i] = [x * s, cy + (y - cy) * s, z * s];
    }
  }
  return out;
}
function collectSeams() {
  const groups = new Map();
  for (const { mesh, offset, skin } of parts) {
    if (!skin) continue;
    const geo = mesh.geometry;
    for (let i = 0; i < geo.attributes.position.count; i++) {
      const key = points[offset + i].map((n) => n.toFixed(3)).join();
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push([geo, i]);
    }
  }
  for (const group of groups.values()) if (group.length > 1) seams.push(group);
}
function smoothSeams() {
  const v = new T.Vector3();
  const normals = (g) => (g === head.original ? head.mesh.geometry : g).attributes.normal;
  for (const group of seams) {
    const sum = new T.Vector3();
    for (const [g, i] of group) sum.add(v.fromBufferAttribute(normals(g), i));
    sum.normalize();
    for (const [g, i] of group) normals(g).setXYZ(i, sum.x, sum.y, sum.z);
  }
}
const scene = new T.Scene();
const clay = new T.MeshStandardMaterial({ color: 0xeae4e1, roughness: 1, side: T.DoubleSide });
function model(data) {
  if (data.parser.json.extensions.VRM.meta.licenseName !== "CC0") throw Error("模型许可不符");
  // Pinned base-female.vrm stores the scalp as a separate body skin primitive.
  data.scene.traverse((m) => {
    if (!m.isMesh) return;
    const g = m.geometry,
      name = m.material.name;
    const scalp = name.includes("Body_00_SKIN") && g.index.count === 678;
    const neck = name.includes("Body_00_SKIN") && g.index.count === 13080;
    if (!scalp && !neck && !name.startsWith("F00_000_")) return;
    if (name.includes("HAIR")) return;
    const skin = scalp || neck || name.includes("Face_00_SKIN");
    const attr = g.attributes.position;
    const triangles = [];
    for (let i = 0; i < g.index.count; i += 3) {
      const tri = g.index.array.subarray(i, i + 3);
      if (!neck || tri.every((id) => attr.getY(id) > 1.28)) triangles.push(...tri);
    }
    const ids = [...new Set(triangles)];
    const index = new Map(ids.map((id, i) => [id, i]));
    const offset = points.length;
    const geo = new T.BufferGeometry();
    geo.setIndex(Array.from(triangles, (id) => index.get(id)));
    geo.setAttribute("position", new T.Float32BufferAttribute(new Float32Array(3 * ids.length), 3));
    const uv = g.attributes.uv;
    geo.setAttribute(
      "uv",
      new T.Float32BufferAttribute(
        ids.flatMap((i) => [uv.getX(i), uv.getY(i)]),
        2
      )
    );
    for (const id of ids) points.push([-attr.getX(id), -attr.getY(id), -attr.getZ(id)]);
    if (skin) addEdges(geo.index.array, offset, ids.length, neck);
    const mat = m.material.clone();
    mat.side = T.DoubleSide;
    const mesh = new T.Mesh(geo, mat);
    mesh.frustumCulled = false;
    scene.add(mesh);
    const face = skin && !neck && !scalp && ids.length === 588;
    if (face) ids.forEach((id, i) => faceIds.set(id, offset + i));
    parts.push({
      mesh,
      offset,
      mat,
      skin,
      scalp,
      face,
      neck,
      index: geo.index,
      uv: geo.attributes.uv,
    });
  });
  if (!parts.some((p) => p.scalp)) throw Error("缺少后脑网格");
  const ids = [...new Set(edges.filter((e) => !e[2]).flatMap(([a, b]) => [a, b]))];
  const axis = (k) => ids.map((i) => points[i][k]);
  const center = (k) => (Math.min(...axis(k)) + Math.max(...axis(k))) / 2;
  const origin = [center(0), Math.min(...axis(1)), center(2)];
  const scale = H / (Math.max(...axis(1)) - origin[1]);
  for (const p of points) for (let k = 0; k < 3; k++) p[k] = (p[k] - origin[k]) * scale;
}
// Intersect projected triangle edges with scanlines, retaining the 3D endpoint
// indices and barycentric weights so residuals can move the shared mesh.
function outline(xyz, v, lines = edges) {
  const rows = sequence(H).map(() => [null, null]);
  for (const [i, j] of lines) {
    const a = xyz[i],
      b = xyz[j],
      u = a[0] * v.c + a[2] * v.s,
      w = b[0] * v.c + b[2] * v.s;
    const end = Math.min(H, Math.max(a[1], b[1]));
    for (let y = Math.max(0, Math.ceil(Math.min(a[1], b[1]))); y < end; y++) {
      const t = (y - a[1]) / (b[1] - a[1]),
        x = u + (w - u) * t,
        r = rows[y];
      if (!r[0] || x < r[0].x) r[0] = { x, i, j, t };
      if (!r[1] || x > r[1].x) r[1] = { x, i, j, t };
    }
  }
  return rows;
}
function residuals(rows, v, fn) {
  let sum = 0,
    n = 0;
  for (let y = 4; y < H; y++)
    for (let k = 0; k < 2; k++) {
      const p = rows[y][k],
        target = v.ref[y][k];
      if (y > v.limit[k] || !p || !Number.isFinite(target)) continue;
      const d = target - p.x;
      sum += Math.abs(d);
      n++;
      fn?.(p, d);
    }
  if (!n) throw Error(v.name + " 无有效轮廓");
  return { sum, n, mean: sum / n };
}
// Symmetric trilinear displacement lattice. Constrain height, solve horizontal
// width and depth together, with coarse-to-fine updates and clipped residuals.
function fit(training) {
  // Ear roots in the sheet lie lower than on the base. Ease the height
  // correction into the surrounding temple, keeping eyes and neck fixed.
  const xyz = points.map(([x, y, z]) => [
    x,
    y +
      T.MathUtils.smoothstep(Math.abs(x), 95, 150) *
        Math.exp(-((z / 105) ** 2) - ((y - 220) / 110) ** 2) *
        44,
    z,
  ]);
  for (const size of [100, 55, 32, 19]) {
    const nodes = new Map();
    const weights = points.map(([x, y, z]) => {
      const q = [Math.abs(x), y, z].map((n) => n / size);
      const links = [];
      for (let mask = 0; mask < 8; mask++) {
        let w = 1;
        const key = q.map((n, k) => {
          const index = Math.floor(n) + ((mask >> k) & 1);
          w *= 1 - Math.abs(n - index);
          return index;
        });
        const id = key.join();
        if (!nodes.has(id)) nodes.set(id, { axis: key[0] === 0 });
        links.push([nodes.get(id), w]);
      }
      return links;
    });
    for (let iter = 0; iter < 6; iter++) {
      for (const a of nodes.values()) a.dx = a.dz = a.mass = 0;
      for (const v of training)
        residuals(outline(xyz, v, coarseEdges), v, ({ i, j, t }, d) => {
          const delta = T.MathUtils.clamp(d, -size * 0.27, size * 0.27);
          function add(id, f) {
            const sign = Math.sign(points[id][0]);
            for (const [a, w] of weights[id]) {
              a.dx += delta * sign * v.c * w * f;
              a.dz += delta * v.s * w * f;
              a.mass += w * f;
            }
          }
          add(i, 1 - t);
          add(j, t);
        });
      weights.forEach((links, i) => {
        for (const [a, w] of links) {
          const step = (w * 1.15) / (a.mass + 3);
          if (!a.axis) xyz[i][0] += step * Math.sign(points[i][0]) * a.dx;
          xyz[i][2] += step * a.dz;
        }
      });
    }
  }
  return xyz;
}
let renderer,
  mode = 0,
  fitted;
const camera = new T.OrthographicCamera(-256, 256, 256, -256, 1, 2000);
function stroke(v, rows, color, dashed = false) {
  const ctx = v.ctx;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.4;
  ctx.setLineDash(dashed ? [7, 5] : []);
  ctx.beginPath();
  for (let k = 0; k < 2; k++) {
    let start = true;
    for (let y = 0; y <= v.limit[k]; y++) {
      const x = rows === v.ref ? rows[y][k] : rows[y][k]?.x;
      if (!Number.isFinite(x)) {
        start = true;
        continue;
      }
      ctx[start ? "moveTo" : "lineTo"](mid + x, top + y);
      start = false;
    }
  }
  ctx.stroke();
}
// Optional view-dependent texture coordinates, never applied to geometry.
// The drawing keeps both eyes facing the viewer longer than rigid projection.
const yaw = { value: new T.Vector2() };
function turnPaint(v) {
  yaw.value.set(
    $("turn").checked && !$("holdout").checked ? -2 * v.s * Math.max(0, v.c) : 0,
    $("turn").checked && !$("holdout").checked ? v.s * (1 - Math.abs(v.c)) ** 3 : 0
  );
}
const referencePaint = { value: 1 };
let eyeTargets;
let inspectRim;
function preparePaint(map, skinMap) {
  for (const p of parts) {
    if (!p.skin) continue;
    const geo = p.mesh.geometry;
    const colors = [];
    p.paintUV = p.uv.clone();
    for (let i = 0; i < p.uv.count; i++) {
      const y = study.xyz[p.offset + i][1];
      const light = T.MathUtils.clamp((y - 355) / 45, 0, 1);
      const tone = new T.Color(
        p.neck ? "#f6cdbf" : p.scalp ? "#ffede8" : p.face ? "#ffffff" : "#ffdbd0"
      );
      tone.multiplyScalar(1 - 0.06 * light);
      colors.push(...tone.toArray());
    }
    geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
    const ear = !p.face && !p.scalp && !p.neck;
    p.paint = new T.MeshBasicMaterial({
      map: p.face ? map : ear ? p.mat.map : null,
      side: T.DoubleSide,
      vertexColors: !ear,
    });
    p.paint.customProgramCacheKey = () => (p.face ? "face" : "skin");
    p.paint.onBeforeCompile = (s) => {
      if (p.face) {
        s.uniforms.yaw = yaw;
        s.uniforms.referencePaint = referencePaint;
        if (s.defines?.SPHERICAL_EYE) {
          s.vertexShader =
            "attribute float toRim; varying float interior;\n" +
            s.vertexShader.replace(
              "#include <begin_vertex>",
              "#include <begin_vertex>\ninterior=toRim;"
            );
          s.fragmentShader = "varying float interior;\n" + s.fragmentShader;
        }
        s.fragmentShader =
          "uniform vec2 yaw; uniform float referencePaint;\n" +
          s.fragmentShader.replace(
            "#include <map_fragment>",
            `
    vec2 loc=vMapUv*512.-vec2(256.,0.);
    float eye=smoothstep(115.,166.,loc.y)*(1.-smoothstep(292.,296.,loc.y));
    float nearEye=smoothstep(-30.,30.,loc.x*yaw.x);
    float edge=smoothstep(mix(51.,101.,nearEye),mix(140.,156.,nearEye),abs(loc.x));
    float shift=yaw.x*mix(31.,26.,nearEye)*(1.-edge*.83)+yaw.y*7.;
    #ifdef SPHERICAL_EYE
    // Keep the eyelids fixed. Fade the optional gaze bias out before the rim.
    shift=(yaw.x*10.+yaw.y*3.)*smoothstep(.03,.91,interior);
    #endif
    vec2 coord=vMapUv+vec2(-shift,5.*(1.-referencePaint))/512.;
    // Fade samples outside the eye instead of bending the lower iris toward the nose.
    coord.y=min(coord.y,296./512.);
    vec4 paint=mix(texture2D(map,vMapUv),texture2D(map,coord),eye);
    // Lift blue midtones without brightening the ink or the blush.
    float iris=smoothstep(.07,.33,paint.b-paint.r)*eye;
    paint.rgb=mix(paint.rgb,min(vec3(1.),paint.rgb*vec3(1.05,1.22,1.4)),iris*(1.-referencePaint));
    diffuseColor*=paint;
  `
          );
      }
      s.vertexShader =
        "varying vec3 shadeNormal;\n" +
        s.vertexShader.replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\nshadeNormal=normalMatrix*normal;"
        );
      s.fragmentShader =
        "varying vec3 shadeNormal;\n" +
        s.fragmentShader.replace(
          "#include <color_fragment>",
          `
 #include <color_fragment>
 vec3 n=normalize(shadeNormal);
 float grazing=1.-smoothstep(.0,.55,abs(n.z));
 float shadow=smoothstep(.14,.81,-n.y);
 diffuseColor.rgb*=mix(vec3(1.),vec3(.94,.77,.75),clamp(.72*grazing+.47*shadow,0.,1.));
 `
        );
    };
    if (p.face) {
      p.closed = paintedIndex(geo, points, p.offset);
      p.lids = p.paint.clone();
      p.lids.map = skinMap;
      p.cap = p.paint.clone();
      for (const material of [p.lids, p.cap]) {
        material.defines = { ...material.defines, SPHERICAL_EYE: 1 };
        material.onBeforeCompile = p.paint.onBeforeCompile;
        material.customProgramCacheKey = () => "eye-cap";
      }
    }
  }
}
const net = clay.clone();
net.onBeforeCompile = (s) => {
  s.vertexShader =
    "varying vec2 checkUV;\n" +
    s.vertexShader.replace(
      "#include <begin_vertex>",
      "#include <begin_vertex>\ncheckUV=uv*512.-vec2(256.,0.);"
    );
  s.fragmentShader =
    "varying vec2 checkUV;\n" +
    s.fragmentShader.replace(
      "#include <color_fragment>",
      `
 #include <color_fragment>
 vec2 p=vec2(abs(checkUV.x)-75.,checkUV.y-251.);
 vec2 d=abs(fract(p/10.+.5)-.5)*10./max(fwidth(p),vec2(.01));
 float line=1.-smoothstep(.4,1.3,min(d.x,d.y));

 diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.02,.45,.58),line);
 `
    );
};
let head, patch, patchEdges;
function faceIndex(i) {
  return i < head.uv.count ? i + head.offset : points.length + i - head.uv.count;
}
function buildPatch() {
  head = parts.find((p) => p.face);
  head.original = head.mesh.geometry;
  patch = eyeSurface(head, points);

  patchEdges = edges.filter(([i]) => i < head.offset || i >= head.offset + head.uv.count);
  const idx = patch.geo.index.array,
    seen = new Set();
  for (let i = 0; i < idx.length; i++) {
    const a = idx[i],
      b = idx[i % 3 === 2 ? i - 2 : i + 1],
      key = Math.min(a, b) * 65536 + Math.max(a, b);
    if (!seen.has(key)) patchEdges.push([faceIndex(a), faceIndex(b)]);
    seen.add(key);
  }
}
let refreshHair = () => {},
  currentSkull;
async function startHair(base) {
  const { sin, cos, PI } = Math;
  const sheet = new Image();
  sheet.src = "sheet.jpg";
  const six = new Image();
  six.src = "gene/study/whale-hair-six.png";
  const atlas = new Image();
  atlas.src = "gene/study/locks.png";
  const straight = new Image();
  straight.src = "gene/study/locks-flat.png";
  await Promise.all([sheet.decode(), six.decode(), atlas.decode(), straight.decode()]);
  const flat = flatAtlas(straight);
  const { root, groups, resize, conform } = hairStudy(sheet);
  const applyCards = hairCards(six, groups);
  const split = splitHair(atlas, groups);
  const ribbons = ribbonHair(groups);
  const fork = forkEnds(ribbons.cards);
  const palette = hairPalette(groups, flat.material);
  const facePass = new T.FramebufferTexture(renderer.domElement.width, renderer.domElement.height);
  const strands = strandStudy(
    { six, sheet },
    groups,
    ribbons,
    () => parts.filter((p) => p.skin).map((p) => p.mesh),
    preview,
    captureHair
  );
  let body,
    field,
    outfitReady = false;
  async function loadOutfit() {
    const { scene: original } = await new GLTFLoader().loadAsync("astra.glb");
    const parts = [];
    original.traverse((m) => {
      if (m.isMesh) parts.push(m);
    });
    const { presetBody } = await import("./gene/study/preset-body.js");
    const model = presetBody(base, parts, sheet);
    model.traverse((m) => {
      m.layers.set(1);
      if (m.isMesh) m.userData.paint = m.material;
    });
    $("bodyInfo").textContent = "VRoid 微调素体 · 鲸蓝原稿服装";
    const scale = 2.28;
    model.scale.setScalar(scale / 0.002);
    model.position.y = 226 - (1094 - 87) * scale;
    body = model;
    root.add(model);
    field = outfitDepth(model);
  }
  const shots = {
    detail: [465, 180],
    head: [780, 185],
    hair: [1350, 475],
    bust: [1620, 610],
    full: [2700, 1080],
    hands: [270, 1112],
    legs: [1060, 1830],
  };
  const query = new URLSearchParams(location.search);
  const requested = query.get("shot");
  let shot = Object.hasOwn(shots, requested) ? requested : "hair";
  let revision = 0;
  const cam = new T.OrthographicCamera(-1, 1, 1, -1, 1, 4000);
  const hairClay = new T.MeshStandardMaterial({
    color: 0xaaaec2,
    side: T.DoubleSide,
    roughness: 0.87,
  });
  const box = $("hairCanvas"),
    ctx = box.getContext("2d");
  scene.add(root);
  root.visible = false;
  root.traverse((o) => o.layers.set(1));
  cam.layers.set(1);
  const fill = new T.HemisphereLight(0xffffff, 0xe1e2ff, 2.5);
  const key = new T.DirectionalLight(0xffffff, 1.35);
  key.position.set(-3, 6, 3);
  root.add(fill, key);
  fill.layers.set(1);
  key.layers.set(1);
  let session,
    job,
    rounds = [];
  function choose(i) {
    strands.reset();
    const result = rounds[i];
    session.locks.forEach(({ mesh }, l) => {
      const g = mesh.geometry,
        p = g.attributes.position;
      p.array.set(result.p.subarray(l * p.array.length, (l + 1) * p.array.length));
      p.needsUpdate = true;
      g.computeVertexNormals();
      g.computeBoundingSphere();
    });
    $("gpuMask").getContext("2d").putImageData(result.mask, 0, 0);
    $("gpuDetail").textContent =
      "逐视角 IoU · " + result.iou.map((v) => (v * 100).toFixed(1) + "%").join(" / ");
    Array.from($("gpuRounds").children).forEach((el, k) => el.classList.toggle("active", k === i));
    preview();
  }
  function resetGPU(next) {
    job = null;
    session = next;
    rounds = [];
    $("gpuRounds").replaceChildren();
    $("gpuResults").hidden = true;
    $("gpuRun").textContent = "刘海 GPU 弹性拟合 · 两组各 3 轮";
    $("gpuStatus").textContent = "";
  }
  $("gpuRun").onclick = async () => {
    if (job) {
      job = null;
      $("gpuRun").textContent = "重新拟合 · 两组各 3 轮";
      strands.connect(session, false);
      $("gpuStatus").textContent = "已停止";
      return;
    }
    if (!session) return;
    strands.reset();
    strands.connect(session, true);
    if (rounds.length) choose(0);
    resetGPU(session);
    const token = (job = {});
    $("gpuRun").textContent = "停止拟合";
    $("gpuStatus").textContent = "准备五视角遮罩…";
    try {
      const { solve } = await import("./gene/study/fringe-elastic.js");
      if (job !== token) return;
      const canvas = $("gpuMask");
      for (const splitTips of [false, true]) {
        if (splitTips) choose(0);
        const label = splitTips ? "分束" : "轮廓";
        await solve(
          session,
          canvas,
          (i, v, device) => {
            if (splitTips && i === 0) return;
            const index = rounds.length;
            $("gpuResults").hidden = false;
            $("gpuStatus").title = device;
            $("gpuStatus").textContent = label + " · 第 " + Math.min(3, i + 1) + " 轮…";
            const button = document.createElement("button");
            button.textContent =
              (i ? label + " " + i : "基线") + " " + (100 * v.mean).toFixed(2) + "%";
            button.onclick = () => choose(index);
            $("gpuRounds").append(button);
            rounds.push({
              ...v,
              mask: canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height),
            });
            choose(index);
          },
          () => job === token,
          splitTips
        );
        if (job !== token) return;
      }
      choose(rounds.reduce((best, v, k) => (v.mean > rounds[best].mean ? k : best), 0));
      $("gpuStatus").textContent = "3,648 次试算 · 已选最高 IoU";
    } catch (e) {
      if (job === token) $("gpuStatus").textContent = e.message;
      console.error(e);
    } finally {
      if (job === token) {
        job = null;
        strands.connect(session, false);
        $("gpuRun").textContent = "重新拟合 · 两组各 3 轮";
      }
    }
  };
  // The critic needs the complete hair, independent of the current solo
  // view, camera, clay preview, diagnostic colours and intersection dots.
  let capturing = false;
  function captureHair(index) {
    const old = shot,
      angle = $("hairAngle").value;
    try {
      capturing = true;
      shot = index === 6 ? "hair" : "head";
      $("hairAngle").value = [0, 45, 90, -45, -90, 180, 180][index];
      preview();
      const extra = index === 6 ? Math.max(0, +$("hairLength").value - 100) * 7 : 0;
      const [size, center] = shots[shot];
      return { box, size: size + extra, center: center + extra / 2 };
    } finally {
      capturing = false;
      shot = old;
      $("hairAngle").value = angle;
    }
  }
  function preview() {
    const active = mode === 1 || mode === 4;
    $("hairPanel").hidden = !active;
    if (!capturing && (!active || !$("hairPanel").open)) return;
    const deg = Number($("hairAngle").value),
      a = (deg * PI) / 180;
    $("hairDegrees").value = deg + "°";

    for (const b of document.querySelectorAll("[data-shot]"))
      b.classList.toggle("active", b.dataset.shot === shot);
    for (const b of document.querySelectorAll("#hairPanel [data-yaw]"))
      b.classList.toggle(
        "active",
        deg === +b.dataset.yaw || (deg === -180 && b.dataset.yaw === "180")
      );
    const maxExtra = Math.max(0, +$("hairLength").value - 100) * 7;
    const [size, center] =
      shot === "hair" ? [shots.hair[0] + maxExtra, shots.hair[1] + maxExtra / 2] : shots[shot];
    const y = 226 - center;
    cam.left = cam.bottom = -size / 2;
    cam.right = cam.top = size / 2;
    if (shot === "hands") {
      // Frame the near hand on either side of the turntable.
      const x = (sin(a) < 0 ? -408 : 408) * cos(a) - 16 * sin(a);
      cam.left += x;
      cam.right += x;
    }
    cam.position.set(1500 * sin(a), y, 1500 * cos(a));
    // Keep the relief readable when inspecting the back of the clay model.
    key.position.set(4 * sin(a) - 3 * cos(a), 5, 4 * cos(a) + 3 * sin(a));
    fill.intensity = mode === 1 ? 1.15 : 2.5;
    key.intensity = mode === 1 ? 2.35 : 1.35;
    cam.lookAt(0, y, 0);
    cam.updateProjectionMatrix();
    const length = +$("hairLength").value / 100;
    $("hairValue").value = Math.round(length * 100) + "%";
    for (const [id, g] of Object.entries(groups)) {
      g.visible = capturing || $(id).checked;
    }
    const dressed = body && (capturing || $("outfit").checked);
    if (body) body.visible = !!dressed;
    groups.stand.visible = !capturing && !dressed && $("stand").checked;
    $("stand").disabled = !!dressed;
    const radial = $("hairMethod").value === "radial";
    $("ribbons").parentElement.hidden = radial;
    $("coilControls").hidden = !radial;
    const radius = +$("coilRadius").value / 100;
    $("radiusValue").value = Math.round(radius * 100) + "%";
    $("jointRear").parentElement.hidden =
      $("fitPieces").parentElement.hidden =
      $("bendDirections").parentElement.hidden =
      $("strandSeparation").parentElement.hidden =
        !radial;
    $("alignHair").parentElement.hidden = radial;
    $("fork").closest(".row").hidden = radial;
    const enabled = radial || $("ribbons").checked,
      twist = enabled ? +$("twist").value / 100 : 0,
      turns = +$("turns").value;
    $("insetValue").value = $("templeInset").value;
    $("leafValue").value = $("leafDepth").value + "%";
    $("twistValue").value = "扭转强度 " + Math.round(twist * 100) + "%";
    $("turnValue").value = turns.toFixed(1);
    $("twist").disabled = $("turns").disabled = !enabled;
    strands.prepare(
      [
        revision,
        length,
        $("alignHair").checked,
        twist,
        turns,
        radius,
        enabled,
        $("hairMethod").value,
        $("hairBend").value,
        $("bendDirections").value,
        $("hairGap").value,
        $("templeInset").value,
        $("leafDepth").value,
        $("subdivide").checked,
        $("searchFringe").checked,
        $("jointRear").checked,
      ].join()
    );
    flat.restore();
    resize(length, $("alignHair").checked);
    ribbons(
      enabled,
      radial ? 0 : twist,
      radial ? 0 : turns,
      length,
      $("alignHair").checked,
      radial
    );
    conform(currentSkull, radial);
    // Retain clearance under the narrower sweep at both temples.
    if (radial) groups.crown.scale.x *= 0.94;
    const method = radial ? "split" : $("hairMethod").value;
    $("hairBend").disabled = method === "flat" || method === "solid";
    $("bendValue").value = $("hairBend").disabled ? "—" : $("hairBend").value + "%";
    const bend = +$("hairBend").value / 100;
    applyCards(method, bend);
    $("hairGap").disabled = method !== "split";
    $("gapValue").value = method === "split" ? $("hairGap").value + " px" : "—";
    $("fringeLeaves").hidden = radial || method !== "split";
    const next = split(
      method === "split",
      head.mesh,
      bend,
      +$("hairGap").value,
      revision,
      ["leftLock", "centerLock", "rightLock"].map((id) => radial || $(id).checked),
      !radial && $("searchFringe").checked,
      twist,
      turns,
      !radial && enabled,
      radial,
      $("straightUV").checked
    );
    if (next !== session) resetGPU(next);
    strands.connect(
      enabled && method === "split" ? next : null,
      job || !outfitReady,
      radial
        ? {
            length,
            twist,
            turns,
            radius,
            joint: $("jointRear").checked,
            bend,
            field,
            inset: +$("templeInset").value,
            thickness: +$("leafDepth").value / 100,
            subdivide: $("subdivide").checked,
            directions: +$("bendDirections").value,
            gap: +$("hairGap").value,
          }
        : null
    );
    const fringe = next?.baseline;
    $("fringeScore").textContent = fringe
      ? "扭转前 · 中央三片轮廓采样平均偏差 " +
        fringe.before.toFixed(1) +
        " → " +
        fringe.after.toFixed(1) +
        " px · " +
        fringe.trials +
        " 次试算"
      : "使用原贴额曲线";
    $("fork").disabled = !enabled;
    $("forkValue").value = $("fork").value + "%";
    fork(enabled, radial ? 0 : +$("fork").value / 100);
    $("flatAtlas").disabled = !$("straightUV").checked;
    if (radial && $("straightUV").checked && $("flatAtlas").checked)
      flat.apply([...next.pieces, ...ribbons.radialCards]);
    const atlasOn = radial && $("straightUV").checked && $("flatAtlas").checked && mode !== 1;
    const showVeil = atlasOn && mode === 4;
    $("veilStrength").disabled = !showVeil;
    $("fiberLight").disabled = !atlasOn;
    $("veilValue").value = showVeil ? $("veilStrength").value + "%" : "—";
    $("fiberValue").value = atlasOn ? $("fiberLight").value + "%" : "—";
    const transmission = showVeil
      ? (+$("veilStrength").value / 100) * T.MathUtils.smoothstep(cos(a), -0.08, 0.52)
      : 0;
    palette(
      $("matchHair").checked,
      atlasOn ? +$("fiberLight").value / 100 : 0,
      transmission,
      facePass
    );
    root.traverse((o) => {
      if (o.isMesh) o.material = !capturing && mode === 1 ? hairClay : o.userData.paint;
    });
    const focus = !capturing && strands.inspect();
    if (focus) {
      // Crop the actual isolated mesh around the free coil. Its axis
      // stays centred as the turntable moves, without re-running the fit.
      const x = focus.x * cos(a) - focus.z * sin(a),
        y = focus.y - cam.position.y;
      cam.left = x - focus.size;
      cam.right = x + focus.size;
      cam.top = y + focus.size;
      cam.bottom = y - focus.size;
      cam.updateProjectionMatrix();
      if (body) body.visible = false;
      groups.stand.visible = false;
    }
    const bg = scene.background,
      planes = renderer.clippingPlanes;
    try {
      scene.background = null;
      if (mode === 4) turnPaint({ s: -sin(a), c: cos(a) });
      cam.layers.set(focus ? 31 : 0);
      renderer.render(scene, cam);
      if (transmission > 0) renderer.copyFramebufferToTexture(facePass);
      renderer.autoClear = false;
      renderer.clippingPlanes = [];
      root.visible = true;
      strands.display(capturing);
      cam.layers.set(1);
      renderer.render(scene, cam);
      ctx.fillStyle = "#f1f5fc";
      ctx.fillRect(0, 0, 1024, 1024);
      ctx.drawImage(renderer.domElement, 0, 0);
      if (!capturing) strands.mark(ctx, cam);
    } finally {
      strands.restore();
      root.visible = false;
      renderer.autoClear = true;
      renderer.clippingPlanes = planes;
      scene.background = bg;
    }
    if (capturing) return;
    const ref = $("hairRef").getContext("2d");
    const angles = [0, 45, 90, -45, -90, 180];
    const distance = (angle) => 1 - cos(((deg - angle) * PI) / 180);
    const index = angles.reduce(
      (best, angle, i) => (distance(angle) < distance(angles[best]) ? i : best),
      0
    );
    ref.canvas.dataset.view = index;
    ref.drawImage(six, (index % 3) * 512, Math.floor(index / 3) * 512, 512, 512, 0, 0, 512, 512);
    // Keep the six-view crop for the head. Show the actual lower reference
    // separately on long shots, including the mirrored profile at -90°.
    const tail = $("tailRef"),
      long = ["hair", "bust", "full"].includes(shot);
    tail.hidden = !long;
    const rear = index === 5,
      side = index === 2 || index === 4;
    $("tailInfo").textContent = long
      ? "原三视图 · " +
        (rear ? "背面发尾" : side ? (index === 4 ? "侧面发尾（镜像）" : "侧面发尾") : "正面发尾")
      : "";
    if (long) {
      const lower = tail.getContext("2d");
      lower.save();
      if (index === 4) {
        lower.translate(tail.width, 0);
        lower.scale(-1, 1);
      }
      lower.drawImage(
        sheet,
        (rear ? 1234 : side ? 783 : 300) - 227,
        285,
        454,
        284,
        0,
        0,
        tail.width,
        tail.height
      );
      lower.restore();
    }
    $("hairInfo").textContent = "带发六视图 · " + angles[index] + "° 参考";
  }
  refreshHair = () => {
    revision++;
    preview();
  };
  $("hairPanel").oninput = $("hairPanel").ontoggle = preview;
  $("hairPanel").onclick = (e) => {
    if (e.target.dataset.shot) {
      $("coilFocus").checked = false;
      shot = e.target.dataset.shot;
      preview();
    }
    if (e.target.dataset.yaw !== undefined) {
      if (e.target.closest("#tailViews,#rearAudit")) shot = "hair";
      $("hairAngle").value = e.target.dataset.yaw;
      preview();
    }
  };
  let drag;
  box.onpointerdown = (e) => {
    box.setPointerCapture(e.pointerId);
    drag = [e.clientX, +$("hairAngle").value];
  };
  box.onlostpointercapture = () => (drag = null);
  box.onpointermove = (e) => {
    if (!drag) return;
    $("hairAngle").value =
      ((drag[1] + ((drag[0] - e.clientX) * 360) / box.clientWidth + 1980) % 360) - 180;
    preview();
  };
  if (query.get("rig") === "free" || query.get("elastic") === "1") $("hairMethod").value = "split";
  if (query.get("elastic") === "1") {
    $("twist").value = 100;
    $("turns").value = 1.4;
  }
  if (query.has("yaw") && Number.isFinite(+query.get("yaw")))
    $("hairAngle").value = query.get("yaw");
  $("showCuts").checked = query.get("cuts") === "1";
  $("strandHold").checked = query.get("holdStrands") === "1";
  $("jointRear").checked = query.get("joint") !== "0";
  $("fitPieces").checked = query.get("pieces") !== "0";
  $("zones").checked = query.get("zones") === "1";
  $("sideProfile").checked = query.get("profile") === "1";
  $("fringeOnly").checked = query.get("fringe") === "1";
  preview();
  const layer = query.get("layer");
  if (
    !$("fringeOnly").checked &&
    Array.from($("layerSelect").options).some((o) => o.value === layer)
  ) {
    $("layerSelect").value = layer;
    preview();
  }
  const lock = query.get("lock");
  if (
    lock !== null &&
    $("layerSelect").value === "all" &&
    !$("fringeOnly").checked &&
    $("hairMethod").value === "radial" &&
    Array.from($("lockSelect").options).some((o) => o.value === lock && o.value !== "all")
  ) {
    $("lockSelect").value = lock;
    $("solo").checked = true;
    $("coilFocus").checked = query.get("curl") === "1";
    preview();
  }
  $("reset").addEventListener("click", () => {
    shot = "hair";
    preview();
  });
  await loadOutfit().catch((e) => {
    $("bodyInfo").textContent = "素体或服装加载失败";
    console.error(e);
  });
  outfitReady = true;
  strands.reset();
  preview();
  if (query.get("elastic") === "1") {
    await $("gpuRun").onclick();
    if (rounds.length !== 7) return;
  }
  if (query.get("critic") === "local") $("criticModel").value = "local";
  if (query.get("curls") === "1") $("strandCurls").click();
  else if (query.get("vision") === "1") $("strandVision").click();
  else if (query.get("auto") === "1") $("strandAuto").click();
  else if (query.get("strands") === "1") $("strandRun").click();
}
function inspect() {
  const open = $("inspect").checked && (mode === 1 || mode === 4);
  $("preview").hidden = !open;
  $("angle").disabled = $("crop").disabled = !open;
  $("degrees").value = $("angle").value + "°";
  const angle = Number($("angle").value);
  const oblique = views.find((v) => v.estimate === angle);
  const ref = oblique || views.find((v) => v.angle === angle);
  $("refNote").textContent = oblique
    ? "估算角度 · 对照" + ref.name + "设定图"
    : ref
      ? "可叠加" + ref.name + "设定图"
      : "该角度无参考图";
  $("overlay").disabled = !open || !ref;
  $("quick").hidden = !open;
  if (!open) return;
  const a = T.MathUtils.degToRad(Number($("angle").value)),
    v = { s: -Math.sin(a), c: Math.cos(a) };
  if (mode === 4) turnPaint(v);
  camera.position.set(-800 * v.s, 0, 800 * v.c);
  camera.lookAt(0, 0, 0);
  renderer.render(scene, camera);
  const ctx = $("preview").getContext("2d");
  const crop = $("crop").checked;
  ctx.canvas.classList.toggle("crop", crop);
  const height = crop ? 360 : 880;
  if (ctx.canvas.height !== height) ctx.canvas.height = height;
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, 880, height);
  if (crop) ctx.drawImage(renderer.domElement, 72, 380, 880, 360, 0, 0, 880, 360);
  else ctx.drawImage(renderer.domElement, 0, 0, 880, 880);
  if (ref && $("overlay").checked) {
    ctx.save();
    ctx.globalAlpha = 0.42;
    if (crop) ctx.drawImage(ref.bg, 36, 190, 440, 180, 0, 0, 880, 360);
    else ctx.drawImage(ref.bg, 0, 0, 880, 880);
    ctx.restore();
  }
}
const tuningIds = ["mouth", "chin", "depth", "round"];
function readTuning(reset = false) {
  return Object.fromEntries(
    tuningIds.map((id) => {
      if (reset) $(id).value = $(id).defaultValue;
      return [id, Number($(id).value)];
    })
  );
}
function updateTuning() {
  const draft = readTuning();
  const signed = (n) => (n > 0 ? "+" : "") + n;
  for (const id of ["mouth", "chin"])
    $(id + "Out").value = draft[id] ? signed(draft[id]) + "%" : "自适应";
  $("depthOut").value = signed(draft.depth) + " px";
  $("roundOut").value = draft.round + "%";
  const pause = $("holdout").checked
    ? "留出验证期间暂停"
    : !$("fair").checked
      ? "请开启脸颊与下巴修正"
      : !$("balance").checked
        ? "请开启下脸深度修正"
        : "";
  $("tuning").disabled = Boolean(pause);
  $("fitState").textContent =
    pause ||
    (tuningIds.some((id) => draft[id] !== study.settings[id])
      ? "参数已改动，等待重新拟合"
      : Number($("mix").value) === 0
        ? "已拟合，形变为 0%"
        : "已拟合");
}
// The ear hides the external silhouette of the cheek. Trace the *inner*
// ink line separately in the registered front cell (left/right radii).
const cheekMarks = [
  [260, 139, 138],
  [270, 134, 132],
  [280, 130, 128],
  [290, 125, 123],
  [300, 120, 119],
  [310, 116, 115],
  [320, 112, 111],
  [330, 107, 106],
  [340, 101, 100],
  [350, 93, 93],
];
const cheekTarget = sequence(H).map((y) => {
  const k = cheekMarks.findIndex(([h]) => h >= y);
  if (k < 0 || y < cheekMarks[0][0]) return [null, null];
  const a = cheekMarks[Math.max(0, k - 1)],
    b = cheekMarks[k];
  return [-1, 1].map((sign, i) => ({
    x: sign * T.MathUtils.lerp(a[i + 1], b[i + 1], (y - a[0]) / (b[0] - a[0] || 1)),
  }));
});
let cheekEdges;
function cheekOutline(vertices) {
  cheekEdges ??= coarseEdges.filter(([i]) => i >= head.offset && i < head.offset + head.uv.count);
  return outline(vertices, views[0], cheekEdges);
}
function fitCheeks(vertices, strength) {
  const rows = cheekOutline(vertices);
  const ease = T.MathUtils.smoothstep;
  // Symmetric, smoothed width residual. Extend through the temple and
  // fade out below the jaw; never use the ear rim as a cheek landmark.
  const shifts = sequence(H).map((y) => {
    if (y < 202 || y > 362) return 0;
    let sum = 0,
      n = 0;
    const center = T.MathUtils.clamp(y, 260, 350);
    for (let h = Math.max(260, center - 9); h <= Math.min(350, center + 9); h++) {
      const [l, r] = rows[h],
        [a, b] = cheekTarget[h];
      if (!l || !r) continue;
      sum += (r.x - l.x - b.x + a.x) / 2;
      n++;
    }
    return (sum / Math.max(1, n)) * ease(y, 218, 279) * (1 - ease(y, 340, 362));
  });
  return vertices.map(([x, y, z], i) => {
    const Z = points[i][2];
    const d = shifts[Math.round(y)];
    if (!d) return vertices[i];
    // The ear root shares positions with the face. Use a continuous field
    // through that seam, leaving the back of the skull and eye sockets fixed.
    const rim = T.MathUtils.lerp(130, 100, ease(y, 265, 345));
    const blend = ease(Z, -18, 6) * (1 - ease(Z, 80, 108)) * ease(Math.abs(x), rim - 24, rim);
    const root = ease(Math.abs(x), 94, 118);

    return [x - Math.sign(x) * d * blend * Math.max(root, ease(Z, 10, 44)) * strength, y, z];
  });
}
function reportCheeks(rows) {
  let sum = 0,
    n = 0;
  for (let y = 0; y < H; y++)
    for (let k = 0; k < 2; k++) {
      const a = rows[y][k],
        b = cheekTarget[y][k];
      if (a && b) {
        sum += Math.abs(a.x - b.x);
        n++;
      }
    }
  $("cheekError").textContent = "正面耳前脸线平均偏差 " + (sum / n).toFixed(2) + " px";
}
function draw() {
  updateTuning();
  const activePolicy = $("fair").checked && !$("holdout").checked;
  $("balance").disabled = !activePolicy;
  const current = !$("fair").checked
    ? study.prior
    : activePolicy && $("balance").checked
      ? study
      : study.legacy;
  const strength = Number($("cheekAmount").value) / 100;
  $("cheekAmount").disabled = !$("cheeks").checked;
  $("cheekValue").value = $("cheekAmount").value + "%";
  const inset = Number($("inset").value);
  $("insetValue").value = inset + " px";
  $("inset").disabled = !$("skull").checked;
  const fit = $("skull").checked
    ? skullFit($("holdout").checked ? views.filter((v) => Math.abs(v.angle) !== 45) : views, inset)
    : null;
  const shape = (v) => dome($("cheeks").checked ? fitCheeks(v, strength) : v, fit);
  let mapped = shape(current.xyz);
  const painted = mode === 4;
  $("net").disabled = mode !== 1 || !$("surface").checked;
  const active = $("surface").checked && mode !== 2 && mode !== 3;
  $("fitEyes").disabled = !active || !eyeTargets || !$("features").checked;
  if (!$("fitEyes").disabled && $("fitEyes").checked) mapped = patch.fit(mapped, eyeTargets);
  const radius = Number($("radius").value);
  $("radius").disabled = !active;
  $("radiusValue").value = radius;
  if (painted && !active) {
    const p = parts.find((p) => p.face);
    for (let i = 0; i < p.uv.count; i++) {
      const [x, y] = mapped[p.offset + i];
      p.paintUV.setXY(i, 0.5 + x / 512, y / 512);
    }
    p.paintUV.needsUpdate = true;
  }
  fitted = $("features").checked ? mapped : shape(current.base);
  const t = Number($("mix").value) / 100;
  $("value").textContent = Math.round(t * 100) + "%";
  const xyz = points.map((p, i) => p.map((x, k) => T.MathUtils.lerp(x, fitted[i][k], t)));
  const section = () => {
    if (!$("sections").open) return;
    const old = $("features").checked ? study.legacy.xyz : study.legacy.base;
    const baseline = points.map((p, i) => p.map((x, k) => T.MathUtils.lerp(x, old[i][k], t)));
    plotSection(xyz, baseline, current === study ? study.policy : null);
  };
  $("sections").ontoggle = $("slice").oninput = section;
  section();
  if (active) {
    const face = patch.update(xyz, mapped, radius);
    for (let i = 0; i < face.length; i++) xyz[faceIndex(i)] = face[i];
  }
  if ($("atlasPanel").open) inspectRim(active);
  if (mode === 1 || mode === 2 || painted) {
    for (const p of parts) {
      const { mesh, offset, mat, skin } = p;
      if (p.face) mesh.geometry = active ? patch.geo : head.original;
      if (p.face && !active) {
        mesh.geometry.setIndex(painted ? p.closed : p.index);
        mesh.geometry.setAttribute("uv", painted ? p.paintUV : p.uv);
      }
      mesh.visible = skin || (!active && !painted && mat.name.includes("EyeWhite")) || mode === 2;
      mesh.material = painted && skin ? p.paint : mode === 1 ? clay : mat;
      if (p.face && active) {
        if (painted) mesh.material = [p.lids, p.cap];
        if (mode === 1 && $("net").checked) mesh.material = [clay, net];
        continue;
      }
      const attr = mesh.geometry.attributes.position;
      for (let i = 0; i < attr.count; i++) {
        const [x, y, z] = xyz[offset + i];
        attr.setXYZ(i, x, mid - top - y, z);
      }
      attr.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
    }
    smoothSeams();
  }
  $("grid").classList.toggle("pair", painted && $("pair").checked);
  const cheeks = cheekOutline(xyz);
  reportCheeks(cheeks);
  const errors = [],
    irisErrors = [];
  let over = 0;
  let beforeCount = 0,
    before = 0,
    after = 0,
    count = 0;
  for (const v of views) {
    const rows = outline(xyz, v, active ? patchEdges : edges),
      score = residuals(rows, v, (_, d) => errors.push(Math.abs(d)));
    for (let y = 4; y <= 220; y++) {
      const [a, b] = rows[y];
      if (a && b) over = Math.max(over, v.ref[y][0] - a.x, b.x - v.ref[y][1]);
    }
    beforeCount += v.initial.n;
    before += v.initial.sum;
    after += score.sum;
    count += score.n;
    v.score.textContent =
      ($("holdout").checked && Math.abs(v.angle) === 45 ? "留出 · " : "") +
      v.initial.mean.toFixed(2) +
      " → " +
      score.mean.toFixed(2) +
      " px";
    const ctx = v.ctx;
    const pair = $("pair").checked && painted;
    if (ctx.canvas.width !== (pair ? 1024 : 512)) ctx.canvas.width = pair ? 1024 : 512;
    if (mode === 0 || mode === 3) ctx.drawImage(v.bg, 0, 0);
    else {
      if (painted) turnPaint(v);
      camera.position.set(-800 * v.s, 0, 800 * v.c);
      camera.lookAt(0, 0, 0);
      scene.background = painted ? null : new T.Color(0xf1f5fc);
      renderer.render(scene, camera);
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, 512, 512);
      ctx.save();
      if (painted)
        ctx.filter =
          "drop-shadow(1px 0 0 #833938) drop-shadow(-1px 0 0 #833938) drop-shadow(0 1px 0 #833938) drop-shadow(0 -1px 0 #833938)";
      ctx.drawImage(renderer.domElement, 0, 0, 512, 512);
      ctx.restore();
      if (painted) {
        const dist = irisOffsets(v);
        if (dist.length) {
          irisErrors.push(...dist);
          v.score.textContent =
            ($("holdout").checked && Math.abs(v.angle) === 45 ? "留出 · " : "") +
            "虹膜偏差 " +
            dist.map((x) => (x === null ? "—" : x.toFixed(1))).join(" / ") +
            " px";
        }
      }
      if (painted && +$("blend").value) {
        ctx.globalAlpha = +$("blend").value / 100;
        ctx.drawImage(v.bg, 0, 0);
        ctx.globalAlpha = 1;
      }
    }
    if (pair) ctx.drawImage(v.bg, 512, 0);
    if (mode !== 3) {
      if ($("base").checked) stroke(v, v.base, "#e58921", true);
      if ($("target").checked) stroke(v, v.ref, "#9849dc");
      if (mode === 0) stroke(v, rows, "#008d91");
      if (v.angle === 0 && $("target").checked) {
        stroke(v, cheekTarget, "#9849dc");
        stroke(
          v,
          cheeks.map((r, y) => (cheekTarget[y][0] ? r : [null, null])),
          "#008d91",
          true
        );
      }
    }
  }
  $("over").textContent = "六视图颅顶最大越界 " + over.toFixed(2) + " px";
  $("irisMetric").textContent =
    painted && irisErrors.length === 8 && irisErrors.every(Number.isFinite)
      ? "虹膜重心平均偏差 " + (irisErrors.reduce((a, b) => a + b, 0) / 8).toFixed(2) + " px"
      : "";
  inspect();
  currentSkull = fit;
  refreshHair();
  errors.sort((a, b) => a - b);
  $("tail").textContent =
    "95% 的采样点偏差 ≤ " +
    errors[Math.ceil(errors.length * 0.95) - 1].toFixed(2) +
    " px　最大 " +
    errors.at(-1).toFixed(2) +
    " px";
  $("metric").textContent =
    (before / beforeCount).toFixed(2) + " → " + (after / count).toFixed(2) + " px";
}
function select(i) {
  mode = i;
  $("inspect").disabled = i !== 1 && i !== 4;
  $("surface").disabled = i === 2 || i === 3;
  $("net").disabled = i !== 1;
  $("pair").disabled = i !== 4;
  $("frontSource").disabled = i !== 4;
  $("turn").disabled = i !== 4 || $("holdout").checked;
  $("blend").disabled = i !== 4;
  Array.from($("modes").children).forEach((el, j) => el.classList.toggle("active", i === j));
  draw();
}
async function run() {
  const [data] = await Promise.all([
    new GLTFLoader().loadAsync("bases/base-female.vrm"),
    sheet.decode(),
  ]);
  if (sheet.naturalWidth !== 1536 || sheet.naturalHeight !== 1024) throw Error("设定图尺寸不符");
  model(data);
  refineCrown();
  collectSeams();
  for (const v of views) {
    reference(v);
    v.base = outline(points, v, coarseEdges);
    v.initial = residuals(v.base, v);
  }
  function solve(training) {
    const base = fit(training);
    const { xyz } = adapt(base, faceIds, views, training);
    const diagonal = training.filter((v) => Math.abs(v.angle) === 45);
    const widths = sequence(H + 1).map((y) => {
      if (y < 170 || y > 392 || !diagonal.length) return Infinity;
      const samples = diagonal.flatMap((v) =>
        v.ref.slice(y - 3, y + 4).map((r) => (v.angle > 0 ? -r[0] : r[1]))
      );
      return samples.sort((a, b) => a - b)[Math.floor(samples.length / 2)];
    });
    // The centreline alone projects to z / sqrt(2) in either oblique view.
    // Balance that lower bound against the two profiles, without changing camera yaw.
    const chinOffsets = widths.map((width, y) => {
      if (!diagonal.length || y < 370 || y > 392) return 0;
      const profile = (views[4].ref[y][1] - views[2].ref[y][0]) / 2;
      if (!Number.isFinite(profile)) return 0;
      return Math.min(5, Math.max(0, (profile - Math.SQRT2 * width) / 5));
    });
    chinOffsets.fill(chinOffsets[392], 393);
    const skin = parts.find((p) => p.face);
    const s = skin.offset,
      end = s + skin.originalCount;
    function refine(a) {
      const result = a.slice();
      result.splice(
        s,
        end - s,
        ...refineFace(points.slice(s, end), a.slice(s, end), widths, chinOffsets)
      );
      return result;
    }
    const legacy = { base: refine(base), xyz: refine(xyz) };
    return applyDepth({ legacy, prior: { base, xyz } }, training, readTuning());
  }
  function applyDepth({ legacy, prior }, training, settings) {
    const policy = depthPolicy(training, settings);
    return {
      base: roundJaw(legacy.base, policy, settings),
      xyz: roundJaw(legacy.xyz, policy, settings),
      legacy,
      policy,
      prior,
      settings,
    };
  }
  let full = solve(views);
  function updateEstimates() {
    // Measure an alternative yaw from the drawn centreline. It is a comparison
    // camera only: do not change the six training poses or their metrics.
    const nose = full.xyz[faceIds.get(1618)][2];
    const lip = full.xyz[faceIds.get(1719)][2];
    const tip = Math.max(
      ...Array.from(faceIds.values(), (i) => full.xyz[i])
        .filter((p) => p[1] >= 395)
        .map((p) => p[2])
    );
    for (const [i, xs] of [
      [1, [165, 180, 189]],
      [3, [347, 332, 317]],
    ]) {
      const v = views[i],
        zs = [nose, lip, tip];
      const sine =
        zs.reduce((sum, z, j) => sum + z * (v.x - xs[j]) * v.scale, 0) /
        zs.reduce((sum, z) => sum + z * z, 0);
      v.estimate = Math.round(T.MathUtils.radToDeg(Math.asin(T.MathUtils.clamp(sine, -1, 1))));
      const b = $("estimate" + i);
      b.dataset.angle = v.estimate;
      b.textContent = "估算 " + v.estimate + "°";
    }
  }
  study = full;
  updateEstimates();
  function refit(reset = false) {
    // Always rebuild from the same unweighted surface, even after repeated edits.
    study = full = applyDepth(full, views, readTuning(reset));
    updateEstimates();
  }
  $("controls").oninput = updateTuning;
  $("refit").onclick = () => {
    refit();
    draw();
  };
  $("defaults").onclick = () => {
    refit(true);
    draw();
  };
  const front = frontPaint(views[0].bg, top);
  const switches = Array.from($("layerSwitches").querySelectorAll("input"));
  function compose() {
    front.compose(new Set(switches.filter((el) => el.checked).map((el) => el.value)));
  }
  inspectRim = function (active) {
    const ctx = $("atlasView").getContext("2d");
    ctx.drawImage(front.atlas, 96, 150, 320, 207, 0, 0, 640, 414);
    const enabled = active && eyeTargets;
    $("showRim").disabled = !enabled;
    if (!enabled) {
      $("eyeCoverage").textContent = "请选用六视图正面贴图并启用眼白球面";
      return;
    }
    const uv = patch.geo.attributes.uv;
    const results = patch.loops.map((ids, i) => {
      const ring = ids.map((id) => [uv.getX(id) * 512 - 256, uv.getY(id) * 512]);
      const poly = new Path2D();
      ring.forEach(([x, y]) => poly.lineTo((x + 160) * 2, (y - 150) * 2));
      poly.closePath();
      if ($("showRim").checked) {
        ctx.strokeStyle = "#008677";
        ctx.lineWidth = 2;
        ctx.stroke(poly);
      }
      const { samples } = eyeTargets[i];
      const count = samples.filter(([x, y]) =>
        ctx.isPointInPath(poly, (x + 160) * 2, (y - 150) * 2)
      ).length;
      return ((100 * count) / samples.length).toFixed(1) + "%";
    });
    $("eyeCoverage").textContent = "眼内采样点覆盖率（左 / 右） " + results.join(" / ");
  };
  $("atlasPanel").ontoggle = $("showRim").onchange = draw;
  compose();
  preparePaint(front.map, front.skinMap);
  mode = 4;
  let oldPaint;
  function usePaint(source) {
    const face = parts.find((p) => p.face);
    eyeTargets = source.targets;
    face.paint.map = face.cap.map = source.map;
    face.lids.map = source.skinMap;
    referencePaint.value = source === front ? 1 : 0;
    $("info").textContent =
      source === front
        ? "六视图正面 · 原色分层"
        : source.hd
          ? "三视图 · 4× 虹膜与矢量眼部"
          : "三视图 · 矢量眼部";
  }
  usePaint(front);
  $("layerSwitches").onchange = () => {
    compose();
    draw();
  };
  $("frontSource").onchange = async () => {
    $("error").textContent = "";
    if (!$("frontSource").checked) {
      $("info").textContent = "加载三视图贴图…";
      try {
        oldPaint ??= facePaint();
        const source = await oldPaint;
        if ($("frontSource").checked) return;
        usePaint(source);
      } catch (e) {
        oldPaint = null;
        $("frontSource").checked = true;
        usePaint(front);
        $("error").textContent = "旧版贴图加载失败。" + e.message;
      }
    } else usePaint(front);
    draw();
  };
  let partial;
  $("holdout").onchange = () => {
    if ($("holdout").checked) partial ??= solve(views.filter((v) => Math.abs(v.angle) !== 45));
    $("turn").disabled = mode !== 4 || $("holdout").checked;
    study = $("holdout").checked ? partial : full;
    draw();
  };
  buildPatch();
  renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  renderer.clippingPlanes = [new T.Plane(new T.Vector3(0, 1, 0), 239)];
  renderer.setSize(1024, 1024);
  scene.background = new T.Color(0xf1f5fc);
  const key = new T.DirectionalLight(0xfff5ea, 2);
  key.position.set(-3, 5, 4);
  scene.add(key, new T.HemisphereLight(0xffffff, 0xb9c4da, 1.6));
  Array.from($("modes").children).forEach((el, i) => (el.onclick = () => select(i)));
  for (const id of [
    "base",
    "target",
    "mix",
    "features",
    "blend",
    "turn",
    "pair",
    "surface",
    "fitEyes",
    "net",
    "radius",
    "fair",
    "balance",
    "cheeks",
    "cheekAmount",
    "skull",
    "inset",
  ])
    $(id).oninput = draw;
  $("inspect").onchange = $("crop").onchange = inspect;
  $("overlay").onchange = inspect;
  $("quick").onclick = (e) => {
    const angle = e.target.dataset.angle;
    if (angle !== undefined) {
      $("angle").value = angle;
      if (e.target.id.startsWith("estimate")) $("overlay").checked = true;
      inspect();
    }
  };
  $("angle").oninput = inspect;
  $("reset").onclick = () => {
    $("inspect").checked = $("crop").checked = false;
    $("fair").checked = true;
    $("balance").checked = true;
    $("cheeks").checked = true;
    $("cheekAmount").value = 100;
    $("skull").checked = true;
    $("inset").value = 4;
    $("slice").value = 360;
    $("overlay").checked = false;
    $("angle").value = 0;
    $("holdout").checked = false;
    refit(true);
    $("base").checked = false;
    $("features").checked = true;
    $("blend").value = 0;
    $("turn").checked = false;
    $("surface").checked = true;
    $("fitEyes").checked = true;
    $("radius").value = 200;
    $("net").checked = false;
    $("pair").checked = false;
    $("target").checked = false;
    $("mix").value = 100;
    $("hairMethod").value = "radial";
    $("lockSelect").value = "all";
    $("strandSeparation").value = "0";
    $("layerSelect").value = "all";
    $("bendDirections").value = "1.6";
    for (const el of $("hairPanel").querySelectorAll("input")) {
      if (el.type === "checkbox") el.checked = el.defaultChecked;
      else el.value = el.defaultValue;
    }
    $("frontSource").checked = true;
    $("showRim").checked = true;
    for (const el of switches) el.checked = true;
    compose();
    usePaint(front);
    $("grid").classList.remove("focus");
    for (const el of $("grid").children) el.hidden = false;
    select($("modes").lastElementChild.disabled ? 0 : 4);
  };
  select(mode);
  startHair(data.scene).catch((e) => {
    $("hairInfo").textContent = "发型加载失败，请检查三视图、六视图和拆件贴图。" + e.message;
  });
}
run().catch((e) => {
  $("metric").textContent = "加载失败";
  $("error").textContent = e.message;
  console.error(e);
});
function refineFace(source, raw, diagonals, chinOffsets) {
  const ease = T.MathUtils.smoothstep;
  // Average the deformation, not vertex positions, so the socket and mouth keep their relief.
  const smooth = raw.map(([x, y, z], i) => {
    const [X, Y, Z] = source[i];
    const jaw = ease(Y, 351, 372) * ease(Z, 77, 109);
    const side = ease(Math.abs(X), 52, 98);
    const weight =
      ease(Y, 175, 225) * ease(Z, 15, 48) * Math.max(side * (1 - 0.65 * jaw), jaw * 0.42);
    if (!weight) return [x, y, z];
    const sum = [0, 0, 0];
    let mass = 0;
    for (let j = 0; j < raw.length; j++) {
      const [u, v, w] = source[j];
      const d = (Math.abs(u) - Math.abs(X)) ** 2 + (v - Y) ** 2 + (w - Z) ** 2;
      if (d > 6000) continue;
      const k = Math.exp(-d / 1050);
      mass += k;
      sum[0] += k * (Math.abs(raw[j][0]) - Math.abs(u));
      sum[1] += k * (raw[j][1] - v);
      sum[2] += k * (raw[j][2] - w);
    }
    const t = weight * 0.9;
    return [
      x + t * (X + (Math.sign(X) * ease(Math.abs(X), 0, 25) * sum[0]) / mass - x),
      y + t * (Y + sum[1] / mass - y),
      z + t * (Z + sum[2] / mass - z),
    ];
  });
  return smooth.map(([x, y, z]) => {
    const ax = Math.abs(x);
    const target = diagonals[Math.round(y)] ?? Infinity;
    // Apply the far edge constraint only after fitting the landmarks.
    const lateral =
      ease(ax, 55, 95) * ease(y, 175, 214) * (1 - ease(y, 285, 330)) * ease(z, 50, 91);
    const push = lateral * Math.max(0, ax + z - target * Math.SQRT2);
    const jawExcess = ease(y, 357, 372) * Math.min(6, Math.max(0, ax + z - target * Math.SQRT2));
    const inset = jawExcess * ease(ax, 0, 22) * 0.6;
    const chin = ease(y, 363, 391) * ease(z, 105, 130);
    return [
      x - Math.sign(x) * (push * 0.33 + inset),
      y,
      z - push * 0.73 - 0.4 * inset - chin * (chinOffsets[Math.round(y)] ?? 0),
    ];
  });
}

// Convert horizontal errors into competing depth displacements of the
// *same* neutral cross-section. A 45° silhouette includes both X and Z,
// so comparing raw image columns directly would penalize a rounded jaw.
function depthPolicy(training, settings) {
  const shift = (angle, y) => {
    const samples = [];
    for (const v of training) {
      if (Math.abs(v.angle) !== angle) continue;
      const edge = v.s > 0 ? 1 : 0;
      if (y > v.limit[edge]) continue;
      const base = v.base[y][edge],
        target = v.ref[y][edge];
      if (base && Number.isFinite(target)) samples.push((target - base.x) / v.s);
    }
    return samples.length ? samples.reduce((a, b) => a + b) / samples.length : null;
  };
  const rows = sequence(H).map((y) => {
    const side = shift(90, y),
      oblique = shift(45, y);
    if (side === null || oblique === null) return null;
    const gap = Math.abs(side - oblique);
    // Prefer the profile for the nose. Reduce its influence when satisfying
    // it would require stretching the middle of the jaw away from the cheeks.
    const confidence = 1 / (1 + (gap / 10) ** 2);
    const adaptive = T.MathUtils.lerp(
      0.88,
      0.36 + 0.39 * confidence,
      T.MathUtils.smoothstep(y, 296, 325)
    );
    // A signed bias interpolates towards the chosen view, preserving the
    // per-row confidence at zero. Feather both transitions to avoid seams.
    const bias =
      (T.MathUtils.smoothstep(y, 304, 325) *
        T.MathUtils.lerp(settings.mouth, settings.chin, T.MathUtils.smoothstep(y, 348, 368))) /
      100;
    const sideWeight = T.MathUtils.lerp(adaptive, bias > 0 ? 1 : 0, Math.abs(bias));
    const correction = sideWeight * side + (1 - sideWeight) * oblique;
    const mid = (views[4].base[y][1]?.x - views[2].base[y][0]?.x) / 2;
    if (!Number.isFinite(mid)) return null;
    return { sideWeight, correction: T.MathUtils.clamp(correction, -10, 12), gap, mid };
  });
  return rows.map((_, y) => {
    if (y < 290) return null;
    const samples = rows.slice(y - 9, y + 10).filter(Boolean);
    if (!samples.length) return null;
    const avg = (k) => samples.reduce((sum, r) => sum + r[k], 0) / samples.length;
    return {
      center: avg("mid") + avg("correction"),
      sideWeight: avg("sideWeight"),
      correction: avg("correction"),
      gap: avg("gap"),
    };
  });
}
function roundJaw(vertices, policy, settings) {
  const ease = T.MathUtils.smoothstep;
  return vertices.map(([x, y, z], i) => {
    const row = policy[Math.min(H - 1, Math.round(y))];
    if (!row) return vertices[i];
    const [, Y, Z] = points[i];
    const w =
      ease(Y, 298, 320) * (1 - ease(Math.abs(x), 14, 50)) * ease(Z, 102, 136) * ease(row.gap, 2, 9);
    // Constrain the centre tangent to zero, blend back into the cheek laterally.
    const target = row.center - (0.016 + 0.004 * ease(y, 356, 387)) * x * x;
    const lip = (1 - ease(Math.abs(y - 341), 4, 13)) * 0.3;
    const relief = Math.max(lip, ease(Y, 369, 390), 1 - ease(Z, 110, 136));
    const depth = T.MathUtils.lerp(z, T.MathUtils.lerp(target, Z + row.correction, relief), w);
    // Carry the underside with the front edge. Roll the last few rows
    // back into the chin instead of moving a single centre vertex.
    const tip = ease(Y, 365, 393) * (1 - ease(Math.abs(x), 8, 36)) * ease(Z, 80, 115);
    const roll = (tip * settings.round) / 100;
    return [
      x,
      y - 1.8 * roll * ease(Y, 388, 396) * ease(Z, 122, 131),
      depth + settings.depth * tip - 4 * roll * ease(Y, 384, 396),
    ];
  });
}
// Sweep the skin triangles with a horizontal plane. Take the front envelope
// where the jaw folds back toward the neck; leave genuine gaps unconnected.
function crossSection(vertices, y) {
  const samples = new Float64Array(161).fill(-Infinity);
  const tri = head.index.array;
  for (let i = 0; i < tri.length; i += 3) {
    const hits = [];
    for (let j = 0; j < 3; j++) {
      const a = vertices[head.offset + tri[i + j]],
        b = vertices[head.offset + tri[i + ((j + 1) % 3)]];
      if (a[1] <= y === b[1] <= y) continue;
      const t = (y - a[1]) / (b[1] - a[1]);
      hits.push([a[0] + t * (b[0] - a[0]), a[2] + t * (b[2] - a[2])]);
    }
    if (hits.length !== 2) continue;
    const [[l, z], [r, w]] = hits.sort((a, b) => a[0] - b[0]);
    if (r - l < 1e-6) continue;
    for (let k = Math.max(0, Math.ceil(2 * l + 80)); k <= Math.min(160, 2 * r + 80); k++) {
      samples[k] = Math.max(samples[k], z + ((w - z) * ((k - 80) / 2 - l)) / (r - l));
    }
  }
  return samples;
}
function plotSection(vertices, baseline, policy) {
  const y = Number($("slice").value),
    row = policy?.[y],
    ctx = $("plot").getContext("2d");
  $("sliceValue").value = y;
  $("weights").textContent = row
    ? "深度修正权重　侧面 " +
      Math.round(row.sideWeight * 100) +
      "%　斜面 " +
      (100 - Math.round(row.sideWeight * 100)) +
      "%"
    : "深度修正未启用";
  const series = [points, baseline, vertices].map((v) => crossSection(v, y));
  const peak = Math.max(...series.map((a) => Math.max(...a)));
  ctx.clearRect(0, 0, 820, 240);
  ctx.strokeStyle = "#273755";
  ctx.setLineDash([]);
  ctx.lineWidth = 1;
  for (let x = 10; x <= 810; x += 50) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 240);
    ctx.stroke();
  }
  for (let h = 30; h < 240; h += 25) {
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(820, h);
    ctx.stroke();
  }
  series.forEach((a, i) => {
    ctx.strokeStyle = ["#98a6bc", "#ffad64", "#6debd9"][i];
    ctx.lineWidth = i === 0 ? 2 : 3;
    ctx.setLineDash(i === 1 ? [8, 5] : []);
    ctx.beginPath();
    let start = true;
    a.forEach((z, k) => {
      if (!Number.isFinite(z) || z < 75) {
        start = true;
        return;
      }
      ctx[start ? "moveTo" : "lineTo"](10 + 5 * k, 30 + (peak - z) * 5);
      start = false;
    });
    ctx.stroke();
  });
  const rise = (a) => {
    const d = a[80] - (a[60] + a[100]) / 2;
    return Number.isFinite(d) && a[80] > 75 ? d.toFixed(1) : "—";
  };
  // Very near the tip the section is too narrow for the ±10 comparison.
  const center = (a) => (Number.isFinite(a[80]) && a[80] > 75 ? a[80].toFixed(1) : "—");
  $("rise").textContent =
    rise(series[2]) === "—" || rise(series[1]) === "—"
      ? "中线深度　" + center(series[1]) + " → " + center(series[2])
      : "中线突出量　" + rise(series[1]) + " → " + rise(series[2]);
}
