import { styles } from "./avatar.js";
const $ = (s) => document.querySelector(s);
const colors = {
  black: ["黑", "#262435"],
  white: ["白", "#edeaf5"],
  grey: ["灰", "#aaa8bc"],
  brown: ["棕", "#764235"],
  light_brown: ["浅棕", "#bc895e"],
  blonde: ["金", "#ebc373"],
  yellow: ["黄", "#e7ad22"],
  orange: ["橙", "#ea7838"],
  pink: ["粉", "#e686a2"],
  red: ["红", "#b73944"],
  purple: ["紫", "#8157a7"],
  blue: ["蓝", "#3c67b1"],
  light_blue: ["浅蓝", "#87c7ef"],
  green: ["绿", "#398468"],
  aqua: ["青", "#34b6b2"],
};

// Use the predicted color family as a prior. Bound the correction so that
// a background or skin swatch cannot completely replace the inferred dye.
function hairColor(samples, key) {
  const hex = colors[key][1];
  const ref = hex
    .slice(1)
    .match(/../g)
    .map((x) => parseInt(x, 16));
  const sum = [0, 0, 0];
  let mass = 0;
  for (const { palette, scores, weight } of samples) {
    const total = Object.values(palette).reduce((a, b) => a + b, 0);
    for (const [code, count] of Object.entries(palette)) {
      const rgb = [8, 4, 0].map((shift) => ((Number(code) >> shift) & 15) * 16 + 8);
      const dist = rgb.reduce((d, c, i) => d + (c - ref[i]) ** 2, 0);
      const massHere =
        ((weight * (scores[key + "_hair"] || 0) * count) / total) * Math.exp(-dist / 3800);
      mass += massHere;
      rgb.forEach((v, i) => (sum[i] += v * massHere));
    }
  }
  return (
    "#" +
    ref
      .map((v, i) =>
        Math.round((v * 0.012 + sum[i]) / (0.012 + mass))
          .toString(16)
          .padStart(2, "0")
      )
      .join("")
  );
}
// Tags are visual cues, not measurements. Unobserved controls stay neutral.
export function fit(samples, neutral) {
  const params = { ...neutral, hair: "#978f99", iris: "#635a63", style: 0 };
  const total = samples.reduce((n, a) => n + a.weight, 0);
  const score = (key) => samples.reduce((n, a) => n + (a.scores[key] || 0) * a.weight, 0) / total;
  const best = (...keys) => Math.max(...keys.map(score));
  const notes = [];
  for (const [field, suffix, label] of [
    ["hair", "hair", "发"],
    ["iris", "eyes", "瞳"],
  ]) {
    const ranks = Object.keys(colors)
      .map((k) => [k, score(k + "_" + suffix)])
      .sort((a, b) => b[1] - a[1]);
    const [k, value] = ranks[0];
    if (value > 0.115) {
      params[field] = field === "hair" ? hairColor(samples, k) : colors[k][1];
      notes.push(colors[k][0] + label + (value < 0.28 || value - ranks[1][1] < 0.08 ? "？" : ""));
    } else notes.push(label + "色未知");
  }
  const styleScores = [
    0,
    score("twintails"),
    best("hair_bun", "double_bun"),
    0,
    best("ponytail", "high_ponytail", "side_ponytail"),
    best("braid", "single_braid", "side_braid"),
  ];
  const long = score("long_hair"),
    short = score("short_hair");
  const strongest = Math.max(...styleScores);
  if (strongest > 0.18) params.style = styleScores.indexOf(strongest);
  else if (long > short && long > 0.18) params.style = 3;
  notes.push(
    strongest <= 0.18 && Math.max(short, long) < 0.18 ? "发型未知" : "近似" + styles[params.style]
  );
  const scale = (v) => Math.round(100 * Math.min(0.95, Math.max(-0.95, v)));
  const bang = best("swept_bangs", "parted_bangs", "hair_over_one_eye");
  const narrow = best("half-closed_eyes", "jitome", "narrowed_eyes");
  const tilt = score("tsurime") - score("tareme");
  const chibi = score("chibi"),
    grin = score("grin"),
    angry = score("angry");
  Object.assign(params, {
    hairLength: scale(0.52 * long + 0.6 * score("very_long_hair") - 0.56 * short),
    fringe: scale(bang * 1.6),
    volume: scale(0.6 * score("wavy_hair") + 0.7 * score("messy_hair")),
    smile: scale(score("smile") + 0.38 * grin - score("frown") - 0.36 * angry),
    mouth: scale(0.52 * grin),
    brows: scale(-0.6 * angry),
    tilt: scale(tilt * 2.3),
    openness: scale(-narrow * 1.25),
    eyeSize: scale(0.56 * chibi - 0.27 * narrow),
    head: scale(chibi),
    width: scale(0.55 * chibi),
    chin: scale(-0.4 * chibi),
    legs: scale(score("long_legs") - 0.82 * chibi),
  });
  if (params.smile > 20) notes.push("微笑");
  if (narrow > 0.2) notes.push("眯眼");
  if (chibi > 0.35) notes.push("Q 版比例");
  return { params, notes };
}

