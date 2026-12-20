// Clamped cubic B-splines for the paper pattern, its rest bend and the
// atlas rails. Interior sections share two derivatives across knots.
function cubic(keys, t) {
  const last = keys.length - 1,
    end = last - 2,
    u = t * end,
    span = Math.min(end - 1, Math.floor(u));
  const knot = (i) => Math.max(0, Math.min(end, i - 3));
  const v = keys.slice(span, span + 4).map((row) => row.slice());
  for (let level = 1; level <= 3; level++) {
    for (let i = 3; i >= level; i--) {
      const lo = knot(span + i),
        hi = knot(span + i + 4 - level);
      const f = (u - lo) / (hi - lo);
      for (let j = 0; j < v[i].length; j++) v[i][j] = v[i - 1][j] * (1 - f) + v[i][j] * f;
    }
  }
  return v[3];
}

// Invert the painted sweep instead of switching between the widest alpha
// runs at forks. Paired left/right landmarks (x0,y0,x1,y1) trace ONE lock
// all the way through the turn. Coordinates refer to the 1254px locks.png.
// prettier-ignore
const rails=[
 [[245,24,257,29],[198,52,249,75],[166,106,239,132],[141,167,225,181],[153,227,207,226],[172,288,208,278],[195,340,216,318],[226,367,229,357],[249,382,252,379]],
 [[603,24,636,24],[563,58,686,58],[533,121,715,120],[542,186,709,185],[560,242,698,241],[570,295,684,286],[600,341,661,333],[637,369,660,359],[673,389,677,386]],
 [[995,28,1007,23],[1003,70,1052,50],[1013,129,1083,103],[1031,177,1111,163],[1045,225,1100,230],[1047,279,1084,293],[1044,318,1061,340],[1029,358,1036,366],[1010,380,1014,383]],
 [[250,436,270,441],[201,455,263,478],[149,513,256,542],[123,574,235,603],[105,638,201,642],[121,697,203,673],[154,750,207,718],[201,777,223,758],[241,780,240,775]],
 [[575,442,600,436],[588,493,675,477],[586,549,717,516],[604,612,742,591],[634,661,740,633],[684,695,742,674],[724,717,752,703],[737,738,756,732],[742,761,747,762]],
 [[997,439,1013,433],[1023,490,1099,473],[1027,541,1127,517],[1034,600,1141,587],[1043,639,1125,654],[1033,673,1086,694],[1001,716,1046,721],[991,769,1016,757],[1011,789,1016,785]],
 [[237,842,254,846],[181,890,239,902],[154,951,243,941],[182,1008,257,992],[197,1053,266,1046],[201,1106,251,1118],[191,1155,226,1161],[175,1199,203,1197],[164,1220,169,1223]],
 [[612,844,631,843],[621,891,682,883],[601,937,699,940],[580,982,667,997],[552,1034,621,1053],[547,1097,615,1080],[579,1130,644,1123],[622,1155,663,1165],[638,1192,649,1204],[627,1216,631,1219]],
 [[1004,843,1020,837],[1025,896,1075,872],[1019,940,1097,946],[983,1000,1042,1019],[946,1041,1014,1052],[953,1102,1003,1074],[987,1123,1058,1119],[1043,1150,1098,1148],[1051,1180,1099,1197],[1051,1206,1080,1221],[1027,1229,1029,1234]]
];

// Share a longitudinal coordinate for both edges. Uniform increments in
// this coordinate follow the arc length of the centre of the painted lock.
export function reparametrize(keys, distance) {
  const path = [cubic(keys, 0)],
    lengths = [0];
  for (let i = 1; i <= 256; i++) {
    path.push(cubic(keys, i / 256));
    lengths.push(lengths[i - 1] + distance(path[i - 1], path[i]));
  }
  return (t) => {
    const target = t * lengths[256];
    let i = 1;
    while (i < 256 && lengths[i] < target) i++;
    return cubic(keys, (i - 1 + (target - lengths[i - 1]) / (lengths[i] - lengths[i - 1])) / 256);
  };
}

// Only contract toward the centre of the same lock. A soft upper
// envelope of the required inset prevents alpha noise from making a
// discontinuity in the UV derivative at a fork.
function inset(samples, opaque, sign) {
  const needed = samples.map(([x, y, u, v]) => {
    for (let d = 1; d <= 96; d++) {
      const s = 0.5 + (sign * d) / 192;
      if (!opaque(x + (u - x) * s, y + (v - y) * s)) return (98 - d) / 192;
    }
    return 0;
  });
  return needed.map(
    (_, i) =>
      Math.log(needed.reduce((sum, q, j) => sum + Math.exp(85 * q - (i - j) ** 2 / 12), 0)) / 85
  );
}

// Normalized transverse position of a painted strand inside each pair
// of rails. Its drift encodes the original twist. Follow this stroke in
// the opaque core; let the mesh supply the hook at the very end.
// prettier-ignore
const strokes=[
 [.25,.88,[.13,.19,.26,.28,.26,.20,.07,.07,.11]],
 [.59,.89,[.56,.58,.59,.60,.60,.60,.60,.65,.79,.86]],
 [.36,.88,[.20,.34,.40,.43,.39,.26,.14,.08,.1]],
 [.32,.82,[.14,.26,.35,.39,.38,.32,.20,.08,.07]],
 [.46,.83,[.29,.38,.40,.43,.45,.47,.53,.66,.82,.87]],
 [.28,.82,[.14,.26,.30,.29,.29,.31,.29,.21,.08,.08]],
 [.54,.80,[.75,.62,.57,.53,.48,.35,.13,.11,.15]],
 [.42,.63,[.50,.49,.46,.40,.38,.42,.60,.77,.82]],
 [.40,.51,[.47,.40,.36,.35,.36,.42,.58,.74,.82]]
];
export function straightUV(id, rows, cols, opaque) {
  const section = reparametrize(rails[id], (a, b) =>
    Math.hypot(a[0] + a[2] - b[0] - b[2], a[1] + a[3] - b[1] - b[3])
  );
  const uv = [];
  const [anchor, end, guide] = strokes[id],
    knots = guide.map((v) => [v]);
  const samples = Array.from({ length: rows }, (_, j) => {
    const t = (j / (rows - 1)) * end;
    return section(t - (id < 7 ? 0.105 : 0) * Math.sin(t * Math.PI));
  });
  const left = inset(samples, opaque, -1),
    right = inset(samples, opaque, 1);
  for (let j = 0; j < rows; j++) {
    const [x, y, u, v] = samples[j];
    const [ink] = cubic(knots, j / (rows - 1));
    const ratio = Math.max(0.34, Math.min(3, (ink * (1 - anchor)) / (anchor * (1 - ink))));
    for (let i = 0; i < cols; i++) {
      // Monotone projective remapping keeps both endpoints fixed.
      const p = (id === 0 || id === 3 ? cols - 1 - i : i) / (cols - 1);
      const s = left[j] + ((1 - left[j] - right[j]) * p * ratio) / (1 - p + p * ratio);
      uv.push((x + (u - x) * s) / 1254, (y + (v - y) * s) / 1254);
    }
  }
  return uv;
}
