import { auditTip, qualityPenalty, crease } from "./curl-quality.js";
import { ask, board, frames, viewGroups } from "./vision-boards.js";
import { pairTraces, project, deviation, distance } from "./curl-trace.js";
import { reconstruct, tipSegments, twistCue } from "./curl-mesh.js";

const { min, max, round } = Math;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const loss = (d) => d.center + 0.45 * d.width + 0.12 * d.tip;

function region(t) {
  const xs = t.path.map((p) => p.x),
    ys = t.path.map((p) => p.y);
  const size = t.rear ? 74 : 98;
  const origin = (a, n) => max(0, min(n - size, round((min(...a) + max(...a) - size) / 2)));
  return { x: origin(xs, t.rear ? 400 : 512), y: origin(ys, t.rear ? 240 : 512), size };
}
function tile(frame, t) {
  const { x, y, size } = t.crop;
  function extract(src) {
    const c = document.createElement("canvas");
    c.width = c.height = size;
    c.getContext("2d").drawImage(src, x, y, size, size, 0, 0, size, size);
    return c;
  }
  return { i: t.i, ref: extract(frame.ref), render: extract(frame.render) };
}
// Compare visible light-blue hair with the artwork in a fixed window.
// The cost is also sensitive to width and holes between neighbouring tips.
function overlap(frame, t) {
  const { x, y, size } = t.crop;
  function mask(c) {
    const a = c.getContext("2d").getImageData(x, y, size, size).data;
    const result = new Uint8Array(a.length / 4);
    for (let j = 0; j < a.length; j += 4) {
      const r = a[j],
        g = a[j + 1],
        b = a[j + 2];
      result[j / 4] = +(
        b > r + 43 &&
        b > g + 22 &&
        r < 174 &&
        g > (t.rear ? 72 : 82) &&
        b > (t.rear ? 125 : 140)
      );
    }
    return result;
  }
  let cross = 0,
    total = 0;
  const a = mask(frame.ref),
    b = mask(frame.render);
  for (let k = 0; k < a.length; k++) {
    total += a[k] | b[k];
    cross += a[k] & b[k];
  }
  return cross / max(1, total);
}

function variants(t, pass, prev) {
  const spread = t.issue === "width" ? 1.1 : 1;
  if (pass === 1 || !prev) {
    const weights = pass === 1 ? [0, 0.68, 1] : pass === 2 ? [0.42, 0.92] : [0.28, 0.78];
    const options = weights.flatMap((weight) =>
      (t.rear ? [0, 33, -29, 60] : [0, 14, -10]).flatMap((depth) =>
        [
          [0, 0],
          [0.75, 0],
          [-0.75, 0],
          [0.32, 0.75],
          [-0.32, -0.75],
          [0.5, -0.7],
          [-0.5, 0.7],
        ].map(([roll, twist]) => ({
          twist: twist * (t.issue === "twist" ? 1.25 : 1),
          focus: t.focus,
          weight,
          roll,
          depth,
          width: spread,
          hook: t.issue === "tight" ? 0.85 : 1,
          align: 0,
        }))
      )
    );
    if (!t.rear || pass === 1) return options;
    // When the first pass found no safe match, keep the same depth
    // budget and change how the curl approaches its final depth.
    const delayed = options
      .filter((o) => o.depth > 0)
      .map((o) => ({ ...o, reach: pass === 2 ? 1 : 0.6 }));
    return options.concat(delayed);
  }
  const s = pass === 2 ? 1 : 0.5;
  return [-1, 1].flatMap((sign) => [
    { ...prev, weight: min(1.1, max(0.2, prev.weight + 0.16 * s * sign)) },
    { ...prev, roll: prev.roll + 0.42 * s * sign },
    { ...prev, twist: prev.twist + 0.44 * s * sign },
    ...(prev.twist ? [{ ...prev, focus: max(0.18, min(0.8, prev.focus + 0.16 * s * sign)) }] : []),
    { ...prev, width: prev.width + 0.14 * s * sign },
    { ...prev, depth: prev.depth + 12 * s * sign },
    { ...prev, roll: prev.roll - 0.35 * s * sign, twist: prev.twist + 0.52 * s * sign },
    { ...prev, hook: prev.hook + (t.issue === "weak" ? 0.36 : 0.27) * s * sign },
    ...(t.rear && sign > 0 ? [{ ...prev, align: t.issue === "direction" ? 0.75 : 0.5 }] : []),
  ]);
}

// Local measurements may legitimately disagree with the old two-point
// hook and envelope priors. Keep the old metrics visible and bound drift.
function guard(r, start, prior, holdout) {
  if (!Number.isFinite(r.objective)) return "无效网格";
  if (r.intrusion > start.intrusion + 0.001) return "衣装侵入";
  if (
    r.layers.reversed > start.layers.reversed ||
    r.rear.hits > start.rear.hits ||
    r.rear.visible.length > prior.rear.visible.length
  )
    return "层序或相交";
  if (
    r.train < start.train - 0.0018 ||
    r.tail < start.tail - 0.002 ||
    r.frontError > start.frontError + 0.35 ||
    r.profileError > start.profileError + 0.4 ||
    r.backError > start.backError + 0.4
  )
    return "整体退化";
  if (!holdout && (r.obliqueError > start.obliqueError + 0.15 || r.check < start.check - 0.002))
    return "斜视退化";
  if (r.local.hookPx > start.local.hookPx + 1.8 || r.local.outlinePx > start.local.outlinePx + 0.55)
    return "锚点退化";
  return null;
}

