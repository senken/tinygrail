// Central fringe outlines traced in the original whale-hair-six.png.
// The lower row has a 500 px vertical offset. Coordinates around the
// occluded roots and inside edges are estimates. Cut off the roots.
// Order: front, +45, +90, -45, -90. Each entry is [centre x, polygon].
// prettier-ignore
export const fringeViews=[
 [277,[[234,141],[306,141],[314,171],[315,209],[312,233],[306,254],[291,279],[301,295],[279,289],[262,294],[270,285],[252,269],[257,282],[242,260],[232,232],[228,206],[229,172]]],
 [768,[[673,141],[713,141],[725,184],[726,205],[723,233],[715,256],[705,278],[719,295],[696,289],[685,294],[690,286],[673,268],[678,283],[662,257],[654,231],[652,208],[658,176]]],
 [1281,[[1152,141],[1202,141],[1190,195],[1180,225],[1174,249],[1173,275],[1181,295],[1169,293],[1144,279],[1155,296],[1139,283],[1126,247],[1124,271],[1132,289],[1119,278],[1115,258],[1116,233],[1122,205],[1134,172]]],
 [256,[[296,141],[341,141],[353,173],[357,200],[356,231],[350,254],[337,279],[346,295],[325,288],[310,294],[317,285],[301,268],[310,282],[290,258],[281,228],[277,196],[283,164]]],
 [770,[[849,141],[900,141],[918,170],[929,204],[935,234],[935,259],[930,277],[920,289],[926,270],[926,247],[915,279],[900,297],[911,279],[887,294],[876,297],[885,274],[886,247],[879,220],[868,193]]]
]
// The paired oblique eyes/chins sum to ~512 in cell coordinates. Use
// the same registration for the fringe, the depth pass and native traces.
export const hairCenters = [...fringeViews.map(([x]) => x % 512), 250];
const W = 176,
  H = 192,
  N = 5,
  batch = 14;
