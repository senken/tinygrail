import { fringeViews, maskEvaluator } from "./fringe-gpu.js";

// Original 512 px cells, cropped at the painted shoulder line. The lower
// row is offset by 500 in the drawing, not 512. The two obliques are held
// out of the new twist search. They still share the existing fitted head.
const N = 6,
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
const float c[6]=float[6](1.,.70710678,0.,.70710678,0.,-1.);
const float s[6]=float[6](0.,.70710678,1.,-.70710678,-1.,0.);
const float cx[6]=float[6](277.,258.,256.,238.,257.,250.);
void main(){
 int i=gl_InstanceID;
 tile=row*6+i;
 label=p.w;
 float x=((p.x*c[i]-p.z*s[i])/1.35+cx[i])/512.;
 float y=(388.-(p.y+170.)/1.35-(i>=3?12.:0.))/512.;
 gl_Position=vec4((float(i)+x)/3.-1.,(float(row)+y)*2./float(count)-1.,-(p.z*c[i]+p.x*s[i])/800.,1.);
}`;
const paint = `#version 300 es
precision highp float;
flat in int tile;
flat in float label;
out vec4 color;
void main(){
 if(int(gl_FragCoord.x)/${W}+6*(int(gl_FragCoord.y)/${H})!=tile) discard;
 color=vec4(step(.5,label),label/3.,0.,1.);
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
function targets(image) {
  const c = document.createElement("canvas");
  c.width = W * N;
  c.height = H;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  for (let i = 0; i < N; i++)
    ctx.drawImage(image, (i % 3) * 512, Math.floor(i / 3) * 512, 512, 512, i * W, 0, W, H);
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
  for (let k = 0; k < ref.length; k += 4) {
    const r = ref[k],
      g = ref[k + 1],
      b = ref[k + 2];
    const y = (Math.floor(k / (4 * W * N)) * 512) / H;
    const i = Math.floor(k / 4 / W) % N;
    const stroke = regions[k + 2] > 180;
    const hair = (stroke || regions[k] < 180) && b > r + 23 && b > g + 15 && b > 62 && r < 181;
    ref[k] = hair ? 255 : 0;
    ref[k + 1] = hair && stroke ? (regions[k] > 160 ? 170 : 85) : 0;
    ref[k + 3] = regions[k + 1] > 75 || y > (i < 3 ? 487 : 485) ? 0 : 255;
  }
  return ref;
}
// Compare the back edge below the crown and above the shoulder crop.
const profile = { right: 2, left: 4, start: 42, end: 177 };
let gpu;
export function sixEvaluator(image, index) {
  if (!gpu || gpu.gl.isContextLost())
    gpu = maskEvaluator({
      W,
      H,
      N,
      batch: 8,
      vertex,
      paint,
      ref: targets(image),
      index,
      depth: true,
      profile,
    });
  else gpu.setIndex(index);
  return gpu;
}
export function score(result, holdout, fitProfile) {
  const train = holdout ? cardinal : all;
  const { iou, mismatch, labels } = result;
  return {
    ...result,
    train: train.reduce((s, i) => s + iou[i], 0) / train.length,
    check: (iou[1] + iou[3]) / 2,
    profileError: (result.edge * 512) / (2 * W * (profile.end - profile.start)),
    loss:
      train.reduce((s, i) => s + mismatch[i] + 1.35 * labels[i], 0) +
      (fitProfile ? 1.2 * result.edge : 0),
  };
}
