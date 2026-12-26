// Shared by the downloader (file-backed Blob) and browser imports. Never read mdat.
export function rate(value) {
  const [n, d = 1] = String(value).split("/");
  const f = Number(n) / Number(d);
  return Number.isFinite(f) && f >= 1 && f <= 1000 ? f : 0;
}
export function samplingRate(source, manual = 0) {
  return Math.min(60, rate(manual) || rate(source) || 30);
}
export const displayRate = (f) => String(+f.toFixed(3));

function type(v, i) {
  return String.fromCharCode(
    v.getUint8(i),
    v.getUint8(i + 1),
    v.getUint8(i + 2),
    v.getUint8(i + 3)
  );
}
function box(v, i, end) {
  const tag = type(v, i + 4);
  let size = v.getUint32(i) || end - i,
    header = 8;
  if (size === 1) {
    size = Number(v.getBigUint64(i + 8));
    header = 16;
  }
  if (size < header || size > end - i) throw Error("invalid box");
  return { tag, size, header };
}
function* children(v, name) {
  for (let i = 0; i + 8 <= v.byteLength; ) {
    const { tag, size, header } = box(v, i, v.byteLength);
    if (tag === name) yield new DataView(v.buffer, v.byteOffset + i + header, size - header);
    i += size;
  }
}
const child = (v, name) => children(v, name).next().value;
function videoTiming(moov) {
  for (const trak of children(moov, "trak")) {
    const media = child(trak, "mdia");
    if (!media || type(child(media, "hdlr"), 8) !== "vide") continue;
    const header = child(media, "mdhd");
    const scale = header.getUint32(header.getUint8(0) === 1 ? 20 : 12);
    const stts = child(child(child(media, "minf"), "stbl"), "stts");
    // Count video samples only. Variable-rate tracks use the time-weighted average.
    let frames = 0,
      ticks = 0;
    for (let i = 0; i < stts.getUint32(4); i++) {
      const n = stts.getUint32(8 + 8 * i);
      frames += n;
      ticks += n * stts.getUint32(12 + 8 * i);
    }
    const fps = rate((frames * scale) / ticks);
    if (fps && frames > 1) return { fps, duration: ticks / scale };
  }
}
export async function readTiming(blob) {
  try {
    for (let i = 0, count = 0; i + 8 <= blob.size && count++ < 1024; ) {
      const v = new DataView(await blob.slice(i, i + 16).arrayBuffer());
      const { tag, size, header } = box(v, 0, blob.size - i);
      if (tag === "moov") {
        if (size > 32 * 1024 * 1024) break;
        return videoTiming(new DataView(await blob.slice(i + header, i + size).arrayBuffer()));
      }
      if (i === 0 && !["ftyp", "free", "moov", "wide", "mdat"].includes(tag)) break;
      i += size;
    }
  } catch {
    /* Other containers and incomplete metadata use presentation timestamps. */
  }
}
