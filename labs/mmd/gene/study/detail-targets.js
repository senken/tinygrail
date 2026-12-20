import { hairCenters } from "./fringe-gpu.js";

const { min, max, abs, round, hypot } = Math;
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const quantile = (a, q) => a.slice().sort((a, b) => a - b)[round(q * (a.length - 1))];

// This profile is calibrated to the registered blue-haired turnaround.
// Return no evidence for empty/ambiguous crops, never a synthetic landmark.
function envelope(image, x, y, width, height, front) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext("2d");
  g.drawImage(image, x, y, width, height, 0, 0, width, height);
  const pixels = g.getImageData(0, 0, width, height).data;
  return Array.from({ length: width }, (_, i) => {
    for (let j = height - 1; j >= 0; j--) {
      const k = (j * width + i) * 4;
      const r = pixels[k],
        green = pixels[k + 1],
        b = pixels[k + 2];
      if (
        b > r + 33 &&
        b > green + 21 &&
        green > (front ? 85 : 56) &&
        b > (front ? 155 : 108) &&
        r < 171
      )
        return y + j;
    }
    return null;
  });
}

function hookTarget(front, side) {
  const band = Array.from({ length: 68 }, (_, k) => ({
    x: k + 52,
    y: front[128 + side * (k + 52)],
  }));
  const bottom = max(...band.map((p) => p.y));
  const region = band.filter((p) => p.y >= bottom - 18);
  const tip = region[0];
  if (
    bottom < 459 ||
    region.length < 16 ||
    region.length > 60 ||
    tip.x <= 52 ||
    tip.y >= bottom - 4
  )
    return null;
  return { x: tip.x, y: tip.y, bottom };
}

function turn(lock, raw) {
  const { scale, position } = lock.mesh.parent;
  let low = Infinity,
    x;
  for (let j = raw.length - 21; j > raw.length * 0.7; j -= 39)
    if (raw[j + 1] < low) {
      low = raw[j + 1];
      x = raw[j];
    }
  return {
    lowest: low * scale.y + position.y,
    tip: raw.at(-20) * scale.y + position.y,
    x: x * scale.x,
    end: raw.at(-21) * scale.x,
  };
}

// Depth of the cut relative to the chord joining the two tips. This
// measures a geometric prior, not an image-space detection of a fork.
function notch(p) {
  const j = p.length - 39;
  const point = (k) => p.slice(j + k * 3, j + k * 3 + 3);
  const a = point(0),
    b = point(12),
    c = point(7);
  const delta = (p, q) => Array.from(p, (v, i) => v - q[i]);
  const u = delta(b, a),
    v = delta(c, a);
  const f = u.reduce((s, x, i) => s + x * v[i], 0) / max(1, hypot(...u) ** 2);
  return min(hypot(...v.map((x, i) => x - f * u[i])), hypot(...u));
}

