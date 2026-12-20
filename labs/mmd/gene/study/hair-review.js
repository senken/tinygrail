import { refineSurfaces } from "./surface-fit.js";
import { rebuildCurls } from "./curl-solver.js";
import { critic } from "./hair-critic.js";
import { sweep } from "./radial-hair.js";
import { detailTargets } from "./detail-targets.js";

const { min, max, abs } = Math;
const clamp = (v, a, b) => min(b, max(v, a));
const yieldFrame = () => new Promise((resolve) => setTimeout(resolve, 0));

// The obliques are strictly report-only for a withheld run, including
// acceptance, tie-breaking, proposal order and stopping.
function objective(r, holdout, separation) {
  const d = r.local;
  return (
    (r.loss + separation * r.overlaps) / 260 +
    (holdout ? 0 : r.obliqueError * 2.8) +
    220 * (1 - r.tail) +
    380 * (1 - r.train) +
    d.hookPx * 2.1 +
    d.outlinePx * 3.4 +
    d.hemPx * 0.67 +
    d.rippleError * 7 +
    abs(d.referenceRipple - d.ripplePx) * 10 +
    d.turnError * 1.6 +
    abs(d.notchUnits - 17) * 0.81 +
    r.rear.visible.length * 0.45 +
    r.rear.hits * 0.014
  );
}
function reject(r, base, holdout) {
  if (!Number.isFinite(r.objective)) return "无效几何";
  if (r.intrusion > base.intrusion + 0.001) return "侵入衣装";
  if (
    r.layers.reversed > base.layers.reversed ||
    r.rear.visible.length > base.rear.visible.length ||
    r.rear.hits > base.rear.hits
  )
    return "层序或相交";
  const relief = (d) => abs(d.referenceRipple - d.ripplePx);
  if (
    relief(r.local) > relief(base.local) + 0.001 ||
    r.local.outlinePx > base.local.outlinePx + 0.05 ||
    r.local.rippleError > base.local.rippleError + 0.01
  )
    return "后发下缘退化";
  if (
    [2, 4].some((i) => r.iou[i] < base.iou[i] - 0.004) ||
    r.train < base.train - 0.002 ||
    r.tail < base.tail - 0.002 ||
    r.frontError > base.frontError + 0.25 ||
    r.profileError > base.profileError + 0.35 ||
    r.backError > base.backError + 0.4
  )
    return "其他视角退化";
  if (!holdout && (r.obliqueError > base.obliqueError + 0.1 || r.check < base.check - 0.003))
    return "斜视退化";
  return null;
}

