import { comparison, ask } from "./vision-boards.js";
import { viewName } from "./hair-critic.js";
import { review } from "./hair-review.js";
import { traceFront } from "./front-outline.js";
import * as T from "three";
import { sample, zero, meridian } from "./radial-hair.js";
import { capture, optimize } from "./strand-fit.js";

export function strandStudy(
  image,
  groups,
  ribbons,
  skin,
  preview,
  captureHair,
  dirty,
  initialWidths = []
) {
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
  const tiles = [0, 45, 90, -45, -90, 180, 180, 90].map((angle, i) => {
    const button = document.createElement("button"),
      tile = document.createElement("canvas"),
      caption = document.createElement("span");
    button.dataset.yaw = angle;
    button.append(tile, caption);
    $(i < 6 ? "strandViews" : "tailViews").append(button);
    return { angle, tile, caption };
  });
  const dialog = $("frontDialog");
  let selected, report, initialPick;
  const drawFront = () => {
    const view = +$("traceAngle").value;
    $("traceBrow").disabled = view === 5;
    const selector = $("tracePiece");
    const options = selected.pieces.filter((p) => p.view === view).sort((a, b) => a.tag - b.tag);
    const chosen =
      selector.dataset.view === String(view) && options.some((p) => p.tag === +selector.value)
        ? +selector.value
        : 0;
    selector.dataset.view = String(view);
    $("pieceLegend").hidden = !options.length;
    selector.replaceChildren(
      new Option("选择发束检查", "0"),
      ...options.map(({ tag, iou }) => {
        const index = model.locks.findIndex((l) => l.tag === tag);
        return new Option(model.rigs[index].title + " · " + percent(iou), String(tag));
      })
    );
    selector.value = String(chosen);
    const side = selected.sideIoU && (view === 2 || view === 4);
    $("sweepLegend").hidden = !side || !!chosen;
    const { mae, count, rearMae } = traceFront(
      $("frontTrace"),
      image.six,
      model,
      $("arcPaths").checked,
      view,
      $("traceBrow").checked,
      $("traceSweep").checked && !chosen,
      chosen
    );
    $("nativeEdge").textContent =
      "原图复核 · 512 × 512 · " +
      count +
      " 个边缘采样点 · 外缘平均偏差 " +
      mae.toFixed(2) +
      " px" +
      (rearMae == null ? "" : " · 后脑外缘 " + rearMae.toFixed(2) + " px") +
      (model.rigs && view !== 5
        ? " · 额前错位 " + selected.brow[view] + " 像素（192 × 192 遮罩）"
        : "") +
      (chosen ? " · 所选发束局部 IoU " + percent(options.find((p) => p.tag === chosen).iou) : "") +
      (side ? " · 侧后主发束可见区 IoU " + percent(selected.sideIoU[view === 2 ? 0 : 1]) : "");
  };
  $("frontInspect").onclick = () => {
    $("arcLegend").hidden = !model.rigs;
    $("tracePiece").value = "0";
    $("traceAngle").value = $("hairRef").dataset.view;
    drawFront();
    dialog.showModal();
  };
  $("closeFront").onclick = () => dialog.close();
  $("arcPaths").oninput =
    $("traceBrow").oninput =
    $("tracePiece").oninput =
    $("traceSweep").oninput =
    $("traceAngle").oninput =
      (e) => {
        e.stopPropagation();
        drawFront();
      };
  const widths = new Map(initialWidths);
  const controls = Array.from({ length: 4 }, (_, k) => $("width" + k));
  const pairKey = (a, b) => a + "-" + b;
  function showWidths(rig, index) {
    const manual = widths.get(index);
    controls.forEach((el, k) => {
      el.value = manual?.[k] ?? 100;
      $("widthOut" + k).value = el.value + "%";
    });
    const rows = sample(rig, coeffs?.[index] || zero(), selected?.details?.[index]);
    const values = [0.18, 0.43, 0.68, 0.93].map((t) =>
      Math.round(rows[Math.round(t * (rows.length - 1))].w * 2)
    );
    $("widthInfo").textContent = "当前展开宽度（模型单位） " + values.join(" / ");
  }
  controls.forEach(
    (el) =>
      (el.oninput = () => {
        widths.set(
          +$("lockSelect").value,
          controls.map((c) => +c.value)
        );
        reset();
      })
  );
  $("resetWidths").onclick = () => {
    dirty();
    widths.delete(+$("lockSelect").value);
    reset();
    preview();
  };
  $("reset").addEventListener("click", () => {
    widths.clear();
    reset();
  });
  function showContacts(result) {
    const fine = result.review?.validation || result.surface?.validation;
    const m = fine || result.rear;
    $("rearAudit").hidden = !m;
    if (!m) return;
    $("rearCount").textContent =
      (fine ? "2 单位错位复测 · " : "8 单位横切 · ") +
      "后发相交采样 " +
      m.hits +
      " · 背面可见 " +
      m.visible.length +
      " · 遮挡 " +
      (m.hits - m.visible.length);
    const sel = $("rearPair"),
      old = sel.value;
    sel.replaceChildren(new Option("全部后发 · 选择相交的两片查看", ""));
    for (const { a, b, visible } of m.pairs) {
      if (visible)
        sel.add(
          new Option(
            model.rigs[a].title + " × " + model.rigs[b].title + " · " + visible,
            pairKey(a, b)
          )
        );
    }
    if (Array.from(sel.options).some((o) => o.value === old)) sel.value = old;
  }
  function backView() {
    $("solo").checked = $("coilFocus").checked = $("fringeOnly").checked = false;
    $("layerSelect").value = $("lockSelect").value = "all";
    $("hairAngle").value = 180;
  }
  $("rearInspect").onclick = backView;
  $("showCuts").oninput = () => {
    if ($("showCuts").checked) backView();
  };
  $("rearPair").oninput = backView;
  function mark(ctx, camera) {
    if (!selected?.rear || !$("showCuts").checked || $("solo").checked || $("fringeOnly").checked)
      return;
    const filter = $("rearPair").value;
    if (!filter && camera.position.z >= 0) return;
    const v = new T.Vector3();
    ctx.save();
    ctx.fillStyle = "#ff8c28";
    ctx.strokeStyle = "#623521";
    ctx.lineWidth = 1.7;
    for (const [i, j, x, h, d] of (
      selected.review?.validation ||
      selected.surface?.validation ||
      selected.rear
    ).visible) {
      if (filter && filter !== pairKey(i, j)) continue;
      if (!model.locks[i].mesh.material.visible || !model.locks[j].mesh.material.visible) continue;
      v.set(x, 226 - h, -d).project(camera);
      ctx.beginPath();
      ctx.arc(
        ((v.x + 1) * ctx.canvas.width) / 2,
        ((1 - v.y) * ctx.canvas.height) / 2,
        5,
        0,
        Math.PI * 2
      );
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }
  function inspectLock(id) {
    $("lockSelect").value = id;
    $("lockSelect").oninput();
    $("solo").checked = id !== "all";
    $("coilFocus").checked = false;
    preview();
  }
  $("surfaceAll").onclick = () => inspectLock("all");
  function showSurfaces(value) {
    const surface = value.review?.locks ? value.review : value.surface;
    $("surfacePanel").hidden = !surface;
    if (!surface) return;
    const before = report?.surface.initial || surface;
    const delta = (k) => before[k] + " → " + surface[k];
    $("surfaceInfo").textContent = [
      "全长检查 " + surface.locks.length + " 束 · 超限 " + delta("flagged") + " 束",
      "4 单位横切 · 后发相交 " + delta("hits"),
      "背面可见 " + delta("back") + " · 斜后方 " + delta("left") + " / " + delta("right"),
      ...(surface.validation && before.validation
        ? [
            "2 单位错位复测 · 背面可见 " +
              before.validation.visible.length +
              " → " +
              surface.validation.visible.length +
              " · 斜后方 ±30° " +
              before.validation.left +
              " → " +
              surface.validation.left +
              " / " +
              before.validation.right +
              " → " +
              surface.validation.right,
          ]
        : []),
      "列表依次显示最大面夹角、边缘转角、转向变化",
    ].join("\n");
    const list = $("surfaceList");
    list.replaceChildren();
    const order = (q) =>
      (q.reason ? 4 : 0) +
      (before.locks[q.i].reason ? 2 : 0) +
      (value.details?.[q.i]?.repairs?.length ? 1 : 0);
    for (const q of surface.locks
      .slice()
      .sort((a, b) => order(b) - order(a) || b.normal - a.normal)) {
      const b = document.createElement("button");
      const old = before.locks[q.i];
      const flag = q.reason
        ? " · " + q.reason
        : old.reason
          ? " · 已修正"
          : order(q)
            ? " · 已调整"
            : "";
      b.textContent =
        q.name +
        flag +
        "　" +
        [q.normal, q.rail, q.jump].map((x) => x.toFixed(1) + "°").join(" / ");
      b.style.textAlign = "left";
      b.title = "调整前最大面夹角 " + old.normal.toFixed(1) + "°";
      b.onclick = () => inspectLock(String(q.i));
      list.append(b);
    }
  }
  function showReview(value) {
    showSurfaces(value);
    const panel = $("reviewPanel");
    if (panel.hidden) return;
    const round = value.review;
    for (const b of $("reviewRounds").children)
      b.classList.toggle("active", b.dataset.index === String(snapshots.indexOf(value)));
    if (!round && value !== snapshots[initialPick]) {
      $("reviewInfo").textContent = "正在查看初拟合，点击精修轮次对比";
      $("reviewLog").textContent = "";
      return;
    }
    const base = snapshots[initialPick];
    const d = round?.result.local ?? base.local;
    const fmt = (x) => (x == null ? "未识别" : x.toFixed(2));
    const pair = (k) => fmt(base.local[k]) + " → " + fmt(d[k]);
    $("reviewInfo").textContent = [
      "±45° 双侧外缘 " + fmt(base.obliqueError) + " → " + fmt(value.obliqueError) + " px",
      "长鬓发锚点偏差 " + pair("hookPx") + " px",
      "后发下缘偏差 " + pair("outlinePx") + " px",
      "局部起伏 " + pair("ripplePx") + " px（参考 " + fmt(d.referenceRipple) + "）",
      "后发平均回勾高度 " + pair("returnPx") + " px",
      "鬓角分叉深度（模板） " + pair("notchUnits") + " 模型单位",
      "8 单位背面可见相交采样 " + base.rear.visible.length + " → " + value.rear.visible.length,
      ...(report?.issues?.length ? ["最终结果待复核 · " + report.issues.join("、")] : []),
    ].join("\n");
    $("reviewLog").textContent = round
      ? [
          round.trials + " 个候选 · 采纳 " + round.changes.length + " 组",
          ...round.changes.map((v) => v.names.join("、")),
          ...Object.entries(round.rejected).map(([k, v]) => k + " · 淘汰 " + v + " 个"),
          "其余候选未胜过同组最优解",
        ].join("\n")
      : "精修前选用六轮搜索中的推荐结果。回勾高度按中心线投影测量，分叉由模板指定。";
  }
  function showVision(data, previous) {
    $("visionPanel").hidden = false;
    $("visionSave").hidden = !!data.error;
    $("visionTitle").textContent =
      (data.topology ? "卷梢重建" : "视觉评审") + " · " + (data.model || "未完成");
    const stat = $("visionStats"),
      log = $("visionLog");
    log.textContent = "";
    if (data.error) {
      stat.textContent = "视觉评审未完成，保留自动精修结果。" + data.error;
      return;
    }
    const mean = (o) => Object.values(o).reduce((a, b) => a + b, 0) / Object.keys(o).length;
    const fmt = (x) => x.toFixed(2);
    const delta = (x, y) =>
      x == null || y == null ? "无有效匹配" : fmt(x) + " → " + fmt(y) + " px";
    const local = data.topology
      ? [
          "中心线偏差 " + delta(data.initial.center, data.final.center),
          "投影半宽偏差 " + delta(data.initial.width, data.final.width),
          ...data.traces
            .filter((t) => t.rebuilt || t.warning)
            .map((t) => {
              const q = data.final.errors.find((x) => x.i === t.i).quality;
              return (
                t.name +
                (t.warning ? " · 原网格待复核（" + t.warning + "）" : "") +
                " · 最大面夹角 " +
                fmt(q.normal) +
                "° · 边缘转角 " +
                fmt(q.rail) +
                "°"
              );
            }),
          ...data.rounds.map(
            (r) =>
              "第 " +
              r.pass +
              " 轮 · " +
              r.changes.length +
              " 组调整 · 中心线 " +
              fmt(r.center) +
              " px"
          ),
          "保留 " +
            data.traces.filter((t) => t.rebuilt).length +
            " / " +
            data.traces.length +
            " 处重建",
        ]
      : [];
    stat.textContent = [
      ...local,
      data.views.length + " 张对照图 · " + data.trials + " 个候选",
      "参与拟合视角 IoU " + percent(previous.train) + " → " + percent(data.result.train),
      "带材质蓝色区域重合 " + percent(mean(data.before)) + " → " + percent(mean(data.after)),
      "斜视外缘 " + fmt(previous.obliqueError) + " → " + fmt(data.result.obliqueError) + " px",
      data.rollback
        ? "两次复核均倾向原方案，已回退"
        : data.changes.length
          ? "保留 " + data.changes.length + " 组修改"
          : "未发现通过复测的改善",
      ...(data.control
        ? ["固定规则对照 · " + data.control.trials + " 次 · " + percent(data.control.train)]
        : []),
      ...data.changes.map((c) => c.title + " · " + c.names.join("、")),
    ].join("\n");
    log.textContent = [
      ...data.views.flatMap(({ i, findings, crop, pass }) => [
        viewName(i) +
          (pass ? " · 第 " + pass + " 轮复查" : "") +
          (crop ? " · 放大 " + crop.part : "") +
          " · 蓝区重合 " +
          percent(data.before[viewName(i)]) +
          " → " +
          percent(data.after[viewName(i)]),
        ...findings.map((f) => "· " + f.evidence),
      ]),
      ...data.votes.map(
        (v) =>
          (v.reverse ? "交换后" : "首次") +
          " · " +
          { before: "倾向原方案", after: "倾向新方案", tie: "难分优劣" }[v.winner] +
          "\n" +
          v.evidence
      ),
      "意见由所选视觉模型生成，可能误判部位和方向。只对通过复测的参数生效。",
    ].join("\n");
  }
  function addReviewButton(title, index) {
    const b = document.createElement("button");
    b.textContent = title;
    b.dataset.index = index;
    b.onclick = () => choose(index);
    $("reviewRounds").append(b);
  }
  function download(name, content, type) {
    const link = document.createElement("a");
    link.download = name;
    link.href = URL.createObjectURL(new Blob([content], { type }));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }
  function restorePose() {
    model.apply(selected.pose);
    preview();
  }
  $("visionSave").onclick = async () => {
    const saved = report;
    $("visionSave").disabled = true;
    try {
      const page = await fetch("gene/study/vision-report.html");
      if (!page.ok) throw Error("无法加载对照页模板");
      const html = await page.text();
      if (saved !== report) return;
      const result = comparison(html, report, snapshots, image, model, captureHair, restorePose);
      download("hair-compare.html", result, "text/html;charset=utf-8");
    } catch (e) {
      $("strandStatus").textContent = "对照页生成失败 · " + e.message;
    } finally {
      $("visionSave").disabled = false;
    }
  };
  $("reviewSave").onclick = () => {
    if (report) download("hair-review.json", JSON.stringify(report, null, 2), "application/json");
  };
  $("reviewMesh").onclick = async () => {
    const source = model,
      checkpoint = selected;
    $("reviewMesh").disabled = true;
    try {
      const { exportHair } = await import("./hair-export.js");
      if (source !== model || checkpoint !== selected) return;
      download("hair.glb", await exportHair(model), "model/gltf-binary");
    } catch (e) {
      $("strandStatus").textContent = "导出失败 · " + e.message;
      console.error(e);
    } finally {
      $("reviewMesh").disabled = false;
    }
  };
  function choose(i) {
    dirty();
    const value = (selected = snapshots[i]);
    model.apply(value.pose);
    if (dialog.open) drawFront();
    coeffs = value.coeffs;
    showContacts(value);
    showReview(value);
    tiles.forEach(({ angle, tile, caption }, k) => {
      tile.height = tile.width = value.mask.height;
      tile.getContext("2d").putImageData(value.mask, -k * tile.width, 0);
      caption.textContent =
        (k < 6 ? "" : "发尾 ") + angle + "° · " + (100 * value.iou[k]).toFixed(1) + "%";
    });
    $("pieceHint").hidden = !value.pieces.length;
    $("strandStats").textContent =
      "拟合 " +
      percent(value.train) +
      ($("strandHold").checked ? " · 留出 ±45° " : " · 其中 ±45° ") +
      percent(value.check) +
      (value.layers ? " · 预设层序反转 " + value.layers.reversed + "/" + value.layers.cuts : "") +
      " · 三视图发尾 " +
      percent(value.tail) +
      " · 正面外缘平均偏差 " +
      value.frontError.toFixed(2) +
      " px" +
      " · 两侧后缘平均偏差 " +
      value.profileError.toFixed(2) +
      " px" +
      (value.layers
        ? " · 斜视双侧 " +
          value.obliqueError.toFixed(2) +
          " px · 背面双侧 " +
          value.backError.toFixed(2) +
          " px · 正面额前错位 " +
          value.brow[0] +
          " 像素（192 × 192 遮罩）"
        : "") +
      (value.sideIoU
        ? " · 侧后主发束可见区 IoU +90° " +
          percent(value.sideIoU[0]) +
          " / −90° " +
          percent(value.sideIoU[1])
        : "") +
      (value.pieces.length
        ? " · " +
          value.pieces.length +
          " 个发束可见区平均 IoU " +
          percent(value.pieces.reduce((s, p) => s + p.iou, 0) / value.pieces.length)
        : "") +
      " · 截面接近量 " +
      value.overlaps.toFixed(1) +
      (value.intrusion == null
        ? ""
        : " · 身体及服装最大侵入 " + value.intrusion.toFixed(1) + "（顶点采样）");
    Array.from($("strandRounds").children).forEach((b, k) => b.classList.toggle("active", k === i));
    preview();
  }
  function percent(x) {
    return (100 * x).toFixed(2) + "%";
  }
  function stop() {
    job?.abort();
    job = null;
    $("strandVision").textContent = "视觉评审精修";
    $("strandCurls").textContent = "卷梢重建 · 3 轮";
    $("criticModel").disabled = false;
    $("strandAuto").textContent = "自动迭代精修";
    $("strandRun").textContent = "六视图拟合 · 6 轮";
    $("gpuRun").disabled = false;
  }
  function reset() {
    stop();
    if (model) {
      model.apply(model.original);
      for (const lock of model.locks) {
        lock.surface?.geometry.dispose();
        lock.tip?.surface.geometry.dispose();
      }
    }
    coeffs = null;
    $("rearPair").replaceChildren();
    if (dialog.open) dialog.close();
    model = null;
    selected = report = null;
    $("reviewSave").disabled = true;
    $("reviewPanel").hidden = true;
    $("visionPanel").hidden = true;
    $("reviewRounds").replaceChildren();
    snapshots = [];
    $("strandRounds").replaceChildren();
    $("strandResults").hidden = true;
    $("strandStatus").textContent = "";
  }
  $("fitPieces").oninput = $("strandHold").oninput = $("strandSeparation").oninput = reset;
  $("coilFocus").oninput = () => {
    if ($("coilFocus").checked) $("solo").checked = true;
  };
  $("layerSelect").oninput = () => {
    $("rearPair").value = "";
    $("fringeOnly").checked = false;
    $("lockSelect").value = "all";
  };
  $("fringeOnly").oninput = () => {
    $("rearPair").value = "";
    $("layerSelect").value = "all";
    if ($("fringeOnly").checked) $("lockSelect").value = "all";
  };
  $("lockSelect").oninput = () => {
    $("rearPair").value = "";
    $("layerSelect").value = "all";
    $("fringeOnly").checked = false;
  };
  $("strandRun").onclick = () => run(false);
  $("strandAuto").onclick = () => run(true);
  $("strandVision").onclick = () => run(true, true);
  $("strandCurls").onclick = () => run(true, true, true);
  async function run(auto, useVision = false, curls = false) {
    if (job) {
      stop();
      $("strandStatus").textContent = "已停止";
      return;
    }
    if (!current) return;
    reset();
    const token = (job = new AbortController());
    const remote = $("criticModel").value === "strata";
    $("criticModel").disabled = true;
    if (curls) $("strandCurls").textContent = "停止重建";
    else if (useVision) $("strandVision").textContent = "停止评审";
    $("strandRun").textContent = "停止搜索";
    if (auto) $("strandAuto").textContent = "停止精修";
    $("gpuRun").disabled = true;
    try {
      model = capture(
        current,
        settings ? ribbons.radialCards : ribbons.cards,
        groups,
        skin(),
        settings
      );
      model.fitPieces = $("fitPieces").checked;
      if (settings) model.separation = +$("strandSeparation").value;
      await optimize(
        model,
        image,
        canvas,
        (value) => {
          $("strandResults").hidden = false;
          $("strandStatus").title = value.device;
          $("strandStatus").textContent =
            value.trials +
            " 次试算" +
            (value.rear?.jointTrials ? " · 其中联合 " + value.rear.jointTrials + " 次" : "");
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
      if (auto && model.rigs) {
        initialPick = pick;
        const base = snapshots[pick];
        $("strandStatus").textContent = "正在复测局部几何…";
        const result = await review(
          model,
          image,
          canvas,
          base,
          $("strandHold").checked,
          () => job === token,
          (value, initial) => {
            if ($("reviewPanel").hidden) {
              base.local = initial.local;
              $("reviewPanel").hidden = false;
              addReviewButton("精修前 · 第 " + pick + " 轮", pick);
            }
            const index = snapshots.length;
            addReviewButton(
              (value.review.locks
                ? value.review.pass
                : value.review.pass === "视觉"
                  ? "视觉复测"
                  : "精修 " + value.review.pass) +
                " · " +
                percent(value.train),
              index
            );
            snapshots.push({
              ...value,
              mask: canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height),
            });
            choose(index);
            $("strandStatus").textContent = value.review.locks
              ? value.review.pass + " · 超限 " + value.review.flagged + " 束"
              : "已复测第 " + value.review.pass + " 轮";
          },
          useVision
            ? {
                capture: captureHair,
                curls,
                remote,
                request: (image, vote, signal) => ask(image, vote, signal, remote, curls),
                control: new URLSearchParams(location.search).get("control") === "1",
                restore: restorePose,
                signal: token.signal,
                status: (s) => {
                  $("strandStatus").textContent = s;
                },
              }
            : undefined
        );
        if (job !== token) return;
        const { field, widths, ...config } = settings;
        report = {
          ...result,
          initialRound: pick,
          settings: {
            ...config,
            widths: Object.fromEntries(widths),
            separation: model.separation,
            fitPieces: model.fitPieces,
          },
        };
        snapshots.at(-1 - report.surface.rounds.length).surface = report.surface.initial;
        if (report.vision) showVision(report.vision, report.passes.at(-1).result);
        $("reviewSave").disabled = false;
        choose(snapshots.length - 1);
        $("strandStatus").textContent =
          "已完成全发片复查 · " +
          report.surface.trials +
          " 次试算 · 待复核 " +
          report.surface.final.flagged +
          " 束";
      } else $("strandStatus").textContent += " · 推荐" + (pick ? "第 " + pick + " 轮" : "基线");
    } catch (error) {
      if (job === token) $("strandStatus").textContent = error.message;
      console.error(error);
    } finally {
      if (job === token) stop();
    }
  }
  return {
    reset,
    mark,
    checkpoint() {
      if (job) throw Error("请等待拟合结束或停止搜索后再保存");
      const state = { widths: Array.from(widths) };
      if (selected) {
        const { pose, coeffs, details, round } = selected;
        Object.assign(state, { pose, coeffs, details, round });
      }
      return state;
    },
    resume(state) {
      if (!state?.pose) return;
      if (!model && current) model = capture(current, ribbons.cards, groups, skin(), settings);
      if (!model || state.pose.length !== model.locks.length)
        throw Error("已保存发束与当前结构不匹配");
      model.apply(state.pose);
      selected = state;
      coeffs = state.coeffs;
      $("strandStatus").textContent = "已恢复保存的发束控制点 · " + state.pose.length + " 束";
    },
    painted() {
      if (!model?.rigs) return;
      return [
        { mesh: groups.crown.children[0], name: "发帽" },
        ...model.locks.map(({ mesh, surface }, i) => ({
          mesh,
          geometry: surface?.render(),
          name: model.rigs[i].title,
        })),
      ];
    },
    prepare(next) {
      if (next !== key) {
        reset();
        key = next;
      }
    },
    display(capturing) {
      if (!model?.rigs || (!capturing && $("thinPreview").checked)) return;
      for (const lock of model.locks)
        if (lock.surface) {
          const geo = lock.surface.render();
          lock.control = lock.mesh.geometry;
          lock.mesh.geometry = geo;
        }
    },
    restore() {
      for (const lock of model?.locks ?? [])
        if (lock.control) {
          lock.mesh.geometry = lock.control;
          lock.control = null;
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
      const layer = $("layerSelect").value;
      const only = layer !== "all" && layer !== "solid";
      if (only) groups.crown.visible = false;
      const include = ({ kind }, k) => {
        const type = model.rigs[k].layer;
        if (layer === "front") return kind === "face";
        if (layer === "sweep") return model.rigs[k].sideSweep;
        if (layer === "rear") return type === "shield" || type === "curtain";
        if (layer === "lining") return type === "lining" || type === "core";
        if (layer === "arches") return type === "arch";
        if (layer.startsWith("arc-")) return model.rigs[k].arc === layer.slice(4);
        if (layer === "solid") return type !== "arch";
        return !triple || model.locks[k].label === 1;
      };
      if (triple || zones || !all || layer !== "all") {
        model.locks.forEach((lock, k) => {
          const { mesh } = lock;
          if (solo ? k !== i : !include(lock, k)) mesh.material = hidden;
          else if (only) {
            mesh.parent.visible = true;
            if (zones) mesh.material = colors[k];
          } else if (!all && !solo) mesh.material = k === i ? focus : muted;
          else if (zones) mesh.material = colors[k];
        });
      }
      const index = all
        ? only
          ? model.locks.findIndex(include)
          : model.locks.findIndex((lock) => lock.kind === "face" && lock.id === 1)
        : i;
      const rig = model.rigs[index];
      const lock = model.locks[index];
      draw(
        $("patternView"),
        rig,
        coeffs?.[index] || zero(),
        lock,
        $("sideProfile").checked ? model.baseline[index] : null,
        selected?.details?.[index]
      );
      drawSection($("leafSection"), lock, $("thinPreview").checked);
      const pair = $("rearPair").value;
      if (pair) {
        const [a, b] = pair.split("-").map(Number);
        groups.crown.visible = false;
        model.locks.forEach(({ mesh }, k) => {
          if (k !== a && k !== b) mesh.material = hidden;
          else {
            mesh.parent.visible = true;
            if (zones) mesh.material = colors[k];
          }
        });
      }
      $("widthPanel").hidden = all || !rig.rear?.enabled;
      if (!$("widthPanel").hidden) showWidths(rig, index);
      const showCoil = !all && !!rig.coil;
      $("coilPanel").hidden = !showCoil;
      if (!showCoil || !solo) $("coilFocus").checked = false;
      $("patternInfo").textContent = pair
        ? "单独查看 · " + $("rearPair").selectedOptions[0].text
        : (triple ? "中央三片" : model.locks.filter(include).length + " 片") +
          " · " +
          rig.title +
          (" · 方位 " +
            Math.round((meridian(rig, coeffs?.[index] || zero()) * 180) / Math.PI) +
            "°") +
          " · 虚线为初始值，实线为当前值";
      if (showCoil) {
        const view = drawCoil(
          $("orbitView"),
          $("coilInfo"),
          rig,
          coeffs?.[index] || zero(),
          lock,
          selected?.details?.[index]
        );
        if ($("coilFocus").checked) return view;
      }
    },
    connect(session, busy, config) {
      settings = config ? { ...config, widths } : config;
      $("patternPanel").hidden = !settings;
      if (settings && !model) {
        model = capture(session, ribbons.radialCards, groups, skin(), settings);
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
      $("strandCurls").hidden = $("criticModel").parentElement.hidden = !settings;
      $("strandCurls").disabled = !!busy;
      $("strandVision").hidden = !settings;
      $("strandVision").disabled = !!busy;
      $("strandAuto").hidden = !settings;
      $("strandAuto").disabled = !!busy;
      $("strandRun").disabled = !!busy;
    },
  };
}

// Draw the actual centre vertices and the fitted axis together.
function drawCoil(canvas, info, rig, coeff, lock, detail) {
  const rows = sample(rig, coeff, detail),
    a = meridian(rig, coeff);
  const p = lock.mesh.geometry.attributes.position;
  const first = rows.findIndex((v) => v.orbit?.t > 0);
  const { initial } = rows[first].orbit;
  // Draw both the measured middle column and its moving axis. Avoid
  // silently subtracting the axis bend from the displayed path.
  const s = Math.sin(a),
    c = Math.cos(a);
  const line = rows.slice(first).map((row, i) => {
    const k = 13 * (i + first) + 6,
      { nr, na, radius, t } = row.orbit;
    const u = p.getX(k),
      v = p.getZ(k);
    return [u, v, p.getY(k), t, u - radius * (s * nr + c * na), v - radius * (c * nr - s * na)];
  });
  const x = line.reduce((v, q) => v + q[4], 0) / line.length;
  const z = line.reduce((v, q) => v + q[5], 0) / line.length;
  for (const point of line) {
    point[0] -= x;
    point[4] -= x;
    point[1] -= z;
    point[5] -= z;
  }
  const last = rows.at(-1).orbit.radius;
  const hi = line[0][2],
    lo = Math.min(...line.map((q) => q[2])),
    mid = (hi + lo) / 2;
  const g = canvas.getContext("2d");
  g.fillStyle = "#101d32";
  g.fillRect(0, 0, 600, 240);
  g.font = "21px system-ui";
  g.textAlign = "center";
  const scale = 171 / (hi - lo),
    top = 77 / Math.max(15, ...line.map((p) => Math.hypot(p[0], p[1])));
  ["沿轴俯视", "正面中线", "侧面中线"].forEach((title, i) => {
    const cx = 100 + 200 * i;
    g.fillStyle = "#dae7fb";
    g.fillText(title, cx, 30);
    g.lineWidth = 1.5;
    g.strokeStyle = "#7284a1";
    g.setLineDash([5, 5]);
    g.beginPath();
    g.moveTo(cx, 48);
    g.lineTo(cx, 220);
    if (!i) {
      g.moveTo(cx - 85, 134);
      g.lineTo(cx + 85, 134);
    }
    g.stroke();
    g.setLineDash([]);
    function project([u, v, y]) {
      return i
        ? [cx + (i === 1 ? u : -v) * scale, 134 + (mid - y) * scale]
        : [cx + u * top, 134 + v * top];
    }
    g.setLineDash([4, 4]);
    g.strokeStyle = "#acbefa";
    g.lineWidth = 2;
    g.beginPath();
    line.forEach((q) => g.lineTo(...project([q[4], q[5], q[2]])));
    g.stroke();
    g.setLineDash([]);
    for (let k = 1; k < line.length; k++) {
      g.strokeStyle = new T.Color("#63e1d8").lerp(new T.Color("#ffad54"), line[k][3]).getStyle();
      g.lineWidth = 4;
      g.beginPath();
      g.moveTo(...project(line[k - 1]));
      g.lineTo(...project(line[k]));
      g.stroke();
    }
    const marker = (k, color) => {
      g.fillStyle = color;
      g.beginPath();
      g.arc(...project(line[k]), 5, 0, 2 * Math.PI);
      g.fill();
    };
    marker(0, "#63e1d8");
    marker(line.length - 1, "#ffad54");
  });
  info.textContent =
    "青色起卷，橙色为发梢，虚线为卷轴 · 半径 " +
    initial.toFixed(1) +
    " → " +
    last.toFixed(1) +
    " · " +
    Math.abs(rig.coil.turns).toFixed(1) +
    " 圈" +
    (initial ? " · 标称螺距 " + rig.coil.pitch.toFixed(1) : "");
  const { scale: q, position: t } = lock.mesh.parent;
  return { x: x * q.x, z: z * q.z, y: mid * q.y + t.y + 25, size: (hi - lo) * q.y * 0.66 + 42 };
}

// Two real cross sections, drawn at a common scale. The top is the
// fitted outer surface. The depth is measured in the moving local frame.
function drawSection(canvas, lock, thin) {
  const g = canvas.getContext("2d");
  const surface = thin ? null : lock.surface;
  const p = (surface?.render() ?? lock.mesh.geometry).attributes.position;
  const last = (surface?.front ?? p.count) / 13 - 1;
  const at = (j, k, back = false) =>
    new T.Vector3().fromBufferAttribute(p, surface ? surface.point(j, k, back) : j * 13 + k);
  let peak = 0,
    row = 0;
  for (let j = 0; j <= last; j++) {
    const width = at(j, 0).distanceTo(at(j, 12));
    if (width > peak) {
      peak = width;
      row = j;
    }
  }
  g.fillStyle = "#101d32";
  g.fillRect(0, 0, 600, 122);
  const scale = 242 / peak;
  g.font = "21px system-ui";
  g.textAlign = "center";
  for (const [j, x, title] of [
    [row, 150, "最宽处"],
    [Math.round(0.94 * last), 450, "近发梢"],
  ]) {
    const origin = at(j, 6),
      axis = at(j, 12).sub(at(j, 0)).normalize();
    const depth = at(j, 6, true).sub(origin);
    g.fillStyle = "#c5d7f4";
    g.fillText(title + " · 厚 " + depth.length().toFixed(1), x, 27);
    depth.normalize();
    g.beginPath();
    for (const back of [false, true])
      for (let k = 0; k <= 12; k++) {
        const v = at(j, back ? 12 - k : k, back).sub(origin);
        g.lineTo(x + scale * axis.dot(v), 42 + scale * depth.dot(v));
      }
    g.closePath();
    g.fillStyle = "#4667a9";
    g.fill();
    g.strokeStyle = "#72e0d8";
    g.lineWidth = 2.5;
    g.stroke();
  }
}

// Draw the current UVs on the flat paper silhouette, before any bend
// or twist. Cache by UV attribute so switching mappings preserves the pose.
const flatViews = new WeakMap(),
  sources = new WeakMap();
function flatView(mesh, rows) {
  const uv = mesh.geometry.attributes.uv;
  const signature = rows.map((r) => r.w.toFixed(3)).join();
  const cached = flatViews.get(uv);
  if (cached?.signature === signature) return cached.view;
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
  flatViews.set(uv, { signature, view });
  return view;
}
// Project the actual centre vertices into a side view. Width, texture
// and twist do not contribute. Both poses share a single uniform scale.
function sideLines(rest, lock) {
  const lines = [rest, lock.mesh.geometry.attributes.position.array].map((a) =>
    lock.frames.map((_, j) => [-a[39 * j + 20], -a[39 * j + 19]])
  );
  const bounds = [0, 1].map((axis) => {
    const v = lines.flat().map((p) => p[axis]);
    const lo = Math.min(...v),
      hi = Math.max(...v);
    return { center: (lo + hi) / 2, size: hi - lo };
  });
  const scale = Math.min(164 / Math.max(bounds[0].size, 1), 195 / Math.max(bounds[1].size, 1));
  return lines.map((line) =>
    line.map(([x, y]) => [
      300 + scale * (x - bounds[0].center),
      149 + scale * (y - bounds[1].center),
    ])
  );
}
function draw(canvas, rig, coeff, lock, rest, detail) {
  const profile = rest && sideLines(rest, lock);
  const g = canvas.getContext("2d"),
    rows = sample(rig, coeff, detail),
    base = rig.points;
  g.fillStyle = "#101d32";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.font = "22px system-ui";
  g.textAlign = "center";
  const flatX = (p) => (rig.coil ? 0 : p.across);
  const width = Math.max(...rows.map((p) => Math.abs(flatX(p)) + p.w));
  const radii = [...rows, ...base].map((p) => p.r),
    start = Math.min(0, ...radii),
    span = Math.max(1, Math.max(...radii) - start);
  const turn = Math.max(0.1, ...[...rows, ...base].map((p) => Math.abs(p.spin)));
  const textured = rig.frontAtlas || lock.mesh.userData.paint.userData.flatAtlas;
  const y = (i) => 48 + (201 * i) / (rows.length - 1);
  for (const [j, title] of [
    textured ? "展开纹理" : "展开轮廓",
    profile ? "90° 中线" : "径向弯曲",
    rig.coil ? "截面微调" : "扭转角度",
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
  if (textured) {
    const w = lock.kind === "curl" ? 76 : rig.frontAtlas ? 122 : 44;
    g.drawImage(flatView(lock.mesh, rows), 100 - w / 2, 48, w, 202);
  } else {
    g.beginPath();
    rows.forEach((p, i) => g.lineTo(100 + (85 * (flatX(p) - p.w)) / width, y(i)));
    for (let i = rows.length - 1; i >= 0; i--)
      g.lineTo(100 + (85 * (flatX(rows[i]) + rows[i].w)) / width, y(i));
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
      if (!axis && profile) profile[i].forEach(([x, y]) => g.lineTo(x, y));
      else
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
  g.fillText(profile ? "← 面朝左" : extent(rows.map((p) => p.r)), 300, 285);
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