export function detailTargets({ six, sheet }, model, initial) {
  const { locks, rigs } = model;
  const front = envelope(six, hairCenters[0] - 128, 397, 257, 91, true);
  const back = envelope(sheet, 1034, 440, 400, 95, false);
  const hooks = [],
    coils = [],
    forks = [],
    arcs = [],
    warnings = [];
  rigs.forEach((r, i) => {
    const l = locks[i];
    if (l.kind === "curl" && l.id === 7) {
      const target = hookTarget(front, r.side);
      if (target) hooks.push({ i, target });
      else warnings.push(r.title + "回勾不清晰");
    }
    if (l.kind === "face" && l.id === 6) forks.push(i);
    if (r.arc === "ear" || r.arc === "shoulder") arcs.push(i);
    if (!r.coil || r.coil.R < 12 || abs(r.coil.turns) < 0.35) return;
    const { x } = turn(l, initial[i]);
    const col = round(200 - x / 2.36);
    if (col < 18 || col >= 382) {
      warnings.push(r.title + "超出背图");
      return;
    }
    const samples = back.slice(col - 18, col + 19).filter((y) => y > 455 && y < 533);
    if (samples.length < 20) {
      warnings.push(r.title + "发尾不清晰");
      return;
    }
    // Fix correspondences at the beginning. Do not chase an easier
    // reference column when the candidate changes its azimuth.
    const bottom = quantile(samples, 0.84);
    const relief = bottom - quantile(samples, 0.14);
    coils.push({
      i,
      col,
      bottom,
      rise: min(15, max(5, relief * 0.76)),
      valley: quantile(samples, 0.24),
    });
  });
  // Adjacent locks often occupy the same columns. Give the shorter one
  // the local valley, so both don't chase the lowest pixel of one curl.
  const sorted = coils.slice().sort((a, b) => a.col - b.col);
  for (let j = 1; j < sorted.length; j++) {
    const a = sorted[j - 1],
      b = sorted[j];
    if (b.col - a.col > 24) continue;
    const upper =
      turn(locks[a.i], initial[a.i]).lowest > turn(locks[b.i], initial[b.i]).lowest ? a : b;
    upper.bottom = max(upper.bottom - 16, upper.valley);
    j++;
  }
  // A second check compares the envelope of the assembled mesh rather
  // than independent tips. Take medians to suppress the dark costume.
  const bins = [];
  for (let x = 44; x < 356; x += 4) {
    const samples = back.slice(x - 2, x + 3).filter((y) => y > 455 && y < 533);
    if (samples.length >= 3) bins.push({ x, y: quantile(samples, 0.5) });
  }
  const profiles = new WeakMap();
  function outline(pose) {
    if (bins.length < 40)
      return { outlinePx: null, ripplePx: null, referenceRipple: null, rippleError: null };
    const lines = [];
    pose.forEach((raw, i) => {
      const lock = locks[i];
      if (lock.kind !== "waves") return;
      if (!profiles.has(raw)) {
        const profile = new Float32Array(400);
        const { scale, position } = lock.mesh.parent;
        const p = lock.surface?.trial(raw) ?? raw;
        for (let j = 0; j < p.length; j += 3) {
          const y = 90 + (256 - p[j + 1] * scale.y - position.y) / 2.36;
          if (y < 436) continue;
          const x = round(200 - (p[j] * scale.x) / 2.36);
          if (x >= 0 && x < 400) profile[x] = max(profile[x], y);
        }
        profiles.set(raw, profile);
      }
      lines.push(profiles.get(raw));
    });
    const projected = bins.map(({ x }) => {
      let low = 436;
      for (const line of lines) for (let k = x - 2; k <= x + 2; k++) low = max(low, line[k]);
      return low;
    });
    // Remove the broad slope of the silhouette before measuring the
    // spacing of small curls. Reward the right *locations* and signs,
    // not arbitrary noise or a larger variance across the whole hem.
    const ref = bins.map((v) => v.y);
    const relief = (profile) =>
      profile.flatMap((v, j) => {
        if (bins[j + 3]?.x - bins[j - 3]?.x !== 24) return [];
        return [max(-15, min(15, v - (profile[j - 3] + profile[j + 3]) / 2))];
      });
    const expected = relief(ref),
      actual = relief(projected);
    const distance = (a, b) => mean(a.map((v, j) => abs(v - b[j])));
    return {
      outlinePx: distance(projected, ref),
      ripplePx: actual.length ? mean(actual.map(abs)) : null,
      referenceRipple: expected.length ? mean(expected.map(abs)) : null,
      rippleError: actual.length ? distance(actual, expected) : null,
    };
  }
  function measure(pose) {
    const hookErrors = hooks.map(({ i, target }) => {
      const { end, lowest, tip } = turn(locks[i], pose[i]);
      const y = (v) => 388 - (v + 170) / 1.35;
      return (
        (hypot(abs(end) / 1.35 - target.x, y(tip) - target.y) + abs(y(lowest) - target.bottom)) / 2
      );
    });
    const rear = coils.map(({ i, bottom, rise }) => {
      const { lowest, tip } = turn(locks[i], pose[i]);
      const bias = 90 + (256 - lowest) / 2.36 - bottom;
      const curl = (tip - lowest) / 2.36;
      return { i, bias, curl, error: abs(curl - rise) };
    });
    const avg = (a) => (a.length ? mean(a) : null);
    return {
      ...outline(pose),
      hookPx: avg(hookErrors),
      notchUnits: avg(forks.map((i) => notch(pose[i]))),
      hemPx: avg(rear.map((v) => abs(v.bias))),
      returnPx: avg(rear.map((v) => v.curl)),
      turnError: avg(rear.map((v) => v.error)),
      rear,
    };
  }
  return { measure, hooks, coils, forks, arcs, warnings };
}