// Each tile samples [88,280) below the crown, centred on its projection.
const offsets = [0, -114, -186, 114, 186];
function targets() {
  const c = document.createElement("canvas");
  c.width = N * W;
  c.height = H;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "white";
  fringeViews.forEach(([cx, points], i) => {
    ctx.beginPath();
    for (const [x, y] of points)
      ctx.lineTo((i + 0.5) * W + (x - cx) * 1.35 - offsets[i], 396 + (y - 388) * 1.35 - 88);
    ctx.fill();
  });
  return ctx.getImageData(0, 0, c.width, H).data;
}
const vertex = `#version 300 es
layout(location=0) in vec3 p;
uniform int row;
uniform int count;
flat out int tile;
const float c[5]=float[5](1.,.70710678,0.,.70710678,0.);
const float s[5]=float[5](0.,.70710678,1.,-.70710678,-1.);
const float offset[5]=float[5](${offsets.map((x) => x + ".").join(",")});
void main(){
 int i=gl_InstanceID;
 tile=row*5+i;
 float x=(p.x*c[i]-p.z*s[i]-offset[i])/${W}.+.5;
 float y=(226.-p.y-88.)/${H}.;
 gl_Position=vec4((float(i)+x)*.4-1.,(float(row)+y)*2./float(count)-1.,0.,1.);
}`;
const paint = `#version 300 es
precision highp float;
flat in int tile;
out vec4 color;
void main(){
 if(int(gl_FragCoord.x)/${W}+5*(int(gl_FragCoord.y)/${H})!=tile)discard;
 color=vec4(1.);
}`;
const quad = `#version 300 es
void main(){
 gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);
}`;
// Each output pixel stores counts of missing, excess and intersecting
// pixels along one scanline. The six-view path uses R for XOR, G for
// edge distance, B for intersection and A for bounded extra penalties.
function compareRows(W, H, profile) {
  // The optional side-view metric uses the two first channels for the
  // total XOR (at most W) and the distance between outermost pixels.
  const scan = profile
    ? `
    float d=float(p.x==${profile.right}?k+1:${W}-k);
    vec2 maskPair=vec2(a,b)*step(.5,dst.a);
    extent=max(extent,d*maskPair);
    other=max(other,(float(${W}+1)-d)*maskPair);`
    : "";
  const finish = profile
    ? `
    int y=p.y%${H};
    bool sideView=(p.x==${profile.left}||p.x==${profile.right})&&y>=${profile.start}&&y<${profile.end};
    bool bothSides=p.x<6&&p.x!=${profile.left}&&p.x!=${profile.right}&&y>=${profile.frontStart}&&y<${profile.frontEnd};
    float distanceX=abs(extent.x-extent.y);
    if(${profile.layered ? "true" : "false"} && sideView && y>=110) sum.a+=min(52.,abs(other.x-other.y));
    // Isolate the back of the head from the near-face edge and the
    // free curls. +45 measures the right edge, -45 the left. Lower
    // reference cells are displaced by 12/512 of a tile vertically.
    int h=y+(p.x>=3?4:0);
    if(${profile.layered ? "true" : "false"} && p.x>=1 && p.x<=4 && h>=36 && h<118)
      sum.a+=min(100.,9.*(p.x==1?abs(other.x-other.y):distanceX));
    if(bothSides) distanceX+=abs(other.x-other.y);
    sum.rg=vec2(sum.r+sum.g,(bothSides||sideView)?distanceX:0.);`
    : "";
  return `#version 300 es
precision highp float;
uniform highp sampler2D mask,goal;
uniform float pieceWeight;
out vec4 counts;
void main(){
 ivec2 p=ivec2(gl_FragCoord.xy);
 vec4 sum=vec4(0.);
 vec2 extent=vec2(0.),other=vec2(0.);
 for(int k=0;k<${W};k++){
 int x=p.x*${W}+k;
 vec4 src=texelFetch(mask,ivec2(x,p.y),0);
 vec4 dst=texelFetch(goal,ivec2(x,p.y%${H}),0);
 float a=step(.5,src.r), b=step(.5,dst.r);
 ${scan}
 // Green 1 is reserved for background openings between cards.
 float wrong=dst.g>.97?a:step(.04,dst.g)*step(.04,abs(dst.g-src.g));
 ${
   profile
     ? `// B encodes the forehead (1), visible sweep (.50) or its surroundings (.25).
 // White holes at the crown come from isolated strips lifting off the cap.
 if(${profile.layered ? "true" : "false"} && p.x>=1 && p.x<=4 && p.y%${H}<68 && b>a) wrong+=6.;
 if(dst.b>.9) wrong+=(p.x==0?2.:1.)*abs(a-b);
 else if(dst.b>.2) wrong+=5.*abs(step(.4,dst.b)-step(.5,src.b));
 float code=floor(dst.a*255.+.5);
 if(code>=128. && code<255.){
    float tag=mod(floor(src.b*255.+.5),128.);
    float hit=1.-step(.5,abs(tag-mod(code,64.)));
    wrong+=pieceWeight*(p.x==2||p.x==4?1.5:1.)*abs(hit-(code<192.?1.:0.));
 }`
     : ""
 }
 sum+=vec4((1.-a)*b,a*(1.-b),a*b,wrong)*step(.5,dst.a);
 }
 ${finish}
 counts=sum/255.;
}`;
}
let gpu;
export function evaluator(index) {
  if (gpu && !gpu.gl.isContextLost()) return gpu;
  const ref = targets();
  // The simple silhouette has no part labels and includes all background.
  for (let i = 0; i < ref.length; i += 4) {
    ref[i + 1] = 0;
    ref[i + 3] = 255;
  }
  return (gpu = maskEvaluator({ W, H, N, batch, vertex, paint, ref, index }));
}
export function maskEvaluator({
  W,
  H,
  N,
  batch,
  vertex,
  paint,
  ref,
  index,
  depth = false,
  profile,
}) {
  const gl = document
    .createElement("canvas")
    .getContext("webgl2", { antialias: false, powerPreference: "high-performance" });
  if (!gl) throw Error("需要 WebGL 2");
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  const device = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  gl.disable(gl.DITHER);
  function program(v, f) {
    const p = gl.createProgram();
    for (const [type, src] of [
      [gl.VERTEX_SHADER, v],
      [gl.FRAGMENT_SHADER, f],
    ]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
        throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(p, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
    return p;
  }
  const draw = program(vertex, paint),
    reduce = program(quad, compareRows(W, H, profile));
  const row = gl.getUniformLocation(draw, "row");
  gl.useProgram(draw);
  gl.uniform1i(gl.getUniformLocation(draw, "count"), batch);
  gl.useProgram(reduce);
  gl.uniform1i(gl.getUniformLocation(reduce, "goal"), 1);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  function setIndex(indices) {
    index = indices;
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
  }
  setIndex(index);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, depth ? 4 : 3, gl.FLOAT, false, 0, 0);
  function texture(w, h, data = null) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    if (data) return t;
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw Error("无法创建遮罩缓冲区");
    return { t, f };
  }
  const mask = texture(W * N, H * batch),
    result = texture(N, H * batch);
  if (depth) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, mask.f);
    const buffer = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, W * N, H * batch);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, buffer);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw Error("深度缓冲不可用");
  }
  gl.activeTexture(gl.TEXTURE1);
  texture(W * N, H, ref);
  gl.activeTexture(gl.TEXTURE0);
  const pixels = new Uint8Array(N * H * batch * 4);
  function evaluate(list, canvas) {
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, mask.f);
    gl.viewport(0, 0, W * N, H * batch);
    if (depth) gl.enable(gl.DEPTH_TEST);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(draw);
    list.forEach((points, i) => {
      gl.bufferData(gl.ARRAY_BUFFER, points, gl.STREAM_DRAW);
      gl.uniform1i(row, i);
      gl.drawElementsInstanced(
        gl.TRIANGLES,
        index.length,
        index instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
        0,
        N
      );
    });
    const pieces = new Map();
    const brow = Array(N).fill(0),
      sweepHit = [0, 0],
      sweepUnion = [0, 0];
    if (canvas) {
      canvas.width = N * W;
      canvas.height = H;
      const ctx = canvas.getContext("2d"),
        img = ctx.createImageData(N * W, H),
        d = img.data;
      gl.readPixels(0, 0, N * W, H, gl.RGBA, gl.UNSIGNED_BYTE, d);
      for (let i = 0; i < d.length; i += 4) {
        const a = d[i] > 127,
          b = ref[i] > 127;
        if (profile && ref[i + 2] === 255 && ref[i + 3] && a !== b)
          brow[Math.floor(i / (4 * W)) % N]++;
        if (profile?.layered && ref[i + 3] && (ref[i + 2] === 128 || ref[i + 2] === 64)) {
          const side = Math.floor(i / (4 * W)) % N === 2 ? 0 : 1,
            expected = ref[i + 2] === 128,
            found = d[i + 2] > 127;
          if (expected || found) sweepUnion[side]++;
          if (expected && found) sweepHit[side]++;
        }
        // Count each labelled visible interval and its local negative
        // samples, even when piece fitting is disabled for comparison.
        const code = ref[i + 3];
        if (profile?.layered && code >= 128 && code < 255) {
          const view = Math.floor(i / (4 * W)) % N,
            tag = code % 64,
            key = view * 64 + tag;
          if (!pieces.has(key)) pieces.set(key, { view, tag, hit: 0, union: 0 });
          const metric = pieces.get(key),
            found = d[i + 2] % 128 === tag,
            expected = code < 192;
          if (found && expected) metric.hit++;
          if (found || expected) metric.union++;
        }
        d.set(
          ref[i + 3] < 128
            ? [218, 222, 229, 255]
            : a
              ? b
                ? [69, 84, 154, 255]
                : [235, 106, 76, 255]
              : b
                ? [46, 189, 169, 255]
                : [241, 245, 252, 255],
          i
        );
      }
      ctx.putImageData(img, 0, 0);
    }
    gl.disable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, result.f);
    gl.viewport(0, 0, N, H * list.length);
    gl.bindTexture(gl.TEXTURE_2D, mask.t);
    gl.useProgram(reduce);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(0, 0, N, H * list.length, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw Error("GPU 遮罩比较失败");
    return list.map((_, i) => {
      let loss = 0;
      const edges = Array(N).fill(0);
      const mismatch = [],
        labels = [];
      const iou = Array.from({ length: N }, (v, j) => {
        let err = 0,
          wrong = 0;
        let intersect = 0,
          union = 0;
        for (let y = 0; y < H; y++) {
          const k = 4 * ((i * H + y) * N + j),
            diff = pixels[k] + (profile ? 0 : pixels[k + 1]);
          if (profile) edges[j] += pixels[k + 1];
          loss += diff * (y > 139 ? 3 : 1) * (j === 0 ? 2 : 1);
          err += diff;
          wrong += pixels[k + 3];
          intersect += pixels[k + 2];
          union += diff + pixels[k + 2];
        }
        mismatch.push(err);
        labels.push(wrong);
        return intersect / union;
      });
      return {
        loss,
        iou,
        mismatch,
        labels,
        edges,
        edge: profile ? edges[profile.right] + edges[profile.left] : 0,
        frontEdge: edges[0],
        brow: canvas ? brow : null,
        pieces: Array.from(pieces.values(), ({ view, tag, hit, union }) => ({
          view,
          tag,
          union,
          iou: hit / Math.max(1, union),
        })),
        sideIoU:
          canvas && profile?.layered
            ? sweepHit.map((n, k) => n / Math.max(1, sweepUnion[k]))
            : null,
        mean: iou.reduce((s, v) => s + v, 0) / N,
      };
    });
  }
  function setPieceWeight(weight) {
    gl.useProgram(reduce);
    gl.uniform1f(gl.getUniformLocation(reduce, "pieceWeight"), weight);
  }
  return { evaluate, device, gl, setIndex, setPieceWeight };
}
