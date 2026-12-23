import { visibleLocks } from "./visible-locks.js";
import { hairCenters } from "./fringe-gpu.js";

function canvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c.getContext("2d", { willReadFrequently: true });
}

// Use the same orthographic registration as strand-mask, but compare
// rendered colour frames, including the occluding face and translucent edges.
function paired(image, capture, i) {
  const { box, size, center } = capture(i);
  const rear = i === 6,
    w = rear ? 400 : 512,
    h = rear ? 240 : 512;
  const x = rear ? -200 * 2.36 : -hairCenters[i] * 1.35;
  const drop = rear ? 230 * 2.36 - 30 : 396 - 1.35 * (388 - (i >= 3 ? 12 : 0));
  const scale = box.width / size,
    pitch = rear ? 2.36 : 1.35;
  const draw = canvas(w, h),
    ref = canvas(w, h);
  draw.drawImage(
    box,
    (size / 2 + x) * scale,
    (size / 2 - center + drop) * scale,
    w * pitch * scale,
    h * pitch * scale,
    0,
    0,
    w,
    h
  );
  if (rear) ref.drawImage(image.sheet, 1034, 320, w, h, 0, 0, w, h);
  else ref.drawImage(image.six, (i % 3) * w, Math.floor(i / 3) * h, w, h, 0, 0, w, h);
  return { ref: ref.canvas, render: draw.canvas, delta: distance(ref, draw, rear) };
}

// Soft blue coverage is a secondary guard against a critique moving
// the visible edge the wrong way. Exclude the cropped bottom background.
function distance(ref, render, rear) {
  const w = ref.canvas.width,
    h = rear ? 218 : 485;
  function read(ctx) {
    const data = ctx.getImageData(0, 0, w, h).data;
    const blue = new Uint8Array(w * h);
    for (let i = 0; i < blue.length; i++) {
      const r = data[4 * i],
        g = data[4 * i + 1],
        b = data[4 * i + 2];
      blue[i] = +(
        b > r + 30 &&
        b > g + 18 &&
        r < 180 &&
        b > (rear ? 108 : 66) &&
        (!rear || g > 56)
      );
    }
    return blue;
  }
  const a = read(ref),
    b = read(render);
  let diff = 0,
    total = 0;
  for (let i = 0; i < a.length; i++) {
    diff += a[i] ^ b[i];
    total += a[i] | b[i];
  }
  return diff / Math.max(1, total);
}

export function frames(image, model, pose, views, capture, restore) {
  model.apply(pose);
  try {
    return views.map((i) => ({ i, ...paired(image, capture, i) }));
  } finally {
    restore();
  }
}

// Zoom in on a few weak labelled regions. A side view withheld from
// fitting must not influence the crop selection or enter a model prompt.
export function closeups(image, model, before, pieces) {
  const out = [],
    seen = new Set();
  const labels = visibleLocks(image.six);
  for (const { view, tag, iou, union } of pieces.slice().sort((a, b) => a.iou - b.iou)) {
    const frame = before.find((f) => f.i === view);
    if (!frame || iou > 0.68 || union < 50) continue;
    const rig = model.rigs[model.locks.findIndex((l) => l.tag === tag)];
    const family = rig?.layer || rig?.kind;
    const guide = labels.find((l) => l.view === view && l.tag === tag);
    if (!guide || !family || seen.has(family)) continue;
    const { rows } = guide;
    const left = Math.min(...rows.map((a) => a[1])),
      right = Math.max(...rows.map((a) => a[2]));
    const size = Math.min(352, Math.max(190, rows.length + 52, right - left + 72));
    const start = (mid) => Math.min(512 - size, Math.max(0, Math.round(mid - size / 2)));
    const x = start((left + right) / 2),
      y = start(rows[0][0] + rows.length / 2);
    function crop(c) {
      const g = canvas(size, size);
      g.drawImage(c, x, y, size, size, 0, 0, size, size);
      return g.canvas;
    }
    seen.add(family);
    out.push({
      i: view,
      crop: { part: rig.title, tag, x, y, size, iou },
      ref: crop(frame.ref),
      render: crop(frame.render),
    });
    if (out.length === 3) break;
  }
  return out;
}
export function board(rows, third = null) {
  const w = 416;
  const height = (r) => Math.round((w * r.ref.height) / r.ref.width);
  const ctx = canvas(
    (third ? 3 : 2) * (w + 4),
    rows.reduce((h, r) => h + height(r) + 4, 0)
  );
  ctx.fillStyle = "#828995";
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  let y = 0;
  for (const row of rows) {
    const cols = [row.ref, row.render];
    if (third) cols.push(third.find((r) => r.i === row.i).render);
    cols.forEach((col, k) => ctx.drawImage(col, 2 + k * (w + 4), y + 2, w, height(row)));
    y += height(row) + 4;
  }
  return ctx.canvas.toDataURL("image/jpeg", 0.95);
}
export function viewGroups(holdout) {
  return [holdout ? [0] : [0, 1, 3], [2, 4], [5, 6]];
}
export async function ask(board, vote, signal, remote = false, curl = false) {
  const local = ["localhost", "127.0.0.1"].includes(location.hostname);
  const endpoint = local
    ? "http://127.0.0.1:" + (remote ? 4191 : 4189) + "/vision/review"
    : remote
      ? "/vision/strata"
      : "/vision/local";
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ board, vote, curl }),
    signal,
  });
  if (res.status === 404) throw Error("本地服务未更新，请重启 node serve.mjs");
  const result = await res.json();
  if (!res.ok) throw Error(result.error || "视觉服务不可用");
  return result;
}

// Render the withheld views only after search and voting are complete.
// The report embeds pixels and text so it works offline without a server.
export function comparison(html, report, snapshots, image, model, capture, restore) {
  const all = viewGroups(false)
    .flat()
    .sort((a, b) => a - b);
  const shots = (pose) => frames(image, model, pose, all, capture, restore);
  const last = snapshots.at(-1);
  const vision = snapshots.find((s) => s.review?.pass === "视觉");
  const geometry = shots(snapshots[snapshots.indexOf(vision) - 1].pose);
  const encode = (rows) => rows.map((r) => r.render.toDataURL());
  const data = {
    holdout: report.holdout,
    issues: report.issues,
    base: report.passes.at(-1).result,
    vision: report.vision,
    ref: geometry.map((r) => r.ref.toDataURL()),
    geometry: encode(geometry),
    after: encode(shots(vision.pose)),
    repaired: encode(shots(last.pose)),
    surface: report.surface,
    fixed: vision.controlPose && encode(shots(vision.controlPose)),
  };
  return html.replace("__REVIEW_DATA__", () => JSON.stringify(data).replaceAll("<", "\\u003c"));
}
