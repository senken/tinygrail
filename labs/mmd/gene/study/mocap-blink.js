// All channels use anatomical left, right order. Do not animate the lids
// from estimated head rotations or inferred face landmarks during a spin.
const unit = (v) => Math.max(0, Math.min(1, v));
const open = [0, 0];
export function fitBlinks({ frames, fps }) {
  const samples = frames.map(({ face, eyes }) => {
    if (!eyes || !face) return null;
    const [x, y] = face;
    const front = 1 - 2 * (x * x + y * y);
    return front > 0.72 ? { eyes, front } : null;
  });
  // A softly lit, downsampled face can have a higher resting blink
  // score than the same face at high resolution. Calibrate per eye.
  const visible = samples.filter(Boolean);
  const percentile = (k, p, fallback) => {
    if (visible.length < fps) return fallback;
    const values = visible.map(({ eyes }) => eyes[k]).sort((a, b) => a - b);
    return values[Math.floor(p * (values.length - 1))];
  };
  const rest = [0, 1].map((j) => Math.min(0.18, percentile(j, 0.35, 0.08)));
  const aperture = [0, 1].map((j) => Math.min(0.48, Math.max(0.28, percentile(j + 2, 0.75, 0.38))));
  const raw = samples.map((s) => {
    if (!s) return null;
    const { eyes, front } = s;
    const pair = [0, 1].map((j) => {
      const score = unit((eyes[j] - rest[j] - 0.06) / 0.4);
      const narrow = unit((0.82 - eyes[j + 2] / aperture[j]) / 0.55);
      // A smile or downward glance narrows the eyes too. On weak
      // detections require the lids to actually approach one another.
      const evidence = Math.max(unit((eyes[j] - 0.37) / 0.19), unit((0.2 - eyes[j + 2]) / 0.09));
      return Math.sqrt(score * narrow) * (0.68 + 0.32 * evidence);
    });
    const shared = Math.min(...pair);
    // Require evidence from both eyes near profile, where the far eye
    // may simply disappear. Keep large frontal winks independent.
    return pair.map((v) => shared + (v - shared) * unit((front - 0.78) / 0.17));
  });
  // Detailed lashes can keep the estimated lid aperture above zero. Accept
  // a sustained frontal difference only when both measurements agree.
  for (const j of [0, 1]) {
    const uneven = samples.map((s) => {
      if (!s || s.front < 0.975) return false;
      const e = s.eyes;
      return e[j] > 0.18 && e[j] - e[1 - j] > 0.14 && e[3 - j] > 0.28 && e[2 + j] < 0.65 * e[3 - j];
    });
    for (let i = 0; i < uneven.length; ) {
      if (!uneven[i]) {
        i++;
        continue;
      }
      const start = i;
      while (uneven[i]) i++;
      if (i - start >= Math.max(3, Math.round(0.16 * fps)))
        for (let k = start; k < i; k++) raw[k][j] = 1;
    }
  }
  // Independent winks need a visibly open opposite eye for more than an
  // isolated frame. Use a lower threshold between two strong observations.
  const asymmetric = (i, j) =>
    raw[i] &&
    samples[i].front > 0.94 &&
    raw[i][j] > 0.62 &&
    raw[i][1 - j] < 0.32 &&
    samples[i].eyes[3 - j] > 0.24;
  const track = raw.map((pair, i) => {
    if (!pair) return open;
    const low = Math.min(...pair),
      high = Math.max(...pair);
    return pair.map((v, j) => {
      const prev = raw[i - 1]?.[j] ?? 0,
        next = raw[i + 1]?.[j] ?? 0;
      const wink = asymmetric(i, j) && (asymmetric(i - 1, j) || asymmetric(i + 1, j));
      if (!wink && low < 0.2) return 0;
      // Keep even a single strong bilateral peak at low frame rates.
      // Dampen the shoulders of the motion without averaging away closure.
      const value = wink
        ? Math.max(v, (prev + next) * 0.5)
        : v + (low > 0.35 ? (high - v) * 0.48 : (low - v) * 0.32);
      const smooth = value + (0.5 * (prev + next) - v) * (value > 0.75 ? 0.035 : 0.17);
      return unit((smooth - 0.13) / 0.74);
    });
  });
  const peaks = [];
  for (let i = 0; i < track.length; ) {
    if (raw[i]) {
      i++;
      continue;
    }
    const start = i;
    while (i < track.length && !raw[i]) i++;
    if (start === 0 || i === track.length || i - start > Math.round(0.12 * fps)) continue;
    const a = track[start - 1],
      b = track[i];
    // Do not bridge an actual turn through profile.
    const dot = frames[start - 1].face.reduce((sum, v, j) => sum + v * frames[i].face[j], 0);
    if (Math.abs(dot) < 0.97 || frames.slice(start, i).some((f) => f.eyes)) continue;
    for (let k = start; k < i; k++) {
      track[k] = a.map((v, j) =>
        Math.min(v, b[j]) > 0.2 ? v + ((b[j] - v) * (k - start + 1)) / (i - start + 1) : 0
      );
    }
  }
  // One stop per closure, including a sustained eyes-shut pose.
  const strength = track.map((p) => Math.max(...p));
  const rank = track.map((p) => Math.max(...p) + Math.min(...p) * 0.35);
  for (let i = 0; i < track.length; ) {
    if (strength[i] < 0.12) {
      i++;
      continue;
    }
    const start = i;
    let peak = i;
    while (i < track.length && strength[i] >= 0.12) {
      if (rank[i] > rank[peak]) peak = i;
      i++;
    }
    if (strength[peak] >= 0.8) peaks.push(peak);
    else track.fill(open, start, i);
  }
  // A one-frame blink would otherwise pop directly from open to shut.
  // Add a short closing and opening ramp only on measured neighbours.
  if (fps >= 20)
    for (let i = 0; i < track.length; i++) {
      if (!raw[i] || Math.max(...track[i]) > 0.4) continue;
      const before = track[i - 1] ?? open,
        after = track[i + 1] ?? open;
      track[i] = track[i].map((v, j) =>
        Math.max(v, before[j] > 0.75 ? before[j] * 0.37 : 0, after[j] > 0.75 ? after[j] * 0.29 : 0)
      );
    }
  return { track, peaks, available: visible.length > 0 };
}
