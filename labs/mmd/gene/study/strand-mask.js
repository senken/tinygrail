import { markLocks, visibleLocks } from "./visible-locks.js";
import { profileBand, sweepLabels } from "./profile-guides.js";
import { fringeViews, hairCenters, maskEvaluator } from "./fringe-gpu.js";

// Original 512 px cells, cropped at the painted shoulder line. The lower
// row is offset by 500 in the drawing, not 512. The obliques can be held out.
// Two extra tiles sample the lower hair from the original full-body sheet.
const N = 8,
  W = 192,
  H = 192;
const cardinal = [0, 2, 4, 5],
  all = [0, 1, 2, 3, 4, 5];
const vertex = `#version 300 es
layout(location=0) in vec4 p;
uniform int row;
uniform int count;
flat out int tile;
flat out float label;
out float worldY;
const float c[6]=float[6](1.,.70710678,0.,.70710678,0.,-1.);
const float s[6]=float[6](0.,.70710678,1.,-.70710678,-1.,0.);
const float cx[6]=float[6](${hairCenters.map((x) => x + ".").join(",")});
void main(){
 int i=gl_InstanceID;
 tile=row*8+i;
 label=p.w;
 worldY=p.y;
 if(i<6){
   float x=((p.x*c[i]-p.z*s[i])/1.35+cx[i])/512.;
   float y=(388.-(p.y+170.)/1.35-(i>=3?12.:0.))/512.;
   gl_Position=vec4((float(i)+x)/4.-1.,(float(row)+y)*2./float(count)-1.,-(p.z*c[i]+p.x*s[i])/800.,1.);
 }else{
   // Lower two cells use the original 1536 x 1152 turnaround.
   float x=i==6?(200.-p.x/2.36)/400.:(-p.z/2.36-10.)/205.;
   float y=(90.+(256.-p.y)/2.36-320.)/240.;
   gl_Position=vec4((float(i)+x)/4.-1.,(float(row)+y)*2./float(count)-1.,(i==6?p.z:-p.x)/800.,1.);
 }
}`;
const paint = `#version 300 es
precision highp float;
flat in int tile;
flat in float label;
in float worldY;
out vec4 color;
void main(){
 if(int(gl_FragCoord.x)/${W}+8*(int(gl_FragCoord.y)/${H})!=tile) discard;
 // Match the lab's skin pass. Its VRM neck includes stray shoulder
 // triangles below the clipping plane. Hair renders in the second pass.
 if(label<.5&&worldY< -239.) discard;
 // Low nibble = group. B contains the visible tag and one profile flag.
 float groupId=mod(label,16.);
 float tag=floor(label/16.);
 // Keep the curtain label for the rear checks, expose its outer leaf separately.
 bool sweep=(tile%8==2 && groupId==${sweepLabels[2]}.) || (tile%8==4 && groupId==${sweepLabels[4]}.);
 color=vec4(step(.5,groupId),(groupId>11.5?6.:groupId)/12.,(tag+(sweep?128.:0.))/255.,1.);
}`;
// Only score strand identity in confidently visible regions. Exclude
// blue irises and ignore the uniform below the chin. Sheet x / local y.
// prettier-ignore
const eyes=[
 [[182,266],[213,251],[243,256],[257,288],[251,317],[204,319]],
 [[652,263],[670,263],[684,296],[680,318],[664,315]],
 [[1181,257],[1206,256],[1233,279],[1216,316],[1188,317]],
 [[227,273],[261,254],[283,258],[295,287],[288,318],[247,315]],
 [[821,276],[848,255],[873,262],[872,317],[840,316]]
]
// prettier-ignore
const collar=[
 [[149,490],[210,443],[238,393],[310,391],[339,443],[411,490]],
 [[632,490],[698,416],[741,375],[792,395],[780,455],[822,490]],
 [[1237,491],[1258,432],[1321,398],[1370,491]],
 [[215,490],[231,428],[285,388],[328,409],[350,491]],
 [[708,492],[767,397],[816,428],[844,493]]
]
// Core strokes for the two narrow shoulder curls on each visible side.
// prettier-ignore
const curls=[
 [[[173,357],[199,408],[177,454],[190,475]],[[380,355],[351,411],[376,454],[365,474]]],
 [[[675,366],[683,413],[652,454]],[[824,359],[789,415],[818,460]]],
 [[[1284,359],[1248,415],[1237,453],[1250,478]]],
 [[[196,368],[229,410],[203,453]],[[374,370],[353,412],[383,463]]],
 [[[771,367],[803,414],[832,456],[818,478]]]
]
// Interior strokes in six-view cell coordinates. No target is prescribed
// in ambiguous overlap regions. Green labels require actual depth visibility.
function guideLayers(ctx) {
  ctx.lineCap = "round";
  const stroke = (tile, label, width, path) => {
    ctx.strokeStyle = "rgb(0," + Math.round((label * 255) / 12) + ",0)";
    ctx.lineWidth = width;
    ctx.beginPath();
    for (const [x, y] of path) ctx.lineTo(tile * 512 + x, y);
    ctx.stroke();
  };
  for (const side of [-1, 1]) {
    const pair = (cx, pts) => pts.map(([x, y]) => [cx + side * x, y]);
    stroke(
      0,
      4,
      14,
      pair(277, [
        [32, 105],
        [69, 143],
        [104, 211],
        [110, 258],
        [96, 304],
      ])
    );
    stroke(
      5,
      6,
      24,
      pair(250, [
        [68, 148],
        [85, 234],
        [71, 325],
        [44, 403],
        [69, 468],
      ])
    );
    stroke(
      5,
      7,
      8,
      pair(250, [
        [169, 266],
        [181, 304],
        [175, 338],
      ])
    );
    stroke(
      0,
      9,
      8,
      pair(277, [
        [163, 400],
        [186, 431],
        [219, 465],
        [230, 485],
      ])
    );
  }
  stroke(0, 7, 4, [
    [127, 224],
    [113, 257],
    [104, 289],
    [106, 313],
    [116, 324],
  ]);
  stroke(0, 7, 5, [
    [424, 245],
    [439, 280],
    [454, 319],
    [453, 348],
  ]);
  stroke(0, 8, 9, [
    [121, 327],
    [102, 365],
    [64, 403],
    [55, 431],
    [60, 450],
  ]);
  stroke(0, 8, 9, [
    [424, 330],
    [446, 361],
    [484, 406],
    [488, 437],
  ]);
  stroke(2, 10, 9, [
    [425, 293],
    [444, 337],
    [471, 372],
    [481, 413],
  ]);
  stroke(4, 10, 9, [
    [83, 283],
    [66, 321],
    [43, 352],
    [39, 390],
  ]);
  stroke(5, 5, 48, [
    [250, 164],
    [250, 268],
  ]);
  stroke(5, 5, 23, [
    [250, 277],
    [250, 347],
  ]);
}
function targets({ six: image, sheet }, layered) {
  const c = document.createElement("canvas");
  c.width = W * N;
  c.height = H;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  for (let i = 0; i < 6; i++)
    ctx.drawImage(image, (i % 3) * 512, Math.floor(i / 3) * 512, 512, 512, i * W, 0, W, H);
  ctx.drawImage(sheet, 1034, 320, 400, 240, 6 * W, 0, W, H);
  ctx.drawImage(sheet, 780, 320, 205, 240, 7 * W, 0, W, H);
  const ref = ctx.getImageData(0, 0, W * N, H).data;
  ctx.clearRect(0, 0, W * N, H);
  ctx.scale(W / 512, H / 512);
  for (let i = 0; i < 5; i++) {
    ctx.save();
    ctx.translate(512 * (i - (i % 3)), i >= 3 ? -12 : 0);
    const path = (points) => {
      ctx.beginPath();
      for (const [x, y] of points) ctx.lineTo(x, y);
    };
    ctx.fillStyle = "red";
    path(eyes[i]);
    ctx.fill();
    if (i === 0 || i === 1 || i === 3) {
      const [x, y] = i === 0 ? [329, 287] : i === 1 ? [749, 286] : [354, 289];
      ctx.beginPath();
      ctx.ellipse(x, y, i === 3 ? 13 : 28, 30, 0, 0, 2 * Math.PI);
      ctx.fill();
    }
    ctx.fillStyle = "green";
    path(collar[i]);
    ctx.fill();
    ctx.fillStyle = "blue";
    path(fringeViews[i][1]);
    ctx.fill();
    ctx.strokeStyle = "magenta";
    ctx.lineWidth = 14;
    for (const line of curls[i]) {
      path(line);
      ctx.stroke();
    }
    ctx.restore();
  }
  const regions = ctx.getImageData(0, 0, W * N, H).data;
  ctx.clearRect(0, 0, 512 * N, 512);
  if (layered) guideLayers(ctx);
  const marks = ctx.getImageData(0, 0, W * N, H).data;
  // Face openings, including the two eyebrows and the returned tips.
  // Keep the far temple and the rear silhouette out of this term.
  const forehead = [
    [173, 382],
    [93, 310],
    [70, 244],
    [166, 410],
    [270, 445],
  ];
  const band = new Uint8Array(W * N * H);
  for (let i = 0; i < band.length; i++) {
    const j = 4 * i;
    band[i] =
      ref[j + 2] > ref[j] + 23 && ref[j + 2] > ref[j + 1] + 15 && ref[j] < 181 && ref[j + 2] > 62
        ? 1
        : 0;
  }
  const profiles = Array.from({ length: H }, (_, h) =>
    [2, 4].map((i) => profileBand(i, ((h + 0.5) * 512) / H))
  );
  for (let k = 0; k < ref.length; k += 4) {
    const r = ref[k],
      g = ref[k + 1],
      b = ref[k + 2];
    const y = (Math.floor(k / (4 * W * N)) * 512) / H;
    const i = Math.floor(k / 4 / W) % N;
    if (i >= 6) {
      const u = (((k / 4) % W) + 0.5) / W,
        v = y / 512;
      const x = i === 6 ? 1034 + 400 * u : 780 + 205 * u;
      const drop = 320 + 240 * v;
      // The puffed sleeve, bow, skirt and whale tail are also dark blue.
      // Ignore the part hidden by the arm, then use the lighter hair ramp.
      const visible =
        i === 6
          ? drop < 538
          : x > (drop < 415 ? 806 : drop < 470 ? 830 : 830 + 0.43 * (drop - 470));
      const hair = b > r + 33 && b > g + 21 && g > 56 && b > 108 && r < 171;
      ref[k] = hair ? 255 : 0;
      ref[k + 1] = ref[k + 2] = 0;
      ref[k + 3] = visible ? 255 : 0;
      continue;
    }
    const stroke = regions[k + 2] > 180;
    const hair = (stroke || regions[k] < 180) && band[k / 4];
    ref[k] = hair ? 255 : 0;
    ref[k + 1] = hair
      ? marks[k + 3] > 230
        ? marks[k + 1]
        : stroke
          ? regions[k] > 160
            ? 43
            : 21
          : 0
      : 0;
    const local = (((k / 4) % W) * 512) / W;
    ref[k + 2] =
      layered && i < 5 && y >= 154 && y < 306 && local >= forehead[i][0] && local < forehead[i][1]
        ? 255
        : 0;
    // B=255 for the forehead, B=128/64 inside/outside the visible
    // side sweep. Both false positives and missing areas count.
    if (layered && (i === 2 || i === 4)) {
      const lane = profiles[Math.floor(k / (4 * W * N))][i === 2 ? 0 : 1];
      const x = local + 256 / W;
      if (lane && (i === 2 ? x > 262 : x < 250)) {
        ref[k + 2] = (x - lane[0]) * (x - lane[1]) <= 0 ? 128 : 64;
      }
    }
    // Mark only enclosed white runs in the outer bands. Filling an arch
    // must cost more than simply closing a few silhouette pixels.
    if (
      layered &&
      !hair &&
      r > 206 &&
      g > 206 &&
      b > 206 &&
      y > 208 &&
      y < 480 &&
      (i === 5 || i === 0
        ? local < 109 || local > 420
        : i === 2
          ? local > 426
          : i === 4 && local < 86)
    ) {
      const blue = (d) => band[k / 4 + d];
      const hit = (dir) => {
        for (
          let j = 1;
          j < 22 && local + (dir * j * 512) / W >= 0 && local + (dir * j * 512) / W < 512;
          j++
        )
          if (blue(dir * j)) return true;
        return false;
      };
      if (hit(-1) && hit(1)) ref[k + 1] = 255;
    }
    ref[k + 3] = regions[k + 1] > 75 || y > (i < 3 ? 487 : 485) ? 0 : 255;
  }
  if (layered) markLocks(ref, visibleLocks(image), W, H, N);
  return ref;
}
// The profile uses the posterior edge and a separate capped near-face
// penalty. The other four head views compare both silhouette endpoints.
const profile = { right: 2, left: 4, start: 42, end: 177, frontStart: 36, frontEnd: 182 };
const evaluators = new Map();
export function sixEvaluator(image, index, layered, fitPieces = true) {
  let gpu = evaluators.get(layered);
  if (!gpu || gpu.gl.isContextLost())
    gpu = maskEvaluator({
      W,
      H,
      N,
      batch: 8,
      vertex,
      paint,
      ref: targets(image, layered),
      index,
      depth: true,
      profile: { ...profile, layered },
    });
  else gpu.setIndex(index);
  gpu.setPieceWeight(layered && fitPieces ? 2 : 0);
  evaluators.set(layered, gpu);
  return gpu;
}
export function score(result, holdout, fitProfile) {
  const train = holdout ? cardinal : all;
  const { iou, mismatch, labels } = result;
  return {
    ...result,
    train: train.reduce((s, i) => s + iou[i], 0) / train.length,
    check: (iou[1] + iou[3]) / 2,
    tail: (iou[6] + iou[7]) / 2,
    frontError: (result.frontEdge * 512) / (2 * W * (profile.frontEnd - profile.frontStart)),
    profileError: (result.edge * 512) / (2 * W * (profile.end - profile.start)),
    obliqueError:
      ((result.edges[1] + result.edges[3]) * 512) /
      (4 * W * (profile.frontEnd - profile.frontStart)),
    backError: (result.edges[5] * 512) / (2 * W * (profile.frontEnd - profile.frontStart)),
    loss:
      train.reduce((s, i) => s + mismatch[i] + 1.35 * labels[i], 0) +
      (fitProfile
        ? 6 * result.frontEdge +
          3.5 * result.edge +
          1.6 * result.edges[5] +
          (holdout ? 0 : 1.2 * (result.edges[1] + result.edges[3])) +
          0.5 * (mismatch[6] + mismatch[7])
        : 0),
  };
}
