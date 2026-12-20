import { Vector3 } from "three";
import { auditTip, crease, qualityPenalty } from "./curl-quality.js";
import { tipSegments } from "./curl-mesh.js";
import { sectionIndex } from "./rear-cuts.js";

const { max, min, abs, exp } = Math;
const stride = 39;
// Keep both end rows. At the start of a triple-density tip the
// incoming interval is three times longer than the outgoing one.
function smooth(p, cut, passes) {
  let a = p,
    b = new Float32Array(a.length);
  for (let it = 0; it < passes; it++) {
    b.set(a);
    for (let j = 1; j < p.length / stride - 1; j++) {
      const left = j === cut ? 0.25 : 0.5;
      for (let i = j * stride; i < (j + 1) * stride; i++)
        b[i] += 0.54 * (left * (a[i - stride] - a[i]) + (1 - left) * (a[i + stride] - a[i]));
    }
    [a, b] = [b, a === p ? new Float32Array(a.length) : a];
  }
  return a;
}
// Preserve the V between the two tips. Fit only the component normal
// to the plane through those tips and the deepest point of the cut.
function projectFork(p, span, strength) {
  const q = p.slice(),
    n = q.length / stride - 1;
  const get = (j, k) => new Vector3().fromArray(p, j * stride + 3 * k);
  const a = get(n, 0),
    b = get(n, 12),
    c = get(n, 7);
  const normal = b.sub(a).cross(c.sub(a)).normalize();
  for (let j = n - span + 1; j <= n; j++) {
    const t = 1 - (n - j) / span,
      blend = t * t * (3 - 2 * t) * strength;
    for (let k = 0; k < 13; k++) {
      const v = get(j, k);
      const d = normal.dot(v) - normal.dot(a);
      v.addScaledVector(normal, -blend * d).toArray(q, j * stride + 3 * k);
    }
  }
  return q;
}
function cutAt(lock, p, rig) {
  return p.length === lock.rest.length ? -1 : lock.rows - 1 - tipSegments(rig.coil);
}

// Parameterize displacement by distance along the spine, independent
// of cage density. The whole cross-section moves together. Width
// correction scales the curved profile about its own centre.
function offset(p, lock, o) {
  const q = p.slice(),
    { scale: s, position } = lock.mesh.parent;
  const dist = [0];
  let anchor = 0,
    error = Infinity;
  for (let j = 0; j < p.length / stride; j++) {
    const k = stride * j + 18;
    if (j)
      dist.push(
        dist[j - 1] +
          Math.hypot(
            (p[k] - p[k - stride]) * s.x,
            (p[k + 1] - p[k - stride + 1]) * s.y,
            (p[k + 2] - p[k - stride + 2]) * s.z
          )
      );
    const d = abs(226 - p[k + 1] * s.y - position.y - o.h);
    if (d < error) {
      error = d;
      anchor = j;
    }
  }
  for (let j = 1; j < dist.length; j++) {
    const t = min(1, dist[j] / 100);
    const f = t * t * (3 - 2 * t) * exp(-0.5 * ((dist[j] - dist[anchor]) / o.radius) ** 2);
    const k = j * stride;
    for (let c = k; c < k + stride; c += 3) {
      q[c] += f * (o.x / s.x + o.width * (p[c] - p[k + 18]));
      q[c + 1] += f * o.width * (p[c + 1] - p[k + 19]);
      q[c + 2] += f * (o.z / s.z + o.width * (p[c + 2] - p[k + 20]));
    }
  }
  return q;
}
export function applyRepair(lock, rig, raw, o) {
  if (o.h != null)
    return offset(o.passes ? smooth(raw, cutAt(lock, raw, rig), o.passes) : raw, lock, o);
  const q = smooth(raw, cutAt(lock, raw, rig), o.passes);
  // A full-leaf correction can move an already calibrated return.
  // Retry only one end, with a smooth transition to the untouched rows.
  if (o.protect) {
    const n = raw.length / stride - 1;
    for (let j = 0; j <= n; j++) {
      const u = o.protect === "tip" ? j / n : 1 - j / n;
      const t = max(0, min(1, (u - o.start) / 0.2));
      const weight = t * t * (3 - 2 * t);
      for (let k = j * stride; k < (j + 1) * stride; k++) q[k] += weight * (raw[k] - q[k]);
    }
  }
  return o.span ? projectFork(q, o.span, o.blend) : q;
}

