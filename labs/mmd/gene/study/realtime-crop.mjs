// Positions are relative to the selected video region, including for a split-screen source.
export function crops(kind, body, w, h, turn = true) {
  const torso = Math.hypot(
    ((body[11][0] + body[12][0] - body[23][0] - body[24][0]) * w) / 2,
    ((body[11][1] + body[12][1] - body[23][1] - body[24][1]) * h) / 2
  );
  function box(x, y, size, top = 0.5) {
    const span = Math.min(w, h, Math.ceil(size));
    return [
      Math.max(0, Math.min(w - span, Math.round(x * w - span / 2))),
      Math.max(0, Math.min(h - span, Math.round(y * h - span * top))),
      span,
    ];
  }
  if (kind === "face") {
    const center = (k) => body[0][k] * 0.5 + (body[7][k] + body[8][k]) * 0.25;
    // Keep a small border for the face detector's internal fractional crop.
    return [box(center(0), center(1), Math.max(0.14 * h, torso * 0.86) * 1.12, 0.55)];
  }
  return [16, 15].map((k) => {
    const center = (n) => body[k][n] * 0.26 + (body[k + 2][n] + body[k + 4][n]) * 0.37;
    if (!turn)
      return [
        ...box(center(0), center(1), Math.min(0.52 * h, Math.max(0.15 * h, torso * 0.82))),
        0,
      ];
    const palm = Math.hypot((body[k][0] - center(0)) * w, (body[k][1] - center(1)) * h);
    const b = box(
      center(0),
      center(1),
      Math.min(0.24 * h, Math.max(0.135 * h, torso * 0.62, palm * 4.6))
    );
    const angle =
      palm > 0.009 * h
        ? Math.atan2((center(1) - body[k][1]) * h, (center(0) - body[k][0]) * w) + Math.PI / 2
        : 0;
    return [...b, angle];
  });
}

export function prepareTile(lane, kind, input, body, native, turn) {
  const { width: w, height: h } = input;
  const boxes = native ? crops(kind, body, w, h, turn) : null;
  const size = kind === "face" ? boxes?.[0][2] : 288;
  const width = native ? size * boxes.length : w,
    height = native ? size : h;
  if (lane.tile?.width !== width || lane.tile?.height !== height)
    lane.tile = new OffscreenCanvas(width, height);
  const ctx = lane.tile.getContext("2d", { alpha: false });
  if (!native) ctx.drawImage(input, 0, 0);
  else
    boxes.forEach(([x, y, s, angle = 0], i) => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(i * size, 0, size, size);
      ctx.clip();
      ctx.translate((i + 0.5) * size, size / 2);
      ctx.rotate(-angle);
      ctx.scale(size / s, size / s);
      ctx.drawImage(input, -x - s / 2, -y - s / 2);
      ctx.restore();
    });
  return {
    image: lane.tile.transferToImageBitmap(),
    boxes,
    sourceRect: native ? [-boxes[0][0], -boxes[0][1], w, h] : null,
  };
}

// Unpack each hand into its own tracker and reproject the result before wrist matching.
export function recognizeHands(
  trackers,
  canvas,
  image,
  body,
  boxes,
  w,
  h,
  stamp,
  pack,
  matchHands
) {
  const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  const palms = [];
  for (let i = 0; i < 2; i++) {
    if (body[16 - i][3] < 0.22) continue;
    const [x, y, s, angle] = boxes[i];
    ctx.drawImage(image, i * 288, 0, 288, 288, 0, 0, 288, 288);
    let result = trackers[i].detectForVideo(canvas, stamp);
    if (!result.landmarks.length) {
      const pixels = ctx.getImageData(0, 0, 288, 288),
        a = pixels.data;
      for (let k = 0; k < a.length; k += 4) {
        const l = 0.24 * a[k] + 0.67 * a[k + 1] + 0.09 * a[k + 2];
        a[k] = a[k + 1] = a[k + 2] = l;
      }
      ctx.putImageData(pixels, 0, 0);
      result = trackers[i].detectForVideo(canvas, stamp + 1);
    }
    if (result.landmarks.length) {
      const c = Math.cos(angle),
        d = Math.sin(angle);
      const points = result.landmarks[0].map((p) => ({
        x: (x + (0.5 + (p.x - 0.5) * c - (p.y - 0.5) * d) * s) / w,
        y: (y + (0.5 + (p.x - 0.5) * d + (p.y - 0.5) * c) * s) / h,
        z: (p.z * s) / w,
      }));
      palms.push(
        pack(
          points,
          result.worldLandmarks[0].map((p) => ({
            x: p.x * c - p.y * d,
            y: p.x * d + p.y * c,
            z: p.z,
          }))
        )
      );
    }
  }
  return matchHands(body, palms, w, h).filter(Boolean);
}
