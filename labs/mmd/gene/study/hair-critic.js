import { sweep } from "./radial-hair.js";
import { ask, board, closeups, frames, viewGroups } from "./vision-boards.js";

const angles = [0, 45, 90, -45, -90, 180, 180];
export const viewName = (i) => (i === 6 ? "背面发尾" : angles[i] + "°");
const parts = {
  bangs: "刘海",
  temple: "鬓角",
  sideCurl: "脸侧卷发",
  flyaway: "耳侧细发",
  shoulder: "肩侧弧线",
  crown: "后脑",
  back: "后发主体",
  ends: "卷梢",
  tuft: "呆毛",
};
const modes = {
  widen: "width",
  narrow: "width",
  lengthen: "length",
  shorten: "length",
  expand: "fan",
  tuck: "fan",
  curl: "curl",
  relax: "curl",
  stagger: "spread",
  split: "fork",
};
const labels = {
  width: "宽度",
  fan: "内外弧",
  length: "长度",
  curl: "弯曲",
  spread: "高低差",
  fork: "分叉",
};
const mean = (a) => a.reduce((s, n) => s + n, 0) / a.length;
const clamp = (n, l, h) => Math.max(l, Math.min(h, n));
const coverage = (f) => Object.fromEntries(f.map((r) => [viewName(r.i), 1 - r.delta]));
const score = (f) => mean(f.map((v) => v.delta));