function fairSteps(detail) {
  const options = [1, 2, 3, 5, 8, 12].map((passes) => ({ passes }));
  if (detail.fork)
    for (const span of [18, 21, 24, 27, 31])
      for (const blend of [0.72, 0.84, 1]) options.push({ passes: 3, span, blend });
  return options;
}

function drift(l, a, b) {
  const s = l.mesh.parent.scale;
  let sum = 0,
    peak = 0;
  for (let j = 0; j < a.length; j += 3) {
    const d =
      ((a[j] - b[j]) * s.x) ** 2 +
      ((a[j + 1] - b[j + 1]) * s.y) ** 2 +
      ((a[j + 2] - b[j + 2]) * s.z) ** 2;
    sum += d;
    peak = max(peak, d);
  }
  return { rms: Math.sqrt((sum * 3) / a.length), peak: Math.sqrt(peak) };
}
function excess(q) {
  return (
    max(0, q.normal - 22) +
    max(0, q.center - 20) +
    max(0, q.rail - 30) +
    max(0, q.jump - 14) +
    q.fold * 50
  );
}
function audit(model, i, p) {
  const lock = model.locks[i];
  const q = auditTip(lock, p, p.length / stride - 1);
  const cut = cutAt(lock, p, model.rigs[i]);
  const tip = cut < 0 ? null : auditTip(lock, p, p.length / stride - 1 - cut);
  return {
    i,
    name: model.rigs[i].title,
    ...q,
    reason: crease(q) || (tip && crease(tip)),
    tip,
    excess: excess(q) + (tip ? excess(tip) : 0),
  };
}
function acceptable(r, start, holdout) {
  if (
    !Number.isFinite(r.objective) ||
    r.intrusion > start.intrusion + 0.001 ||
    r.layers.reversed > start.layers.reversed
  )
    return "衣装或层序";
  if (r.rear.hits > start.rear.hits || r.rear.visible.length > start.rear.visible.length)
    return "后发穿插";
  if (
    r.frontError > start.frontError + 0.25 ||
    r.profileError > start.profileError + 0.45 ||
    r.backError > start.backError + 0.5 ||
    r.tail < start.tail - 0.004 ||
    r.train < start.train - 0.0025 ||
    r.local.outlinePx > start.local.outlinePx + 0.85 ||
    r.local.hookPx > start.local.hookPx + 0.5 ||
    r.local.returnPx < start.local.returnPx - 0.7
  )
    return "轮廓偏离";
  if (!holdout && (r.check < start.check - 0.003 || r.obliqueError > start.obliqueError + 0.25))
    return "斜面偏离";
  return null;
}
const pause = () => new Promise((resolve) => setTimeout(resolve, 0));
function dense(locks, rigs, pose, step) {
  const indexes = [0, Math.PI / 4, -Math.PI / 4].map((a) =>
    sectionIndex(locks, rigs, pose, step, -64, a, a === 0)
  );
  return (i, j) => {
    const [back, left, right] = indexes.map((scan) => scan(i, j));
    return {
      hits: back.hits,
      back: back.seen,
      left: left.seen,
      right: right.seen,
      views: [back, left, right],
    };
  };
}
function counts(c) {
  return { hits: c.hits, back: c.back, left: c.left, right: c.right };
}
// Independent audit at odd heights and narrower viewing angles. Never
// used to choose a candidate or an iteration count.
function verifyContacts(locks, rigs, pose) {
  const [back, left, right] = [0, Math.PI / 6, -Math.PI / 6].map((yaw) =>
    sectionIndex(locks, rigs, pose, 2, -63, yaw)()
  );
  return {
    hits: back.hits,
    visible: back.visible,
    left: left.seen,
    right: right.seen,
    pairs: back.pairs
      .filter((p) => p.visible)
      .map(({ a, b, n, visible }) => ({ a, b, n, visible })),
  };
}
function summary(a, c) {
  return { locks: a, flagged: a.filter((x) => x.reason).length, ...counts(c) };
}

