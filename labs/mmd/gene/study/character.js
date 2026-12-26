import * as T from "three";
import { garments } from "./cloth-mask.js";
import { expressions as facial } from "../../poses.js";
import { motionLibrary, stills, cycles, motions } from "./motion.js";
import { expressions } from "./emote.js";
import { geneFitter } from "./gene-ik.js";
import { animateBody } from "./rig.js";
import { joinHead } from "./neck.js";
import { workshop, $, readControls, setControls } from "./workflow.js";
import { packModel, unpackModel } from "./model-store.js";
import {
  getBody,
  assemble,
  fitBody,
  nativeRecord,
  bodyPreview,
  fitOutfit,
  viewer,
} from "./character-model.js";

const step = location.pathname.endsWith("body.html")
  ? 2
  : location.pathname.endsWith("outfit.html")
    ? 5
    : 6;
function range(id, label, lo, hi, value = 100, unit = "%") {
  return `<label>${label}<output id="${id}Value"></output>
    <input id="${id}" type="range" min="${lo}" max="${hi}" value="${value}" data-unit="${unit}"/></label>`;
}
function select(id, label, options) {
  return `<label class="row">${label}<select id="${id}">${Object.entries(options)
    .map(([v, n]) => '<option value="' + v + '">' + n + "</option>")
    .join("")}</select></label>`;
}
const bodyPresets = {
  standard: [100, 100, 100, 100],
  petite: [94, 96, 96, 94],
  long: [104, 98, 99, 109],
  broad: [102, 111, 109, 98],
};
const outfits = {
  whale: [true, true, 100, 100, 100, "#ffffff"],
  evening: [false, false, 105, 112, 102, "#ffb9e7"],
  sailor: [false, true, 93, 94, 101, "#93e5ff"],
  summer: [false, false, 100, 100, 100, "#ffffff"],
};
const panels = {
  2: `<h2>VRoid · 身形预设</h2>
  ${select("shape", "素体选择", { standard: "原版比例", petite: "小巧身形", long: "修长身形", broad: "宽肩身形" })}
  ${range("height", "颈下身高", 90, 108)}${range("width", "肩胯宽度", 88, 114)}
  ${range("neck", "脖子粗细", 75, 125)}
  ${range("depth", "身体厚度", 90, 114)}${range("legs", "腿长", 90, 112)}
  <p>标准身形保留 VRoid 原版比例和完整颈部。服装按素体围度和关节位置调整。关闭「试穿服装」后保存，可下载完整素体 GLB。</p>`,
  5: `<h2>服装与配件</h2>
  ${select("style", "更换套装", { whale: "鲸蓝 · 围裙装", evening: "暮色 · 长礼裙", sailor: "海风 · 短摆裙", summer: "晴帆 · 短袖短裙" })}
  <div class="row"><label><input type="checkbox" checked id="apron"/>围裙与腰带</label>
  <label><input type="checkbox" checked id="tail"/>鲸尾</label><label>染色 <input id="dye" type="color" value="#ffffff"/></label></div><hr/>
  <div class="row"><label><input type="checkbox" checked id="longSleeves"/><span id="sleeveLabel">长袖</span></label><label><input type="checkbox" checked id="shoes"/>鞋袜</label><label><input type="checkbox" checked id="wearHair"/>佩戴发型</label></div><hr/>
  ${range("length", "裙长", 90, 118)}${range("flare", "裙摆宽度", 90, 115)}${range("fit", "衣身松量", 98, 110)}
  <p>切换衣片或调整尺寸后，自动计算衣下遮挡。可用「查看遮挡」检查袖口与裙摆。</p>`,
  6: `<h2>动作与表情</h2>
  <a href="gene/study/mocap.html" style="display:block;font-weight:600;padding:10px 0">视频动捕 · 导入视频与动作回放 →</a>
  <a href="gene/study/realtime.html" style="display:block;font-weight:600;padding:6px 0">实时动捕 · 播放识别与离线对照 →</a>
  ${select("skinning", "素体蒙皮", { native: "VRoid 原生 · 全身", legs: "VRoid 原生 · 仅腿部", custom: "实验室 · 关节修正" })}
  ${select("pose", "当前动作", { rest: "自然站立", open: "张开双臂", hello: "抬手致意", tilt: "侧头", ...Object.fromEntries([...stills, ...cycles, ...Object.keys(motions)].map((n) => [n, n])) })}
  <div class="motion-label">全身造型</div>
  <div class="motion-grid">${[...stills, ...cycles].map((n) => '<button data-clip="' + n + '">' + (cycles.includes(n) ? "▶ " : "") + n + "</button>").join("")}</div>
  <div class="motion-label">Gene 动作 · VMD</div>
  <div class="motion-grid">${Object.keys(motions)
    .map((n) => '<button data-clip="' + n + '">' + n + "</button>")
    .join("")}</div>
  <small id="motionError"></small>
  <div class="row gene-tools">
    <button id="compareGene" aria-pressed="true">原版同步对照</button>
    <small id="geneStatus">正在载入 Gene…</small>
  </div>
  ${range("geneIK", "头部与双臂拟合", 0, 100)}
  <div class="row"><label><input type="checkbox" id="contactIK" checked/> 思考 · 锁骨与双手接触</label></div>
  <small>0% 使用原有动作。右窗显示 Gene 原始动作，不叠加左侧的手动调整。</small>
  <div class="row"><button id="play">循环预览</button><button id="once">播放一次</button><span id="motionTime"></span><button id="startFrame">回到起点</button></div>
  ${range("phase", "动作进度", 0, 100, 50)}
  ${range("strength", "动作幅度", 0, 100)}
  <fieldset id="windTest">
    <div class="row">
      <label><input id="wind" type="checkbox"/> 吹风测试</label>
      <select id="windDirection" aria-label="相对画面的风向">
        <option value="0">向右吹 →</option>
        <option value="180">向左吹 ←</option>
        <option value="90">吹向画面深处</option>
        <option value="-90">吹向镜头</option>
      </select>
    </div>
    <div class="wind-sliders">
      ${range("windPower", "风力", 0, 100, 65)}
      ${range("windGust", "阵风", 0, 100, 60)}
    </div>
    <small>风向相对画面固定。阵风调到 0% 可测试恒定风。</small>
  </fieldset>
  <details class="hair-settings" id="clothSettings">
    <summary>裙摆与围裙参数</summary>
    <label><input type="checkbox" id="xpbd" checked/> XPBD 布料</label>
    <label><input type="checkbox" id="selfCollision" checked/> 裙摆自碰撞</label>
    ${range("clothSwing", "裙摆摆幅", 50, 250, 100)}
    ${range("hemWave", "裙摆波动", 0, 150, 100)}
    ${range("fabric", "布料挺度", 40, 180, 100)}
    ${range("fabricDrag", "布料阻尼", 40, 180, 95)}
    ${range("bend", "裙摆弯曲刚度", 20, 180)}
    ${range("fold", "褶皱深度", 0, 150)}
    ${range("gravity", "局部下垂", 0, 140)}
    <p>试试“平衡”动作。将局部下垂调到 0% 可对照整圈抬起的效果。弯曲刚度越低，膝盖两侧越柔软。关闭裙摆物理可暂停风力和惯性，保留姿势贴合。</p>
  </details>
  <details class="hair-settings" id="hairSettings">
    <summary>发束物理参数</summary>
    <label><input id="hairCollision" type="checkbox" checked/> 头部、躯干与手臂碰撞</label>
    ${range("hairSwing", "头发摆幅", 50, 250, 100)}
    ${range("hairSpread", "后发散开", 0, 150, 100)}
    ${range("hairGravity", "后发重力", 0, 130, 100)}
    ${range("inertia", "摆动惯性", 0, 150, 100)}
    ${range("stiffness", "造型恢复力", 30, 180, 100)}
    ${range("drag", "阻尼", 25, 180, 85)}
    <p>阻尼越小，回摆持续越久。切换动作、跳帧或保存时，发束回到原始造型。</p>
  </details>
  <hr/>
  <div class="motion-label">五官关键帧</div>
  ${select("expression", "叠加表情", { rest: "跟随动作", closed: "自然闭眼", happy: "开心闭眼", wide: "惊讶", half: "半闭眼", smile: "微笑", wink: "单眼眨眼" })}
  ${range("faceWeight", "叠加表情权重", 0, 100)}
  <div class="row"><button id="blinkTest" aria-pressed="false">连续眨眼测试</button><output id="blinkState"></output><a href="gene/study/expression-keys.png" target="_blank">四格参考图</a></div>
  ${range("blinkSpeed", "测试速度", 25, 150, 75)}
  <small>测试独立于动作播放，临时覆盖双眼开合。保存时退出测试。</small>
  <div class="row"><label><input type="checkbox" id="blink"/>自然眨眼</label><label><input type="checkbox" id="look"/>视线跟随</label>
  <button id="clearFace">重置表情</button></div>
  ${Object.entries(facial)
    .map(([label, key]) => range(key, label, 0, 100, 0))
    .join("")}
  <p>切换 VMD 自动播放，结束后回到待机。拖动进度可暂停，「播放一次」停在末帧。保存当前姿态和参数，GLB 为静态模型。</p>
  <small>动作改编自 CG-CA Gene © 2023 Nagoya Institute of Technology / Moonshot R&amp;D Goal 1 Avatar Symbiotic Society · <a href="https://github.com/mmdagent-ex/gene" target="_blank">来源</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank">CC BY 4.0</a> · <a href="index.html">原版对照</a></small>`,
};