// Group conflicting suggestions by degree of freedom. Only the annotated
// part and axis enter the search. Text never becomes code or a mesh index.
function rank(views) {
  const bucket = new Map();
  for (const { i, findings, crop } of views)
    for (const f of findings) {
      if (
        f.confidence === "low" ||
        !Object.hasOwn(modes, f.action) ||
        !Object.hasOwn(parts, f.part)
      )
        continue;
      let part = f.part;
      if (part === "crown" && /呆毛|环形/.test(f.evidence)) part = "tuft";
      const axis = modes[f.action];
      if (i === 6 && !["ends", "back", "shoulder"].includes(part)) continue;
      if (i !== 6 && part === "ends") continue;
      if (crop) {
        // Do not turn hallucinated off-crop features into mesh edits.
        const bottom = crop.y + crop.size;
        if (
          (["shoulder", "sideCurl"].includes(part) && bottom < 350) ||
          (crop.y > 300 && ["bangs", "tuft", "crown"].includes(part))
        )
          continue;
      }
      const key = part + "/" + axis;
      if (!bucket.has(key))
        bucket.set(key, {
          part,
          axis,
          title: parts[part] + " · " + labels[axis],
          views: [],
          priority: 0,
        });
      const item = bucket.get(key);
      if (item.views.includes(i) && !crop) continue;
      if (!item.views.includes(i)) item.views.push(i);
      item.priority += (f.confidence === "high" ? 2 : 1) + (crop ? 1 : 0);
    }
  return [...bucket.values()].sort((a, b) => b.priority - a.priority).slice(0, 12);
}
function groups(rigs, { part, axis }) {
  const ids = (fn) => rigs.flatMap((r, i) => (fn(r) ? [i] : []));
  const coil = ids((r) => r.coil && r.coil.R > 12);
  if (axis === "fork")
    return part === "temple" ? [ids((r) => r.layer === "temple" && r.partId === 6)] : [];
  if (axis === "spread" && !["back", "ends"].includes(part)) return [];
  switch (part) {
    case "bangs":
      return [
        ids((r) => r.kind === "face" && r.partId < 3),
        ids((r) => r.kind === "face" && [3, 4].includes(r.partId)),
      ];
    case "temple":
      return [5, 6].map((id) => ids((r) => r.kind === "face" && r.partId === id));
    case "sideCurl":
      return [7, 8].map((id) => ids((r) => r.kind === "curl" && r.partId === id));
    case "flyaway":
      return [ids((r) => r.arc === "ear")];
    case "shoulder":
      return ["shoulder", "outer", "ear"].map((a) => ids((r) => r.arc === a));
    case "crown":
      return [ids((r) => r.layer === "shield")];
    case "tuft":
      return [ids((r) => r.kind === "tuft")];
    case "back":
    case "ends":
      return [
        coil,
        ...Array.from({ length: 5 }, (_, k) => coil.filter((i) => rigs[i].partId % 11 === 6 + k)),
      ];
  }
  return [];
}
function modify(rig, d, axis, t) {
  if (axis === "fork") return { ...d, fork: clamp((d.fork ?? 0) + 0.3 * t, 0, 1.1) };
  if (rig.coil && (axis === "curl" || axis === "fan"))
    return { ...d, lead: clamp((d.lead ?? 0) + t * 0.36, -0.46, 0.93) };
  return { ...d, visual: { ...d.visual, [axis]: t } };
}
function rules(r, base, holdout, reject) {
  const problem = reject(r, base, holdout);
  if (problem) return problem;
  if (
    r.train < base.train - 0.00001 ||
    r.tail < base.tail - 0.0005 ||
    r.local.hookPx > base.local.hookPx + 1
  )
    return "初拟合指标退化";
  if (!holdout && r.check < base.check - 0.0001) return "斜视退化";
  return null;
}
export async function search({
  model,
  start,
  holdout,
  assess,
  reject,
  signal,
  status,
  render,
  before,
  data,
  queue,
  budget = 180,
}) {
  let current = start,
    accepted = before;
  const deny = (reason) => (data.rejected[reason] = (data.rejected[reason] || 0) + 1);
  for (const item of queue) {
    status("复测 " + item.title + " · " + data.trials + " 个候选");
    for (const ids of groups(model.rigs, item)) {
      if (!ids.length || data.trials >= budget) continue;
      signal.throwIfAborted();
      let best = current;
      for (const t of [1, -1, 0.5, -0.5, 0.25, -0.25]) {
        const pose = current.pose.slice(),
          details = current.details.slice();
        for (const i of ids) {
          details[i] = modify(model.rigs[i], details[i], item.axis, t);
          pose[i] = sweep(model.rigs[i], current.coeffs[i], details[i]);
        }
        const r = assess(pose, details);
        data.trials++;
        const reason = rules(r, start, holdout, reject);
        if (reason) deny(reason);
        else if (r.objective < best.objective - 0.015) best = r;
      }
      if (best !== current) {
        const proposed = render(best.pose);
        const improvement = score(accepted) - score(proposed);
        if (
          improvement < 0.000005 ||
          proposed.some((row, i) => row.delta > before[i].delta + 0.005)
        )
          deny("带材质画面退化");
        else {
          data.changes.push({
            ...item,
            names: ids.map((i) => model.rigs[i].title),
            ids,
            values: ids.map((i) => best.details[i]),
            gain: current.objective - best.objective,
            improvement,
          });
          current = best;
          accepted = proposed;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  data.scheduled = queue;
  return { current, accepted };
}
export async function critic({
  model,
  image,
  start,
  holdout,
  assess,
  reject,
  signal,
  status,
  capture,
  restore,
  control = false,
  request = ask,
}) {
  const views = viewGroups(holdout).flat();
  const render = (pose) => frames(image, model, pose, views, capture, restore);
  const before = render(start.pose);
  const data = {
    views: [],
    trials: 0,
    rejected: {},
    changes: [],
    before: coverage(before),
    votes: [],
  };

  const panels = [...before, ...closeups(image, model, before, start.pieces)];
  for (const row of panels) {
    status(
      "视觉评审 " +
        (data.views.length + 1) +
        " / " +
        panels.length +
        " · " +
        viewName(row.i) +
        (row.crop?.part ?? "")
    );
    const { model: name, findings } = await request(board([row]), false, signal);
    if (!Array.isArray(findings) || !findings.length) throw Error("视觉模型缺少评审结果");
    data.model = name;
    data.views.push({ i: row.i, crop: row.crop, findings });
  }
  const queue = rank(data.views);
  let { current, accepted } = await search({
    model,
    start,
    holdout,
    assess,
    reject,
    signal,
    status,
    render,
    before,
    data,
    queue,
  });
  data.proposal = coverage(accepted);
  if (data.changes.length) {
    const order = before
      .map((row, k) => ({ k, change: Math.abs(row.delta - accepted[k].delta) }))
      .sort((a, b) => b.change - a.change)
      .slice(0, 3);
    const pick = (rows) => order.map(({ k }) => rows[k]);
    data.compared = pick(before).map((v) => v.i);
    // Swap A/B to expose column bias. Only a consistent preference for
    // the unmodified checkpoint vetoes a numerically successful change.
    for (const reverse of [false, true]) {
      status("交换左右位置复核 " + (reverse ? 2 : 1) + " / 2");
      const reply = await request(
        board(pick(reverse ? accepted : before), pick(reverse ? before : accepted)),
        true,
        signal
      );
      if (!["A", "B", "tie"].includes(reply.pick)) throw Error("视觉复核格式异常");
      const winner =
        reply.pick === "tie" ? "tie" : (reply.pick === "A") === reverse ? "after" : "before";
      data.votes.push({ ...reply, reverse, winner });
    }
    data.rollback = data.votes.every((v) => v.winner === "before");
    if (data.rollback) {
      current = start;
      accepted = before;
    }
  }
  data.after = coverage(accepted);
  let controlPose;
  if (control) {
    // Equal-budget reference search. Same mesh, two-sided steps, mask
    // tests and rendered coverage guard, without the learned ordering.
    const fixed = [
      "bangs width",
      "temple fan",
      "sideCurl curl",
      "flyaway width",
      "shoulder fan",
      "crown fan",
      "back curl",
      "ends spread",
      "tuft curl",
      "temple width",
      "shoulder width",
      "tuft width",
    ].map((key) => {
      const [part, axis] = key.split(" ");
      return { part, axis, title: parts[part] + " · " + labels[axis] };
    });
    const stats = { trials: 0, rejected: {}, changes: [] };
    const baseline = await search({
      model,
      start,
      holdout,
      assess,
      reject,
      signal,
      status: (s) => status("固定规则对照 · " + s),
      render,
      before,
      data: stats,
      queue: fixed,
      budget: data.trials,
    });
    controlPose = baseline.current.pose;
    const { train, check, obliqueError, objective, tail } = baseline.current;
    data.control = {
      ...stats,
      train,
      check,
      obliqueError,
      objective,
      tail,
      coverage: coverage(baseline.accepted),
    };
  }
  return { current, data, controlPose };
}