export async function refineSurfaces({
  model,
  start,
  assess,
  holdout,
  active,
  progress,
  rounds = 10,
}) {
  const { locks, rigs } = model;
  let current = start;
  model.topology(start.pose);
  const testPose = start.pose.slice();
  let quality = testPose.map((p, i) => audit(model, i, p));
  const scan = dense(locks, rigs, testPose, 4);
  let contacts = scan();
  const report = { initial: summary(quality, contacts), rounds: [], trials: 0 };
  const restore = () => {
    for (let i = 0; i < locks.length; i++) testPose[i] = current.pose[i];
  };
  // Refit before contact search, then retry blocked locks after their
  // neighbours move. Each stage is an independently selectable mesh.
  const schedule = [0];
  for (let pass = 1; pass <= rounds; pass++) {
    schedule.push(pass);
    if (pass === 2 || pass === rounds) schedule.push(0);
  }
  schedule.push(-1);
  for (const pass of schedule) {
    const changes = [],
      rejected = {};
    const reject = (k) => (rejected[k] = (rejected[k] || 0) + 1);
    const trials = report.trials;
    const retry = pass <= 0;
    if (retry && report.rounds.length && !quality.some((q) => q.reason)) continue;
    const groups = retry
      ? quality
          .filter((q) => q.reason)
          .sort((a, b) => b.excess - a.excess)
          .map((q) => ({ ids: [q.i] }))
      : hotspots(contacts, pass);
    for (const group of groups) {
      if (!active()) return;
      const ids = group.ids,
        i = ids[0],
        j = ids[1];
      const options = [];
      const joint = ids.length === 2;
      const actions = joint
        ? moves(group, pass)
        : pass < 0
          ? ["tip", "root"].flatMap((protect) =>
              [0.42, 0.62].flatMap((start) =>
                [1, 3, 5, 8].map((passes) => [{ protect, start, passes }])
              )
            )
          : fairSteps(current.details[i]).map((o) => [o]);
      const was = joint ? scan(i, j) : null;
      for (const ops of actions) {
        report.trials++;
        const qs = [],
          params = [];
        let bad = false,
          motion = 0,
          penalty = 0;
        for (let k = 0; k < ids.length; k++) {
          if (!ops[k]) continue;
          const id = ids[k],
            lock = locks[id],
            raw = current.pose[id];
          if (joint && quality[id].reason) ops[k].passes = 2;
          const p = applyRepair(lock, rigs[id], raw, ops[k]);
          const q = audit(model, id, p),
            old = quality[id];
          if (q.reason) {
            bad = true;
            break;
          }
          const { rms, peak } = drift(lock, start.pose[id], p);
          if (peak > 51 || rms > 20) {
            bad = true;
            break;
          }
          motion += rms * 0.1 + peak * 0.05;
          penalty += qualityPenalty(q) - qualityPenalty(old);
          qs.push(q);
          params.push({ id, p, op: ops[k] });
        }
        if (bad) {
          reject("曲面或位移");
          continue;
        }
        for (const { id, p } of params) testPose[id] = p;
        let cost = penalty + motion;
        if (joint) {
          const c = scan(i, j);
          cost += impact(c, was);
        }
        if (!joint || cost < 0) options.push({ cost, params, qs });
        restore();
      }
      for (const candidate of options
        .sort((a, b) => a.cost - b.cost)
        .slice(0, joint ? 3 : pass < 0 ? 16 : 6)) {
        const { params, qs } = candidate;
        const details = current.details.slice();
        for (const { id, p, op } of params) {
          testPose[id] = p;
          details[id] = { ...details[id], repairs: [...(details[id].repairs || []), op] };
        }
        const next = assess(testPose.slice(), details);
        let why = acceptable(next, start, holdout);
        if (
          !why &&
          joint &&
          (next.rear.hits > current.rear.hits ||
            next.rear.visible.length > current.rear.visible.length)
        )
          why = "后发穿插";
        if (!why) {
          const c = scan();
          if (
            joint &&
            (c.hits > contacts.hits ||
              c.back > contacts.back ||
              c.left > contacts.left ||
              c.right > contacts.right ||
              impact(c, contacts) >= 0)
          )
            why = "多方向相交";
          else if (
            !joint &&
            (c.hits > report.initial.hits ||
              c.back > report.initial.back ||
              c.left > report.initial.left ||
              c.right > report.initial.right)
          )
            why = "多方向相交";
          else {
            const mod = qs.map((q) => q.i);
            changes.push({
              names: qs.map((q) => q.name),
              ids: mod,
              ops: params.map((x) => x.op),
              before: mod.map((id) => quality[id]),
              after: qs,
              contacts: counts(c),
            });
            current = next;
            contacts = c;
            quality = quality.slice();
            for (const q of qs) quality[q.i] = q;
            break;
          }
        }
        reject(why);
        restore();
      }
      await pause();
    }
    if (!active()) return;
    const round = {
      pass: !report.rounds.length
        ? "全片复拟"
        : pass < 0
          ? "分段复拟"
          : retry
            ? "曲面复查"
            : "避让 " + pass,
      trials: report.trials - trials,
      changes,
      rejected,
      ...summary(quality, contacts),
    };
    report.rounds.push(round);
    progress(current, round);
  }
  report.final = summary(
    current.pose.map((p, i) => audit(model, i, p)),
    scan()
  );
  report.initial.validation = verifyContacts(locks, rigs, start.pose);
  report.final.validation = verifyContacts(locks, rigs, current.pose);
  report.rounds.at(-1).validation = report.final.validation;
  return { current, report };
}

