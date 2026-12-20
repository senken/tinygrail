import * as T from "three";
import { sample, zero } from "./radial-hair.js";
import { capture, optimize } from "./strand-fit.js";

export function strandStudy(image, groups, cards, skin, preview) {
  const $ = (id) => document.getElementById(id);
  let current,
    model,
    settings,
    coeffs,
    job,
    snapshots = [],
    key;
  const tint = (color) => new T.MeshBasicMaterial({ color, side: T.DoubleSide });
  const colors = [],
    focus = tint(0xffad47),
    muted = tint(0x6475a2),
    hidden = new T.MeshBasicMaterial({ visible: false });
  const canvas = document.createElement("canvas");
  const tiles = [0, 45, 90, -45, -90, 180].map((angle) => {
    const button = document.createElement("button"),
      tile = document.createElement("canvas"),
      caption = document.createElement("span");
    button.dataset.yaw = angle;
    button.append(tile, caption);
    $("strandViews").append(button);
    return { angle, tile, caption };
  });
  function choose(i) {
    const value = snapshots[i];
    model.apply(value.pose);
    coeffs = value.coeffs;
    tiles.forEach(({ angle, tile, caption }, k) => {
      tile.height = tile.width = value.mask.height;
      tile.getContext("2d").putImageData(value.mask, -k * tile.width, 0);
      caption.textContent = angle + "° · " + (100 * value.iou[k]).toFixed(1) + "%";
    });
    $("strandStats").textContent =
      "拟合 " +
      percent(value.train) +
      ($("strandHold").checked ? " · 留出 ±45° " : " · 其中 ±45° ") +
      percent(value.check) +
      " · 截面重叠惩罚 " +
      value.overlaps.toFixed(1);
    Array.from($("strandRounds").children).forEach((b, k) => b.classList.toggle("active", k === i));
    preview();
  }
  function percent(x) {
    return (100 * x).toFixed(2) + "%";
  }
  function stop() {
    job = null;
    $("strandRun").textContent = "六视图拟合 · 6 轮";
    $("gpuRun").disabled = false;
  }
  function reset() {
    stop();
    if (model) model.apply(model.original);
    coeffs = null;
    model = null;
    snapshots = [];
    $("strandRounds").replaceChildren();
    $("strandResults").hidden = true;
    $("strandStatus").textContent = "";
  }
  $("strandHold").oninput = reset;
  $("fringeOnly").oninput = () => {
    if ($("fringeOnly").checked) $("lockSelect").value = "all";
  };
  $("lockSelect").oninput = () => {
    $("fringeOnly").checked = false;
  };
  $("strandRun").onclick = async () => {
    if (job) {
      stop();
      $("strandStatus").textContent = "已停止";
      return;
    }
    if (!current) return;
    reset();
    const token = (job = {});
    $("strandRun").textContent = "停止搜索";
    $("gpuRun").disabled = true;
    try {
      model = capture(current, cards, groups, skin(), settings);
      await optimize(
        model,
        image,
        canvas,
        (value) => {
          $("strandResults").hidden = false;
          $("strandStatus").title = value.device;
          $("strandStatus").textContent = value.trials + " 次试算";
          const button = document.createElement("button");
          button.textContent =
            (value.round ? "第 " + value.round + " 轮" : "基线") + " " + percent(value.train);
          button.onclick = () => choose(value.round);
          $("strandRounds").append(button);
          snapshots.push({
            ...value,
            mask: canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height),
          });
          choose(value.round);
        },
        () => job === token,
        $("strandHold").checked
      );
      if (job !== token) return;
      const pick = snapshots.reduce((best, v, i) => (v.cost < snapshots[best].cost ? i : best), 0);
      choose(pick);
      $("strandStatus").textContent += " · 推荐" + (pick ? "第 " + pick + " 轮" : "基线");
    } catch (error) {
      if (job === token) $("strandStatus").textContent = error.message;
      console.error(error);
    } finally {
      if (job === token) stop();
    }
  };
  return {
    reset,
    prepare(next) {
      if (next !== key) {
        reset();
        key = next;
      }
    },
    inspect() {
      if (!model?.rigs) return;
      const i = +$("lockSelect").value;
      const all = $("lockSelect").value === "all";
      $("solo").disabled = all;
      if (all) $("solo").checked = false;
      const solo = $("solo").checked;
      if (solo) {
        groups.crown.visible = false;
        model.locks[i].mesh.parent.visible = true;
      }
      const triple = $("fringeOnly").checked;
      if (triple) {
        groups.crown.visible = false;
        groups.bangs.visible = true;
      }
      const zones = $("zones").checked;
      if (triple || zones || !all) {
        model.locks.forEach(({ mesh, label }, k) => {
          if ((triple && label !== 1) || (solo && k !== i)) mesh.material = hidden;
          else if (!all && !solo) mesh.material = k === i ? focus : muted;
          else if (zones) mesh.material = colors[k];
        });
      }
      const index = all
        ? model.locks.findIndex((lock) => lock.kind === "face" && lock.id === 1)
        : i;
      const rig = model.rigs[index];
      const lock = model.locks[index];
      draw($("patternView"), rig, coeffs?.[index] || zero(), lock);
      $("patternInfo").textContent =
        (triple ? "中央三片" : model.locks.length + " 片") +
        " · " +
        rig.title +
        (rig.lean != null ? " · 方位 " + Math.round((rig.a * 180) / Math.PI) + "°" : "") +
        " · 虚线为初始值，实线为当前值";
    },
    connect(session, busy, config) {
      settings = config;
      $("patternPanel").hidden = !settings;
      if (settings && !model) {
        model = capture(session, cards, groups, skin(), settings);
        model.apply(model.baseline);
        if (!colors.length) {
          $("lockSelect").add(new Option("全部发片", "all"));
          model.rigs.forEach((rig, i) => {
            colors.push(tint(new T.Color().setHSL((0.55 + i * 0.382) % 1, 0.6, 0.56)));
            $("lockSelect").add(new Option(rig.title, i));
          });
        }
      }
      current = session;
      $("strandPanel").hidden = !session;
      $("strandRun").disabled = !!busy;
    },
  };
}