export async function rebuildCurls({
  model,
  image,
  start,
  assess,
  holdout,
  signal,
  status,
  capture,
  restore,
  request = ask,
  remote = true,
}) {
  const ids = viewGroups(holdout).flat();
  const render = (pose, list = ids) => frames(image, model, pose, list, capture, restore);
  const before = render(start.pose);
  const get = (list, t) => list.find((f) => f.i === (t.rear ? 6 : 0));
  const coverage = (list) =>
    Object.fromEntries(
      list.map((f) => [["0°", "45°", "90°", "-45°", "-90°", "180°", "背面发尾"][f.i], 1 - f.delta])
    );
  const data = {
    topology: true,
    views: [],
    trials: 0,
    rejected: {},
    changes: [],
    votes: [],
    rounds: [],
    before: coverage(before),
  };
  const deny = (k) => (data.rejected[k] = (data.rejected[k] || 0) + 1);
  const targets = pairTraces(model, start.pose, before);
  let current = start;
  const audits = new WeakMap();
  function evaluate(t, r) {
    const lock = model.locks[t.i],
      p = r.pose[t.i];
    if (!audits.has(p)) {
      model.topology(r.pose);
      const rows = p.length / 39 - 1 - (lock.rows - 1 - tipSegments(t.rear));
      audits.set(p, { ...deviation(lock, p, t), quality: auditTip(lock, p, rows) });
    }
    return audits.get(p);
  }
  const score = (d) => loss(d) + qualityPenalty(d.quality);
  const measure = (r, list) =>
    targets.map((t) => ({ i: t.i, ...evaluate(t, r), iou: overlap(get(list, t), t) }));
  const stats = (r, list) => {
    const errors = measure(r, list);
    return {
      center: mean(errors.map((x) => x.center)),
      width: mean(errors.map((x) => x.width)),
      iou: mean(errors.map((x) => x.iou)),
      train: r.train,
      tail: r.tail,
      visible: r.rear.visible.length,
      errors,
    };
  };
  for (const t of targets) {
    t.before = evaluate(t, start);
    t.name = model.rigs[t.i].title;
    t.focus = twistCue(t.path);
    t.arcLength = t.path.slice(1).reduce((s, p, j) => s + distance(p, t.path[j]), 0);
    t.maxCenter = 0.3 * t.arcLength;
    t.crop = { ...region(t), part: t.name };
    const source = get(before, t);
    signal.throwIfAborted();
    status(
      (remote ? "Strata" : "本机") +
        " 逐束检查 " +
        (data.views.length + 1) +
        " / " +
        targets.length +
        " · " +
        t.name
    );
    const result = await request(board([tile(source, t)]), false, signal, remote, true);
    if (!result.issue) throw Error("此评审服务尚未支持卷梢，请更新服务或选择 Strata");
    t.issue = result.issue;
    data.model = result.model;
    data.views.push({ i: source.i, crop: t.crop, findings: [result] });
  }
  data.initial = stats(start, before);
  const rank = (t) =>
    score(t.before) *
    (t.issue === "crease" ? 1.5 : t.issue === "match" ? 0.4 : t.issue === "unclear" ? 0.5 : 1);
  const queue = targets.slice().sort((a, b) => rank(b) - rank(a));
  let accepted = before;
  for (let pass = 1; pass <= 3 && queue.length; pass++) {
    const changes = [];
    for (const t of queue) {
      const { i } = t,
        lock = model.locks[i];
      if (t.issue === "match" && t.before.center < 4) continue;
      signal.throwIfAborted();
      status("卷梢重建 " + pass + " / 3 · " + t.name + " · " + data.trials + " 次复测");
      const previous = evaluate(t, current),
        options = [];
      const originalOverlap = overlap(get(accepted, t), t);
      const costOf = (d) => score(d) + (pass === 3 && t.rear ? 1.8 * d.thin : 0);
      function* candidates() {
        const prior = current.details[i].rebuild?.settings;
        yield* variants(t, pass, prior);
        // Re-orient the return independently of the body of a coil.
        // Keep its physical taper, centerline, depth and hook unchanged.
        if (!t.rear || pass !== 3) return;
        const promising = options.slice().sort((a, b) => a.cost - b.cost)[0];
        for (const o of [promising, prior && { settings: prior, error: previous }]) {
          if (o && o.error.thin > 0.35)
            for (const exitRoll of [-1.6, -1, -0.5, 0.5, 1, 1.6]) yield { ...o.settings, exitRoll };
        }
      }
      for (const settings of candidates()) {
        data.trials++;
        const raw = reconstruct(lock, start.pose[i], { ...t, ...settings });
        if (!raw) {
          deny("弯折过急");
          continue;
        }
        const pose = current.pose.slice(),
          details = current.details.slice();
        pose[i] = raw;
        details[i] = { ...details[i], rebuild: { settings, path: t.path, rear: t.rear } };
        const error = evaluate(t, { pose });
        const defect = crease(error.quality);
        if (defect) {
          deny(defect);
          continue;
        }
        // A high absolute improvement can be a false correspondence.
        // Do not stretch across the gap to a short neighbouring stroke.
        if (error.center > t.maxCenter) {
          deny("中轴偏差超过可见弧长的 30%");
          continue;
        }
        if (costOf(error) > costOf(previous) - 0.025 || error.center > previous.center + 0.25) {
          deny("中心线或宽度");
          continue;
        }
        const r = assess(pose, details);
        const rear = r.local.rear.find((v) => v.i === i);
        const tip = project(lock, raw, t.rear);
        if (tip.at(-1).y >= tip.at(-3).y - 0.35 || (rear && rear.curl < 3.5)) {
          deny("回勾不足");
          continue;
        }
        const reason = guard(r, start, current, holdout);
        if (reason) {
          deny(reason);
          continue;
        }
        const cost =
          costOf(error) + 0.12 * (r.objective - current.objective) + 110 * (current.tail - r.tail);
        options.push({ r, error, cost, settings });
      }
      let best = null;
      // Re-render finalists with materials, body and the other locks visible.
      for (const o of options.sort((a, b) => a.cost - b.cost).slice(0, 4)) {
        const [shot] = render(o.r.pose, [t.rear ? 6 : 0]);
        const iou = overlap(shot, t);
        if (iou < originalOverlap - 0.005) {
          deny("局部画面退化");
          continue;
        }
        const cost = o.cost + 42 * (originalOverlap - iou);
        if (cost < (best?.cost ?? costOf(previous)) - 0.015) best = { ...o, cost, shot, iou };
      }
      if (best) {
        const improvement = best.iou - originalOverlap;
        changes.push({
          i,
          names: [t.name],
          title: t.rear ? "后发卷梢" : "长鬓发回勾",
          before: previous,
          after: best.error,
          settings: best.settings,
          improvement,
        });
        current = best.r;
        accepted = accepted.map((f) => (f.i === best.shot.i ? best.shot : f));
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    accepted = render(current.pose);
    const round = { pass, changes, trials: data.trials, ...stats(current, accepted) };
    data.rounds.push(round);
    // Ask again about the largest remaining discrepancy, alternating
    // between temples and back. This can change both priority and modes.
    if (pass < 3) {
      const t = queue
        .filter((t) => t.rear === (pass === 2))
        .sort((a, b) => loss(evaluate(b, current)) - loss(evaluate(a, current)))[0];
      if (t) {
        status("第 " + pass + " 轮局部复查 · " + t.name);
        const frame = get(accepted, t);
        const result = await request(board([tile(frame, t)]), false, signal, remote, true);
        t.issue = result.issue;
        round.recheck = { i: t.i, name: t.name, ...result };
        data.views.push({ i: frame.i, crop: t.crop, pass, findings: [result] });
        queue.sort((a, b) => rank(b) - rank(a));
      }
    }
  }
  data.changes = [...new Map(data.rounds.flatMap((r) => r.changes).map((c) => [c.i, c])).values()];
  data.proposal = coverage(accepted);
  if (data.changes.length) {
    const changed = targets.filter((t) => current.details[t.i].rebuild);
    // Keep one pair of votes per layout. Include the most improved
    // rear crop and one example from each side when available.
    const impact = (t) => loss(t.before) - loss(evaluate(t, current));
    const sorted = changed.sort((a, b) => impact(b) - impact(a));
    const focus = [...sorted.filter((t) => !t.rear), ...sorted.filter((t) => t.rear)].slice(0, 3);
    data.compared = focus.map((t) => t.name);
    const pick = (list) => focus.map((t) => tile(get(list, t), t));
    for (const reverse of [false, true]) {
      status((remote ? "Strata" : "本机") + " 局部盲评 " + (reverse ? 2 : 1) + " / 2");
      const result = await request(
        board(pick(reverse ? accepted : before), pick(reverse ? before : accepted)),
        true,
        signal,
        remote,
        true
      );
      const winner =
        result.pick === "tie" ? "tie" : (result.pick === "A") === reverse ? "after" : "before";
      data.votes.push({ ...result, reverse, winner });
    }
    data.rollback = data.votes.every((v) => v.winner === "before");
    if (data.rollback) {
      current = start;
      accepted = before;
    }
  }
  data.after = coverage(accepted);
  data.final = stats(current, accepted);
  data.traces = targets.map((t) => {
    const sample = (r) =>
      project(model.locks[t.i], r.pose[t.i], t.rear).slice(
        -1 - tipSegments(t.rear) * (r.details[t.i].rebuild ? 3 : 1)
      );
    return {
      ...t,
      old: sample(start),
      new: sample(current),
      rebuilt: !!current.details[t.i].rebuild,
      warning: crease(evaluate(t, current).quality),
    };
  });
  return { current, data };
}
