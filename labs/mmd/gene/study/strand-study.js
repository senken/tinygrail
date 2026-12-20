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
      if ($("zones").checked || !all) {
        model.locks.forEach(({ mesh }, k) => {
          if (solo)
            mesh.material = k !== i ? hidden : $("zones").checked ? colors[k] : mesh.material;
          else mesh.material = all ? colors[k] : k === i ? focus : muted;
        });
      }
      const index = all
        ? model.locks.findIndex((lock) => lock.kind === "face" && lock.id === 1)
        : i;
      const rig = model.rigs[index];
      draw($("patternView"), rig, coeffs?.[index] || zero());
      $("patternInfo").textContent =
        model.locks.length + " 片 · " + rig.title + " · 虚线为初始值，实线为当前值";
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

function draw(canvas, rig, coeff) {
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
  for (const [j, title] of ["展开轮廓", "径向弯曲", "扭转角度"].entries()) {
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
  g.beginPath();
  rows.forEach((p, i) => g.lineTo(100 + (85 * (p.across - p.w)) / width, y(i)));
  for (let i = rows.length - 1; i >= 0; i--)
    g.lineTo(100 + (85 * (rows[i].across + rows[i].w)) / width, y(i));
  g.closePath();
  g.fillStyle = "#7396e6";
  g.fill();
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