workshop(step, async (ctx) => {
  const { records, urls, saved, stale, dirty } = ctx;
  const panel = document.createElement("section");
  panel.className = "workspace";
  panel.innerHTML = `<div class="stage">
    <div class="row" id="shots"><button data-shot="full">全身</button><button data-shot="bust">半身</button>${step === 2 ? '<button data-shot="neck">颈肩</button><button data-shot="dress">躯干</button><label><input type="checkbox" id="showHead" checked/>参考头模</label><label><input type="checkbox" id="tryOn"/>试穿服装</label>' : '<button data-shot="face">五官</button><button data-shot="dress">衣装</button>'}
    ${step === 6 ? '<button data-shot="hair">发型</button><button data-shot="leftElbow">左肘</button><button data-shot="rightElbow">右肘</button><button data-shot="knee">膝盖</button>' : ""}
    <button data-shot="feet">鞋袜</button><span>拖动旋转</span></div>
    ${step === 6 ? '<div id="actors"><div>' : ""}
    <canvas width="1024" height="1024" aria-label="角色预览" id="actor"></canvas>
    ${
      step === 6
        ? `<span class="actor-label" id="fitLabel"></span></div>
      <div id="original" hidden><canvas id="geneCanvas" width="768" height="768" aria-label="Gene 原版同步预览"></canvas><span class="actor-label">Gene 原版</span></div>
    </div>`
        : ""
    }
    <div class="row"><button data-angle="0">正面</button><button data-angle="45">45°</button><button data-angle="90">侧面</button><button data-angle="180">背面</button>
    <label>角度 <input id="angle" aria-label="视角" type="range" min="-180" max="180" value="0"/></label></div>
    ${
      step === 6
        ? `<div class="row physics-bar">
      <label><input type="checkbox" id="hairMotion" checked/> 头发物理</label>
      <label><input type="checkbox" id="garmentContact" checked/> 手臂与衣裙避碰</label>
      <label><input type="checkbox" id="handCloth" checked/> 手部压褶与摩擦</label>
      <label><input type="checkbox" id="clothMotion" checked/> <span id="clothLabel">裙摆与围裙</span></label>
      <small id="hairStatus"></small><button id="resetHair">物理归位</button>
    <button id="strainView" aria-pressed="false">拉伸热图</button>
    </div>
    <div id="strainPanel" hidden>
      <div class="row"><strong id="strainStats"></strong></div>
      <div class="row"><small>最大伸长率 · 纵向按腰到下摆的整条曲线计算，局部取横纵网格边的最大值。</small></div>
      <div class="row"><b style="color:#28bb99">■ ≤ 2%</b><b style="color:#ffd25a">■ 2–5%</b><b style="color:#ff913d">■ 5–10%</b><b style="color:#f14159">■ ＞10%</b></div>
    </div>`
        : ""
    }
    </div><aside>${panels[step]}<hr/>
    ${step === 2 ? "" : '<div class="row"><button id="maskView" aria-pressed="false">查看遮挡</button><small id="maskCount"></small></div><div class="row" id="maskParts"></div><hr/>'}
    <div class="row"><button id="reset">恢复默认</button><span id="parts"></span></div>
    <details ${step === 2 ? "open" : ""}><summary>查看输入参考</summary>
    <a href="${urls.portrait || urls.sheet}" target="_blank"><img class="reference" src="${urls.portrait || urls.sheet}" alt="输入参考"/></a></details>
    </aside>`;
  document.querySelector("main").append(panel);
  const view = viewer($("actor"));
  // Older outfits may contain the retired example haircut. Also avoid
  // carrying a temporary try-on into a different hairstyle or session.
  const fromOutfit =
    step === 6 &&
    nativeRecord(records[5]) &&
    !stale(5) &&
    records[4] &&
    records[5].draftId === ctx.draftId;
  let root,
    update,
    guide,
    preview,
    hairParams = records[4]?.params;
  if (fromOutfit) {
    root = await unpackModel(records[5].model);
  } else {
    const body = await getBody(ctx, step === 2);
    ({ root, hairParams } = await assemble(ctx, body, step !== 2));
    if (step === 2) {
      update = fitBody(body);
      preview = bodyPreview(root);
    } else {
      update = fitOutfit(body, root);
      if (step === 6) {
        const [apron, tail, length, flare, fit, dye] = outfits.whale;
        update(records[5]?.params ?? { style: "whale", apron, tail, length, flare, fit, dye });
      }
    }
  }
  if (step === 2 && records[1]) {
    guide = await unpackModel(records[1].model);
    root.add(guide);
    for (const m of guide.children) {
      m.material.transparent = true;
      m.material.depthWrite = false;
      m.material.depthTest = false;
      m.renderOrder = 10;
    }
    panel
      .querySelector("aside")
      .insertAdjacentHTML(
        "beforeend",
        "<hr/>" +
          range("overlay", "叠加上一步的三视图", 0, 85, 0) +
          "<small>正面、侧面和背面可叠图检查。斜视时自动隐藏。</small>"
      );
  }
  const gaze = new T.Vector2();
  let visiblePose, fadeFrom, playbackParams;
  let source,
    geneViewer,
    reference,
    compare = true,
    referencePose,
    referenceTime;
  let library, physics, cloth, options, capsules, settling, drag, anim, finishPose;
  let blinkStart = null,
    repaint;
  if (step === 6) {
    $("phase").step = "0.1";
    const { fingers } = await import("./preset-body.js");
    const [loaded, binding] = await Promise.all([motionLibrary(), fingers()]);
    library = loaded;
    try {
      const gene = await import("./gene-source.js");
      geneViewer = gene.geneViewer;
      source = await gene.loadGene(library);
      library.fit = geneFitter(source, library, records[2]?.params, binding);
    } catch (error) {
      console.warn("Gene PMX", error);
      $("geneStatus").textContent = "Gene 原模不可用，使用原有动作";
      $("contactIK").disabled = $("geneIK").disabled = $("compareGene").disabled = true;
      $("compareGene").setAttribute("aria-pressed", "false");
    }
    const pose = animateBody(root, records[2]?.params, binding),
      paint = await expressions(root.getObjectByName("Face"));
    const [{ hairPhysics }, { clothPhysics }] = await Promise.all([
      import("./hair-physics.js"),
      import("./cloth-physics.js"),
    ]);
    physics = hairPhysics(root);
    cloth = clothPhysics(root);
    if (!cloth?.apron) $("clothLabel").textContent = "裙摆物理";
    if (!cloth) {
      $("clothSettings").hidden = $("clothMotion").disabled = true;
      $("clothMotion").checked = false;
    }
    if (!physics) {
      $("hairMotion").checked = false;
      $("hairMotion").disabled = $("hairSettings").hidden = true;
      $("hairMotion").parentElement.title = "请在第 4 步选用径向发片并佩戴发型";
    }
    if (library.missing.length) {
      $("motionError").textContent = "缺少本地 VMD · " + library.missing.join("、");
      for (const el of panel.querySelectorAll("[data-clip],#pose option"))
        if (library.missing.includes(el.dataset.clip ?? el.value)) el.disabled = true;
    }
    update = (p, playing) => {
      const sample = library.sample(p, fadeFrom);
      visiblePose = sample;
      referencePose = p.pose;
      referenceTime = ((library.clips.get(p.pose)?.duration ?? 4) * p.phase) / 100;
      if (!p.look) gaze.set(0, 0);
      const frame = pose(p, sample, gaze, playing);
      capsules = frame.capsules;
      finishPose = frame.finish;
      const bend = p.bend / 100;
      cloth?.capture(frame.chestQ, frame.reuseDrape, {
        bend,
        gravity: p.gravity / 100,
        fold: p.fold / 100,
      });
      options = {
        xpbd: p.xpbd,
        selfCollision: p.selfCollision,
        hairGravity: p.hairGravity / 100,
        hairSwing: p.hairSwing / 100,
        hairSpread: p.hairSpread / 100,
        hemWave: p.hemWave / 100,
        clothSwing: p.clothSwing / 100,
        inertia: p.inertia / 100,
        stiffness: p.stiffness / 100,
        drag: p.drag / 100,
        collisions: p.hairCollision,
        wind: p.wind ? p.windPower / 100 : 0,
        bend,
        fabric: p.fabric / 100,
        fabricDrag: p.fabricDrag / 100,
        direction: +p.windDirection,
        gust: p.windGust / 100,
      };
      const eyes = gaze.clone();
      if (sample.q.両目) {
        const e = new T.Euler().setFromQuaternion(sample.q.両目);
        eyes.x += e.y * 3;
        eyes.y -= e.x * 3;
      }
      repaint = (testBlink) => paint({ ...p, testBlink }, sample.face, eyes);
      if (!playing)
        for (const b of panel.querySelectorAll("[data-clip]"))
          b.classList.toggle("active", b.dataset.clip === p.pose);
      $("motionTime").textContent = stills.includes(p.pose)
        ? "固定造型"
        : ((duration() * p.phase) / 100).toFixed(2) + " / " + duration().toFixed(1) + " s";
    };
  }
  view.mount(root, records[3]?.params, hairParams);
  const hairInfo =
    step === 2
      ? "素体白模"
      : ctx.draftId
        ? "第 4 步发型预览 · 未保存"
        : fromOutfit
          ? "已载入整套模型"
          : records[4]
            ? "已装配保存的发型"
            : "第 4 步默认发型 · 径向拟合";
  const initial = readControls(panel);
  let shot = saved?.params.shot || "full";
  if (step === 2 && shot === "face") shot = "neck";
  setControls(panel, saved?.params);

  const read = () => ({ ...readControls(panel), shot });
  let inspect = false,
    strain = false;
  function showStrain(on) {
    strain = on;
    $("strainPanel").hidden = !on;
    $("strainView").setAttribute("aria-pressed", String(on));
    $("strainView").textContent = on ? "恢复布料贴图" : "拉伸热图";
  }
  if (step === 6) {
    $("strainView").hidden = !cloth;
    $("strainView").onclick = () => {
      if (inspect) $("maskView").click();
      showStrain(!strain);
      draw();
    };
  }
  if (step !== 2)
    $("maskView").onclick = () => {
      if (strain) showStrain(false);
      inspect = !inspect;
      $("maskView").textContent = inspect ? "恢复穿戴" : "查看遮挡";
      $("maskView").setAttribute("aria-pressed", String(inspect));
      draw();
    };
  function resetPhysics() {
    cancelAnimationFrame(settling);
    settling = null;
    physics?.reset(+$("angle").value);
    cloth?.reset(+$("angle").value);
  }
  // Merge pointer events and residual swing into at most one extra render.
  // During playback the clip's frame loop already drives the solver.
  function requestDraw() {
    if (anim || settling) return;
    settling = requestAnimationFrame((time) => {
      settling = null;
      if (!anim) draw(time);
    });
  }
  function movePhysics(angle, time) {
    if (step !== 6) return;
    const hair = physics && $("hairMotion").checked;
    const fabric = cloth && $("clothMotion").checked;
    const enabled = hair || fabric;
    // Wind and orbit can advance the cloth while the pose is held. Start
    // each contact solve from the original bones, never last frame's IK.
    if (!finishPose && fabric && $("handCloth").checked && $("garmentContact").checked)
      update({ ...playbackParams, phase: +$("phase").value }, true);
    const clothMoving = fabric && cloth.advance(time, angle, options);
    finishPose?.(
      fabric && $("handCloth").checked
        ? (probes, push) => cloth.press(probes, push, time, options)
        : undefined
    );
    finishPose = null;
    const hairMoving = hair && physics.advance(time, angle, options, capsules);
    const moving = hairMoving || clothMoving;
    const state = options.wind ? "吹风中" : moving ? "摆动中" : "静止";
    const status = enabled ? (hair ? physics.count + " 束 · " : "") + state : "骨骼跟随";
    $("windTest").disabled = !enabled;
    const resetLabel = options.wind && enabled ? "停风归位" : "物理归位";
    if ($("resetHair").textContent !== resetLabel) $("resetHair").textContent = resetLabel;
    if ($("hairStatus").textContent !== status) $("hairStatus").textContent = status;
    $("resetHair").disabled = !enabled;
    if (moving) requestDraw();
  }
  function drawGene(angle) {
    if (!source) return;
    const available = source.actions.has(referencePose);
    const visible = available && compare;
    if ($("original").hidden === visible) $("original").hidden = !visible;
    $("actors").classList.toggle("paired", visible);
    const vmd = library.clips.has(referencePose);
    if ($("geneIK").disabled === vmd) $("geneIK").disabled = !vmd;
    const thinking = referencePose === "思考" && vmd && +$("geneIK").value > 0;
    $("contactIK").disabled = !thinking;
    const label = vmd
      ? "实验室 · " + (+$("geneIK").value ? "IK " + $("geneIK").value + "%" : "原算法")
      : "实验室";
    if ($("fitLabel").textContent !== label) $("fitLabel").textContent = label;
    const status = !available
      ? "选择 Gene 动作开启对照"
      : !vmd
        ? "共用全身造型"
        : +$("geneIK").value
          ? thinking && $("contactIK").checked
            ? "60 Hz · 时序 IK + 双手接触"
            : "60 Hz · 时序 IK"
          : "原有算法";
    if ($("geneStatus").textContent !== status) $("geneStatus").textContent = status;
    if (!visible) return;
    reference ??= geneViewer($("geneCanvas"), source);
    reference(referencePose, referenceTime, shot, angle);
  }
  function draw(time = performance.now()) {
    for (const b of panel.querySelectorAll("[data-shot]"))
      b.classList.toggle("active", b.dataset.shot === shot);
    const angle = +$("angle").value;
    if (blinkStart !== null) {
      const t = (((time - blinkStart) * Number($("blinkSpeed").value)) / 100) % 1450;
      const progress = Math.max(0, Math.min(1, t < 165 ? t / 165 : 1 - (t - 225) / 260));
      const amount = progress * progress * (3 - 2 * progress);
      $("blinkState").value = Math.round(100 * amount) + "%";
      repaint(amount);
      requestDraw();
    } else repaint?.();
    movePhysics(angle, time);
    if (guide) {
      guide.children.forEach((m, i) => {
        m.visible = +$("overlay").value > 0 && Math.abs(angle) === i * 90;
        m.material.opacity = +$("overlay").value / 100;
      });
    }
    if (preview) {
      preview($("tryOn").checked, $("showHead").checked);
      $("parts").textContent = $("tryOn").checked ? "试穿预览" : "素体白模";
    }
    if (step !== 2)
      $("parts").textContent = (
        step === 5 ? $("wearHair").checked : records[5]?.params.wearHair !== false
      )
        ? hairInfo
        : "未佩戴发型";
    const undo =
      preview && $("showHead").checked ? joinHead(root.children[0], root.children[1]) : null;
    try {
      const render = () => view.draw(angle, shot, inspect);
      if (step === 6) drawGene(angle);
      const counts = strain ? cloth.inspect($("strainStats"), render) : render();
      if (step !== 2) {
        const short = (step === 5 ? $("style").value : records[5]?.params.style) === "summer";
        if (step === 5) $("sleeveLabel").textContent = short ? "短袖" : "长袖";
        const text = "自动遮挡 " + counts.reduce((a, b) => a + b, 0) + " 个三角面";
        if ($("maskCount").textContent !== text) $("maskCount").textContent = text;
        const key = [short, ...counts].join("/");
        if ($("maskParts").dataset.key !== key) {
          $("maskParts").dataset.key = key;
          $("maskParts").innerHTML = garments
            .map(
              ([, title, , color], i) =>
                '<small><b style="color:#' +
                color.toString(16).padStart(6, "0") +
                '">■</b> ' +
                (i === 1 ? (short ? "短袖" : "长袖") : title) +
                " " +
                counts[i] +
                "</small>"
            )
            .join(" ");
        }
      }
    } finally {
      undo?.();
      preview?.(true);
    }
  }
  function change(resetMotion = false) {
    if (step === 6) {
      $("selfCollision").disabled = !$("xpbd").checked;
      $("handCloth").disabled = !$("garmentContact").checked || !$("clothMotion").checked;
    }
    for (const el of panel.querySelectorAll("[data-unit]"))
      $(el.id + "Value").value = el.value + el.dataset.unit;
    playbackParams = read();
    update(playbackParams);
    if (resetMotion) resetPhysics();
    draw();
  }
  panel.oninput = (e) => {
    if (e.target.id === "pose") {
      stop();
      const name = $("pose").value;
      $("phase").value = library.clips.has(name) ? 0 : cycles.includes(name) ? 25 : 50;
      if (!["hair", "dress", "knee", "leftElbow", "rightElbow"].includes(shot)) {
        if (stills.includes(name) || cycles.includes(name)) shot = "full";
        if (library.clips.has(name) && shot !== "face") shot = "bust";
      }
      if (library.clips.has(name)) return autoplay();
    }
    if (e.target.id === "phase") stop();
    if (e.target.id === "shape") {
      const [height, width, depth, legs] = bodyPresets[$("shape").value];
      setControls(panel, { height, width, depth, legs });
    }
    if (e.target.id === "style") {
      const [apron, tail, length, flare, fit, dye] = outfits[$("style").value];
      setControls(panel, { apron, tail, length, flare, fit, dye, longSleeves: true });
    }
    if (e.target.id === "angle") {
      if (physics || cloth) requestDraw();
      else draw();
    } else
      change(
        [
          "phase",
          "pose",
          "geneIK",
          "contactIK",
          "garmentContact",
          "handCloth",
          "skinning",
          "hairMotion",
          "clothMotion",
          "strength",
        ].includes(e.target.id)
      );
  };
  function bindOrbit(canvas) {
    canvas.onpointerdown = (e) => {
      canvas.setPointerCapture(e.pointerId);
      drag = { start: e.clientX, angle: +$("angle").value, moved: false };
    };
    canvas.onlostpointercapture = () => (drag = null);
    canvas.onpointermove = (e) => {
      if (!drag && canvas.id === "actor" && step === 6 && $("look").checked) {
        const rect = canvas.getBoundingClientRect();
        gaze.set(
          ((e.clientX - rect.left) * 2) / rect.width - 1,
          1 - ((e.clientY - rect.top) * 2) / rect.height
        );
        if (!anim) change();
      }
      if (!drag) return;
      if (!drag.moved) {
        dirty();
        drag.moved = true;
      }
      $("angle").value =
        ((drag.angle + ((drag.start - e.clientX) * 360) / canvas.clientWidth + 1980) % 360) - 180;
      if (physics || cloth) requestDraw();
      else draw();
    };
  }
  const canvas = $("actor");
  bindOrbit(canvas);
  if (step === 6) {
    bindOrbit($("geneCanvas"));
    $("compareGene").onclick = () => {
      compare = !compare;
      $("compareGene").setAttribute("aria-pressed", String(compare));
      draw();
    };
  }
  panel.onclick = (e) => {
    const { angle, shot: next } = e.target.dataset;
    if (angle !== undefined) {
      $("angle").value = angle;
      resetPhysics();
    }
    if (next) shot = next;
    if (angle !== undefined || next) {
      dirty();
      draw();
    }
  };
  function testBlink(on) {
    blinkStart = on ? performance.now() : null;
    $("blinkTest").textContent = on ? "停止眨眼测试" : "连续眨眼测试";
    $("blinkTest").setAttribute("aria-pressed", String(on));
    $("blinkState").value = "";
    if (on) shot = "face";
    draw();
  }
  function stop() {
    cancelAnimationFrame(anim);
    anim = null;
    fadeFrom = null;
    if ($("play")) $("play").textContent = "循环预览";
    if (physics || cloth || blinkStart !== null) requestDraw();
  }
  function duration() {
    return library?.clips.get($("pose").value)?.duration ?? 4;
  }
  function autoplay() {
    fadeFrom = visiblePose?.vmd ? visiblePose : null;
    $("phase").value = 0;
    change(true);
    play("auto");
  }
  function play(mode) {
    if ($("pose").value === "rest" && !$("blink").checked) $("pose").value = "hello";
    const name = $("pose").value;
    if (stills.includes(name) && !$("blink").checked) {
      $("motionTime").textContent = "固定造型 · 可开启自然眨眼";
      return;
    }
    if (mode === "once") {
      $("phase").value = 0;
      change(true);
    }
    playbackParams = read();
    const start = performance.now(),
      offset = +$("phase").value;
    const period = duration() * 1000;
    let cycle = 0;
    $("play").textContent = "暂停";
    dirty();
    function loop(now) {
      // Sample at the actual display timestamp. The slider rounds to 0.1%
      // (10 ms for a Gene clip), which is too coarse to drive the skeleton.
      const progress = offset + (Math.max(0, now - start) * 100) / period;
      const returnToIdle = mode === "auto" && name !== "待机";
      if (progress >= 100 && (mode === "once" || returnToIdle)) {
        stop();
        if (returnToIdle && library.clips.has("待机")) {
          $("pose").value = "待机";
          return autoplay();
        }
        $("phase").value = 100;
        change();
        return;
      }
      const phase = progress % 100;
      const jump = Math.floor(progress / 100) !== cycle;
      if (jump) {
        cycle = Math.floor(progress / 100);
        fadeFrom = visiblePose?.vmd ? visiblePose : null;
      }
      $("phase").value = phase;
      $("phaseValue").value = $("phase").value + "%";
      update({ ...playbackParams, phase }, true);
      if (
        jump &&
        !library.clips.has(name) &&
        (!cycles.includes(name) || (name === "转圈" && +$("strength").value !== 100))
      )
        resetPhysics();
      draw(now);
      anim = requestAnimationFrame(loop);
    }
    anim = requestAnimationFrame(loop);
  }
  if (step === 6) {
    $("resetHair").onclick = () => {
      if ($("wind").checked) {
        $("wind").checked = false;
        dirty();
      }
      change(true);
    };
    $("startFrame").onclick = () => {
      stop();
      $("phase").value = 0;
      dirty();
      change(true);
    };
    $("blinkTest").onclick = () => testBlink(blinkStart === null);
    $("clearFace").onclick = () => {
      for (const key of Object.values(facial)) $(key).value = 0;
      $("expression").value = "rest";
      $("faceWeight").value = 100;
      $("blink").checked = false;
      if (blinkStart !== null) testBlink(false);
      dirty();
      change();
    };
    for (const b of panel.querySelectorAll("[data-clip]"))
      b.onclick = () => {
        $("pose").value = b.dataset.clip;
        $("pose").dispatchEvent(new Event("input", { bubbles: true }));
      };
    $("play").onclick = () => (anim ? stop() : play("loop"));
    $("once").onclick = () => {
      stop();
      play("once");
    };
    canvas.onpointerleave = () => {
      if ($("look").checked) {
        gaze.set(0, 0);
        change();
      }
    };
  }
  $("reset").onclick = () => {
    stop();
    dirty();
    if (blinkStart !== null) testBlink(false);
    setControls(panel, initial);
    gaze.set(0, 0);
    shot = "full";
    change(true);
  };
  if (step === 6 && !physics) $("hairMotion").checked = false;
  if (step === 6 && !cloth) $("clothMotion").checked = false;
  change(true);
  return async () => {
    stop();
    if (blinkStart !== null) testBlink(false);
    const params = read();
    // Bake the exact saved slider tick, without a transient cross-fade.
    if (step === 6) {
      update(params);
      repaint();
      resetPhysics();
      finishPose(
        $("clothMotion").checked && $("handCloth").checked && cloth
          ? (probes, push) => cloth.press(probes, push, performance.now(), options)
          : undefined
      );
      finishPose = null;
      // packModel copies the rest buffers synchronously before wind resumes.
      requestDraw();
    }
    const model = await packModel(step === 2 ? root.children[0] : root);
    return { params, model, draftId: ctx.draftId };
  };
});