// Per-piece trust regions shrink around the current best, not around
// the starting mesh. All variants in one block compete against a no-op.
function* proposals(targets, model, current, pass) {
  const { hooks, arcs, forks, coils } = targets;
  const step = 2 ** (1 - pass);
  const single = (i, variants) => ({ ids: [i], variants: variants.map((d) => [d]) });
  for (const i of arcs) {
    const ear = model.rigs[i].arc === "ear";
    const { depth = 0 } = current().details[i];
    const limit = ear ? 50 : 57;
    yield single(
      i,
      [-0.5, 0.5, 1].map((v) => ({ depth: clamp(depth + v * limit * step, 0, limit) }))
    );
  }
  for (const { i, target } of hooks) {
    const { details, pose } = current();
    const { drop = 0, hook = 0, reach = 0, lift = 0 } = details[i];
    const p = pose[i];
    const dx = abs(p.at(-21)) - target.x * 1.35;
    const dy = target.bottom * 1.35 - 388 * 1.35 + p.at(-20) + 170;
    const turn = clamp(((target.bottom - target.y) * 1.35) / 36 + 0.51, 0.72, 1.2);
    if (pass === 1) {
      yield single(
        i,
        [0, 10, 21].flatMap((lift) =>
          [0.82, 1.08].map((s) => ({
            drop: clamp(dy + 13, 12, 40) * s,
            reach: clamp(dx, 0, 30),
            hook: turn * s,
            lift,
          }))
        )
      );
    } else {
      yield single(
        i,
        [-1, 1].flatMap((s) => [
          { drop: clamp(drop + s * 14 * step, 0, 44) },
          { hook: clamp(hook + s * 0.45 * step, 0, 1.26) },
          { reach: clamp(reach + s * 15 * step, 0, 32) },
          { lift: clamp(lift + s * 14 * step, 0, 24) },
        ])
      );
    }
  }
  // Match a template style cue symmetrically. Unlike the centreline
  // terms, this is a prior and is not evidence from the turnaround.
  if (forks.length) {
    const { fork = 0 } = current().details[forks[0]];
    yield {
      ids: forks,
      variants: [-0.5, 0.5, 0.8, 1].map((v) =>
        forks.map(() => ({ fork: clamp(fork + v * step, 0, 1.1) }))
      ),
    };
  }
  // Larger measured residuals get first choice of the remaining space.
  const order = current()
    .local.rear.slice()
    .sort((a, b) => abs(b.bias) + b.error - abs(a.bias) - a.error);
  for (const { i, bias, curl } of order) {
    const target = coils.find((c) => c.i === i);
    const { rise = 0, drop = 0, lead = 0 } = current().details[i];
    const shape = {
      rise: clamp(rise + 2.65 * (target.rise - curl), 0, 38),
      drop: clamp(drop - 2.36 * bias + (pass === 1 ? 5 : 0), -36, 38),
    };
    const size = 0.55 * step;
    yield single(i, [
      shape,
      { rise: shape.rise },
      { drop: shape.drop },
      ...[-1, 1].map((v) => ({ ...shape, lead: clamp(lead + v * size, -0.46, 0.93) })),
      ...[-1, 1].flatMap((v) => [
        { lead: clamp(lead + v * size, -0.46, 0.93) },
        { drop: clamp(drop + v * step * 26, -36, 38) },
      ]),
    ]);
  }
  // When neighbouring ends compete for the same bottom contour, lift
  // one and lower the other in a single transaction. Either can lead.
  const adjacent = coils.slice().sort((a, b) => a.col - b.col);
  for (let j = 1; j < adjacent.length; j++) {
    const a = adjacent[j - 1],
      b = adjacent[j];
    if (b.col - a.col > 45) continue;
    const ids = [a.i, b.i];
    const d = current().details;
    const gap = clamp(max(a.rise, b.rise) * 1.6, 12, 24) * Math.sqrt(step);
    yield {
      ids,
      variants: [-1, 1].map((v) =>
        ids.map((i, k) => ({ drop: clamp((d[i].drop ?? 0) + gap * v * (k ? 1 : -1), -36, 38) }))
      ),
    };
  }
}
function metrics(r) {
  const {
    train,
    check,
    tail,
    frontError,
    obliqueError,
    profileError,
    backError,
    intrusion,
    local,
    objective,
    layers,
    rear,
  } = r;
  return {
    iou: r.iou,
    train,
    check,
    tail,
    frontError,
    obliqueError,
    profileError,
    backError,
    intrusion,
    local,
    objective,
    reversed: layers.reversed,
    hits: rear.hits,
    visible: rear.visible.length,
  };
}
// Report failures on the assembled checkpoint. Never select a candidate
// using withheld errors. The thresholds are for triage in this template.
function audit(r, model) {
  const issues = [];
  if (r.intrusion == null) issues.push("缺少衣装碰撞检查");
  else if (r.intrusion > 0) issues.push("衣装侵入");
  if (r.layers.reversed) issues.push("预设层序反转");
  if (r.rear.visible.length) issues.push("背面仍有可见相交");
  if (r.local.hookPx == null || r.local.hookPx > 4) issues.push("长鬓发回勾");
  if (r.local.outlinePx == null || r.local.outlinePx > 6) issues.push("后发下缘");
  if (r.local.ripplePx == null || Math.abs(r.local.ripplePx - r.local.referenceRipple) > 1.5)
    issues.push("后发起伏");
  if (r.obliqueError > 10) issues.push("斜视外缘");
  const weak = r.pieces.filter((p) => p.union >= 50).sort((a, b) => a.iou - b.iou)[0];
  if (weak && weak.iou < 0.55) {
    const id = model.locks.findIndex((l) => l.tag === weak.tag);
    if (id >= 0)
      issues.push([0, 45, 90, -45, -90, 180][weak.view] + "° " + model.rigs[id].title + " 可见区");
  }
  return issues;
}
async function assist(model, image, current, coeffs, holdout, assess, vision) {
  const retrieve = (...args) => ({ ...assess(...args), coeffs });
  const solve = vision.curls ? rebuildCurls : critic;
  return solve({
    ...vision,
    model,
    image,
    start: { ...current, coeffs },
    holdout,
    assess: retrieve,
    reject,
  });
}
function scoring(model, image, holdout, pose) {
  const targets = detailTargets(image, model, pose);
  const { measure, ...reference } = targets;
  const evaluate = model.reviewer(image, holdout);
  const assess = (pose, details, display) => {
    const r = { pose, details, ...evaluate(pose, display), local: measure(pose) };
    r.objective = objective(r, holdout, model.separation ?? 0);
    return r;
  };
  return { targets, reference, assess };
}
export async function review(model, image, canvas, start, holdout, active, progress, vision) {
  const { targets, reference, assess } = scoring(model, image, holdout, start.pose);
  const base = assess(
    start.pose,
    model.rigs.map(() => ({}))
  );
  const report = { version: 1, holdout, reference, initial: metrics(base), passes: [], trials: 0 };
  let current = base;
  for (let pass = 1; pass <= 4; pass++) {
    const rejected = {},
      changes = [];
    let trials = 0;
    for (const { ids, variants } of proposals(targets, model, () => current, pass)) {
      if (!active()) return;
      let best = current;
      const seen = new Set();
      for (const variant of variants) {
        const pose = current.pose.slice(),
          details = current.details.slice();
        let changed = false;
        ids.forEach((i, k) => {
          const d = (details[i] = { ...details[i], ...variant[k] });
          if (Object.keys(d).some((key) => d[key] !== (current.details[i][key] ?? 0))) {
            pose[i] = sweep(model.rigs[i], start.coeffs[i], d);
            changed = true;
          }
        });
        const key = JSON.stringify(ids.map((i) => details[i]));
        if (!changed || seen.has(key)) continue;
        seen.add(key);
        const r = assess(pose, details);
        const reason = reject(r, base, holdout);
        if (reason) rejected[reason] = (rejected[reason] || 0) + 1;
        else if (r.objective < best.objective - 0.015) best = r;
        trials++;
      }
      if (best !== current) {
        changes.push({
          ids,
          names: ids.map((i) => model.rigs[i].title),
          values: ids.map((i) => best.details[i]),
          gain: current.objective - best.objective,
        });
        current = best;
      }
      await yieldFrame();
    }
    if (!active()) return;
    current = assess(current.pose, current.details, canvas);
    report.trials += trials;
    const round = { pass, trials, changes, rejected, result: metrics(current) };
    report.passes.push(round);
    progress({ ...start, ...current, review: round }, base);
    if (!changes.length) break;
  }
  if (vision && active()) {
    try {
      const {
        current: chosen,
        data,
        controlPose,
      } = await assist(model, image, current, start.coeffs, holdout, assess, vision);
      if (!active()) return;
      current = assess(chosen.pose, chosen.details, canvas);
      report.vision = { ...data, result: metrics(current) };
      const round = { ...report.vision, pass: "视觉", changes: data.rollback ? [] : data.changes };
      progress({ ...start, ...current, controlPose, review: round }, base);
    } catch (e) {
      if (!active()) return;
      report.vision = { error: e.message };
    }
  }
  // The surface pass also runs without a critic and after a failed or
  // rolled-back visual review. It operates on the actual chosen pose.
  if (!active()) return;
  const surface = await refineSurfaces({
    model,
    start: current,
    assess,
    active,
    holdout,
    progress: (checkpoint, round) => {
      const r = assess(checkpoint.pose, checkpoint.details, canvas);
      round.result = metrics(r);
      progress({ ...start, ...r, review: round }, base);
    },
  });
  if (!active()) return;
  current = surface.current;
  report.surface = { ...surface.report, result: metrics(current) };
  report.issues = [...reference.warnings, ...audit(current, model)];
  const last = report.surface.final;
  if (
    last.back ||
    last.left ||
    last.right ||
    last.validation.visible.length ||
    last.validation.left ||
    last.validation.right
  )
    report.issues.push("加密横切仍有可见相交");
  for (const q of report.surface.final.locks)
    if (q.reason) report.issues.push(q.name + " " + q.reason);
  report.parameters = current.details.map((detail, i) => ({
    name: model.rigs[i].title,
    coeffs: start.coeffs[i],
    detail,
  }));
  return report;
}
