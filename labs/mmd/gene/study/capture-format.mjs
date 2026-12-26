export function validate(data) {
  const valid = (list, n) =>
    Array.isArray(list) &&
    list.length === n &&
    list.every(
      (p) =>
        Array.isArray(p) &&
        p.length === 7 &&
        p.every((v) => Number.isFinite(v) && Math.abs(v) < 100)
    );
  if (
    data?.version !== 1 ||
    !(Number.isFinite(data.fps) && data.fps >= 1 && data.fps <= 60) ||
    !(data.duration > 0 && data.duration <= 900) ||
    ![data.width, data.height].every((x) => Number.isInteger(x) && x > 0 && x <= 16384) ||
    !Array.isArray(data.frames) ||
    data.frames.length !== Math.ceil(data.duration * data.fps - 1e-6) ||
    !data.frames.some((f) => f.body) ||
    !data.frames.every(
      (f) =>
        (!f.body || valid(f.body, 33)) &&
        (f.face == null ||
          (Array.isArray(f.face) &&
            f.face.length === 4 &&
            f.face.every(Number.isFinite) &&
            Math.abs(1 - Math.hypot(...f.face)) < 0.01)) &&
        (f.eyes == null ||
          (f.face &&
            Array.isArray(f.eyes) &&
            f.eyes.length === 4 &&
            f.eyes.every((v) => Number.isFinite(v) && v >= 0 && v <= 1))) &&
        Array.isArray(f.palms) &&
        f.palms.length <= 2 &&
        f.palms.every((p) => valid(p, 21))
    )
  )
    throw Error("动作文件格式无效");
}