export function identify(neutral, apply) {
  const form = $("#identify"),
    message = $("#result"),
    strip = $("#references");
  const submit = $("#generate");
  let worker;
  function read(image) {
    worker ??= new Worker("./tagger.js", { type: "module" });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("识别超时")), 60000);
      worker.onmessage = ({ data }) => {
        clearTimeout(timer);
        if (data.error) reject(Error(data.error));
        else resolve(data);
      };
      worker.onerror = () => {
        clearTimeout(timer);
        reject(Error("识别组件未加载"));
      };
      worker.postMessage(image, [image]);
    });
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    const id = $("#character").value.trim();
    if (!/^[1-9]\d{0,8}$/.test(id)) {
      message.textContent = "请输入 1 到 9 位正整数 ID";
      return;
    }
    const editors = document.querySelectorAll("aside,#gallery,#batch,#original,#mode,#character");
    editors.forEach((el) => (el.inert = true));
    submit.disabled = true;
    strip.replaceChildren();
    message.textContent = "正在读取角色头像和圣殿封面…";
    const samples = [];
    try {
      const response = await fetch("./ref/" + id);
      if (!response.ok) throw Error("角色查询失败");
      const { name, sources } = await response.json();
      function update(preview = false) {
        const selected = samples.filter((a) => a.button.classList.contains("active"));
        if (!selected.length) {
          message.textContent = "请选择参考图，当前模型已保留。";
          return;
        }
        const { params, notes } = fit(selected, neutral);
        apply({ name: preview ? name + " · 初步" : name, params });
        message.textContent =
          name +
          " · " +
          selected.length +
          " 张 · " +
          notes.join(" / ") +
          "。点击图片可增减参考，问号表示把握较低。";
      }
      const images = sources.map(({ path, label }) => {
        const img = new Image();
        img.alt = label;
        img.src = "./ref/" + path;
        return img.decode().then(
          () => img,
          () => null
        );
      });
      for (let i = 0; i < images.length; i++) {
        const img = await images[i];
        if (!img || Math.min(img.width, img.height) < 40) continue;
        message.textContent = name + " · 正在本地识别 " + (i + 1) + " / " + images.length;
        const { scores, palette } = await read(await createImageBitmap(img));
        if ((scores.explicit || 0) > 0.5 || (scores.questionable || 0) > 0.5) continue;
        const multi =
          Math.max(
            scores["2girls"] || 0,
            scores["2boys"] || 0,
            scores.multiple_girls || 0,
            scores.multiple_boys || 0
          ) > 0.4;
        const button = document.createElement("button");
        button.type = "button";
        button.append(img, img.alt);
        button.disabled = true;
        if (!multi) button.className = "active";
        button.onclick = () => {
          button.classList.toggle("active");
          update();
        };
        strip.append(button);
        samples.push({ button, scores, palette, weight: img.alt.startsWith("圣殿") ? 1 : 2 });
        if (!multi && samples.length === 1) update(true);
      }
      if (!samples.length) throw Error("没有可用的参考图，请检查 ID 或稍后重试。");
      for (const a of samples) a.button.disabled = false;
      update();
    } catch (e) {
      worker?.terminate();
      worker = null;
      message.textContent = /参考图|角色查询|超时/.test(e.message)
        ? e.message
        : "本地识别未完成，请检查浏览器及 node setup.mjs --vision 资源。";
      console.warn(e.message);
    } finally {
      submit.disabled = false;
      editors.forEach((el) => (el.inert = false));
    }
  };
}