// A crossing in a single camera does not imply a collision. Only
// schedule two sheets whose actual horizontal sections intersect.
function impact(c, old) {
  return (
    26 * (c.back - old.back) + 6 * (c.left + c.right - old.left - old.right) + c.hits - old.hits
  );
}
function hotspots(contacts, pass) {
  const [base] = contacts.views;
  const jobs = base.pairs.map((pair) => {
    const { a, b, heights } = pair;
    const seen = contacts.views.map((view) =>
      view.visible.filter((p) => p[0] === a && p[1] === b).map((x) => x[3])
    );
    const focus = seen[0].length ? seen[0] : seen[1].concat(seen[2]);
    const list = (focus.length ? focus : heights).slice().sort((a, b) => a - b);
    const bands = [];
    for (const h of list) {
      if (!bands.length || h - bands.at(-1).at(-1) > 32) bands.push([]);
      bands.at(-1).push(h);
    }
    bands.sort((a, b) => b.length - a.length);
    const band = bands[pass % 2 === 0 && bands.length > 1 ? 1 : 0];
    return {
      ids: [a, b],
      h: band[band.length >> 1],
      length: band.at(-1) - band[0],
      cost: 26 * seen[0].length + 6 * (seen[1].length + seen[2].length) + pair.n,
      primary: seen[0].length,
    };
  });
  const order = jobs.sort((a, b) => b.cost - a.cost);
  const take = (xs, n) => xs.slice(0, n);
  return [
    ...take(
      order.filter((j) => j.primary),
      pass > 3 ? 10 : 7
    ),
    ...take(
      order.filter((j) => !j.primary),
      6
    ),
  ];
}
function moves({ h, length }, pass) {
  // Alternating broad bends and fine adjustments helps with both
  // long overlaps and small crossings near the ends of the arches.
  const [size, span] = [
    [27, 108],
    [16, 72],
    [37, 155],
    [8, 65],
    [21, 95],
    [12, 120],
    [6, 50],
    [13, 65],
    [23, 125],
    [4, 65],
  ][pass - 1] ?? [10, 65];
  const radius = max(span, length * 0.65);
  const steps = [];
  for (const s of [-1, 1]) {
    const delta = (v, side = 0, width = 0) => ({ x: side, z: v, h, width, radius });
    const a = s * size;
    steps.push(
      [delta(a), null],
      [null, delta(a)],
      [delta(a * 0.6), delta(-a * 0.6)],
      [delta(a * 0.35, a * 0.45), delta(-a * 0.35, -a * 0.45)],
      [delta(0, a * 0.6), null],
      [null, delta(0, a * 0.6)]
    );
  }
  steps.push(
    [{ x: 0, z: 0, h, width: -0.12, radius }, null],
    [null, { x: 0, z: 0, h, width: -0.12, radius }]
  );
  if (pass >= 7) {
    for (const s of [-1, 1])
      for (const t of [-1, 1]) {
        const o = { x: s * size * 0.65, z: t * size * 0.8, h, width: -0.04, radius };
        steps.push([o, null], [null, { ...o }]);
      }
  }
  return steps;
}