// Draw the current UVs on the flat paper silhouette, before any bend
// or twist. Cache by UV attribute so switching mappings preserves the pose.
const flatViews = new WeakMap(),
  sources = new WeakMap();
function flatView(mesh, rows) {
  const uv = mesh.geometry.attributes.uv;
  if (flatViews.has(uv)) return flatViews.get(uv);
  const image = mesh.userData.paint.map.image;
  if (!sources.has(image)) {
    const c = document.createElement("canvas");
    c.width = image.width;
    c.height = image.height;
    const ctx = c.getContext("2d");
    ctx.drawImage(image, 0, 0);
    sources.set(image, ctx.getImageData(0, 0, c.width, c.height).data);
  }
  const pixels = sources.get(image),
    view = document.createElement("canvas");
  view.width = 170;
  view.height = 202;
  const ctx = view.getContext("2d"),
    frame = ctx.createImageData(view.width, view.height);
  const peak = Math.max(...rows.map((p) => p.w));
  const cols = uv.count / rows.length;
  for (let y = 0; y < view.height; y++) {
    const q = ((y + 0.5) * (rows.length - 1)) / view.height,
      j = Math.floor(q),
      f = q - j;
    const half = (85 * (rows[j].w * (1 - f) + rows[j + 1].w * f)) / peak;
    // Interpolate the UV grid at this row, including the interior ink anchors.
    const at = (i, axis) =>
      uv.array[2 * (j * cols + i) + axis] * (1 - f) + uv.array[2 * ((j + 1) * cols + i) + axis] * f;

    for (let x = 0; x < view.width; x++) {
      const s = 0.5 + (x + 0.5 - 85) / (2 * half);
      if (s < 0 || s > 1) continue;
      const k = s * (cols - 1),
        lo = Math.min(cols - 2, Math.floor(k)),
        u = k - lo;
      const coord = (axis) => at(lo, axis) * (1 - u) + at(lo + 1, axis) * u;
      const i =
        4 *
        (Math.floor(coord(0) * image.width) + Math.floor(coord(1) * image.height) * image.width);
      frame.data.set(pixels.subarray(i, i + 4), 4 * (y * view.width + x));
    }
  }
  ctx.putImageData(frame, 0, 0);
  flatViews.set(uv, view);
  return view;
}
function draw(canvas, rig, coeff, lock) {
  const g = canvas.getContext("2d"),
    rows = sample(rig, coeff),
    base = rig.points;
  g.fillStyle = "#101d32";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.font = "22px system-ui";
  g.textAlign = "center";
  const width = Math.max(...rows.map((p) => Math.abs(p.across) + p.w));
  const radii = [...rows, ...base].map((p) => p.r),
    start = Math.min(0, ...radii),
    span = Math.max(1, Math.max(...radii) - start);
  const turn = Math.max(0.1, ...[...rows, ...base].map((p) => Math.abs(p.spin)));
  const y = (i) => 48 + (201 * i) / (rows.length - 1);
  for (const [j, title] of [
    rig.lean != null ? "展开纹理" : "展开轮廓",
    "径向弯曲",
    "扭转角度",
  ].entries()) {
    const x = 100 + j * 200;
    g.fillStyle = "#dae7fb";
    g.fillText(title, x, 30);
    g.strokeStyle = "#425776";
    g.lineWidth = 1.6;
    g.beginPath();
    g.moveTo(x, 44);
    g.lineTo(x, 253);
    g.stroke();
  }
  if (rig.lean != null) {
    const w = lock.kind === "curl" ? 76 : 122;
    g.drawImage(flatView(lock.mesh, rows), 100 - w / 2, 48, w, 202);
  } else {
    g.beginPath();
    rows.forEach((p, i) => g.lineTo(100 + (85 * (p.across - p.w)) / width, y(i)));
    for (let i = rows.length - 1; i >= 0; i--)
      g.lineTo(100 + (85 * (rows[i].across + rows[i].w)) / width, y(i));
    g.closePath();
    g.fillStyle = "#7396e6";
    g.fill();
  }
  for (const [i, seq] of [base, rows].entries()) {
    g.setLineDash(i ? [] : [8, 6]);
    g.lineWidth = i ? 3 : 5;
    for (const axis of [0, 1]) {
      g.strokeStyle = i ? (axis ? "#ffbc71" : "#73e2dc") : "#9eaecb";
      g.beginPath();
      seq.forEach((p, j) =>
        g.lineTo(
          axis ? 500 + (85 * p.spin) / turn : 300 + 80 * ((2 * (p.r - start)) / span - 1),
          y(j)
        )
      );
      g.stroke();
    }
  }
  g.setLineDash([]);
  g.font = "21px system-ui";
  const extent = (values, unit = "") =>
    [Math.min(...values), Math.max(...values)].map((v) => Math.round(v) + unit).join(" ~ ");
  g.fillStyle = "#acbefa";
  g.fillText("最宽 " + Math.round(2 * Math.max(...rows.map((p) => p.w))), 100, 285);
  g.fillStyle = "#73e2dc";
  g.fillText(extent(rows.map((p) => p.r)), 300, 285);
  g.fillStyle = "#ffbc71";
  g.fillText(
    extent(
      rows.map((p) => (p.spin * 180) / Math.PI),
      "°"
    ),
    500,
    285
  );
}
