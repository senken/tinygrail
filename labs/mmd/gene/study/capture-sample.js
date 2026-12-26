import { validate } from "./capture-format.mjs";
export async function readSample(filename) {
  const [a, b, faces] = await Promise.all([
    fetch("gene/mocap/" + filename + ".mp4"),
    fetch("gene/mocap/" + filename + "-detail.json").then((r) =>
      r.ok ? r : fetch("gene/mocap/" + filename + ".json")
    ),
    filename.startsWith("kz-full")
      ? null
      : fetch("gene/mocap/" + filename + "-face.json")
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
  ]);
  if (!a.ok || !b.ok) throw Error("本机没有预置样片，请导入视频或动作 JSON");
  const raw = await b.json();
  if (
    faces &&
    faces.width === raw.width &&
    faces.height === raw.height &&
    faces.fps === raw.fps &&
    faces.faces?.length === raw.frames.length
  )
    raw.frames.forEach((f, i) => {
      f.face = faces.faces[i];
      if (f.face && faces.eyes?.length === raw.frames.length) f.eyes = faces.eyes[i];
    });
  validate(raw);
  return { raw, blob: await a.blob() };
}
