import { capture, optimize } from "./strand-fit.js";

export function strandStudy(image, groups, cards, skin, preview) {
  const $ = (id) => document.getElementById(id);
  let current,
    model,
    job,
    snapshots = [],
    key;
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
    $("strandRun").textContent = "六视图扭转搜索 · 6 轮";
    $("gpuRun").disabled = false;
  }
  function reset() {
    stop();
    if (model) model.apply(model.baseline);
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
      model = capture(current, cards, groups, skin());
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
    connect(session, busy) {
      current = session;
      $("strandPanel").hidden = !session;
      $("strandRun").disabled = !!busy;
    },
  };
}
