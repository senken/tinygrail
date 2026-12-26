"""Extract independent RTMW upper-limb observations from a cached dance."""
import argparse
import json
import os
from pathlib import Path
import re

from arm_motion import Motion
import cv2
import numpy as np
import onnxruntime as ort


def estimate(session, frame):
    h, w = frame.shape[:2]
    scale = min(288 / w, 384 / h)
    x, y = (288 - w * scale) / 2, (384 - h * scale) / 2
    image = cv2.warpAffine(frame, np.float32([[scale, 0, x], [0, scale, y]]), (288, 384))
    tensor = (image[:, :, ::-1].astype(np.float32) - np.float32([123.675, 116.28, 103.53])) / np.float32([58.395, 57.12, 57.375])
    sx, sy = session.run(None, {session.get_inputs()[0].name: tensor.transpose(2, 0, 1)[None]})
    return np.stack(((sx[0].argmax(1) / 2 - x) / (w * scale),
                     (sy[0].argmax(1) / 2 - y) / (h * scale),
                     np.minimum(sx[0].max(1), sy[0].max(1))), axis=1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("key")
    parser.add_argument("--cache", type=Path, default=Path("G:/models/tg3d/bili"))
    parser.add_argument("--model", default="G:/models/tg3d/vision/arms/end2end.onnx")
    parser.add_argument("--segment", default="G:/models/tg3d/u2netp.onnx")
    parser.add_argument("--reuse", action="store_true")
    args = parser.parse_args()
    cv2.setNumThreads(3)
    if not re.fullmatch(r"BV[A-Za-z0-9]{10}-\d+(?:-q\d+)?", args.key):
        parser.error("Invalid cache key")
    path = args.cache / args.key
    data = json.loads(path.with_suffix(".capture").read_text(encoding="utf8"))["data"]
    opts = ort.SessionOptions()
    opts.log_severity_level = 3
    opts.enable_mem_pattern = False
    opts.intra_op_num_threads = 4
    order = ["CUDAExecutionProvider", "DmlExecutionProvider", "CPUExecutionProvider"]
    providers = [p for p in order if p in ort.get_available_providers()]
    out = Path(__file__).parent / "gene" / "mocap" / (args.key + ".arms.json")
    record = {k: data[k] for k in ("width", "height", "crop", "fps")}
    cached = None
    lower = []
    if args.reuse and out.exists():
        old = json.loads(out.read_text())
        if all(old.get(k) == v for k, v in record.items()) and len(old["rows"]) == len(data["frames"]):
            if len(old.get("lower", [])) == len(data["frames"]):
                cached = old["rows"]
                lower = old["lower"]
                # Lifted poses depend on these exact two cached COCO tracks.
                if len(old.get("videoPose3D", [])) == len(cached):
                    record["videoPose3D"] = old["videoPose3D"]
            elif len(old.get("motion", [])) == len(data["frames"]):
                record["motion"] = old["motion"]
    if not cached:
        session = ort.InferenceSession(args.model, opts, providers=providers)
    motion = None
    if "motion" not in record and Path(args.segment).exists():
        motion = Motion(ort.InferenceSession(args.segment, opts, providers=providers), data)
    movie = cv2.VideoCapture(str(path.with_suffix(".mp4")))
    w, h = data["width"], data["height"]
    rows = []
    # Single dancer in the selected crop. Decode in timestamp order.
    fps = movie.get(cv2.CAP_PROP_FPS)
    if not movie.isOpened() or not fps > 0:
        raise RuntimeError("Cannot decode input video")
    stamp = -1
    for i in range(len(data["frames"])):
        target = i / data["fps"]
        while i == 0 or stamp + 1 / fps <= target + .001:
            ok, decoded = movie.read()
            if not ok:
                if i == 0 or target - stamp > .1:
                    raise RuntimeError("Incomplete video")
                break
            frame = decoded
            stamp = movie.get(cv2.CAP_PROP_POS_MSEC) / 1000
            if frame.shape[0] != h or frame.shape[1] < w:
                raise ValueError("Capture dimensions do not match video")
            if i == 0:
                break
        crop = frame[:, -w:]
        if cached:
            rows.append(cached[i])
        else:
            pose = estimate(session, crop)
            rows.append(pose[np.r_[5:13, 91:133]].round(4).tolist())
            # COCO WholeBody nose, eyes, ears, knees, ankles and both shoe triplets.
            lower.append(pose[np.r_[0:5, 13:23]].round(4).tolist())
        if motion:
            motion.add(crop, rows[-1])
        if i % 50 == 0:
            print(i, len(data["frames"]), flush=True)
    movie.release()
    if motion:
        record["motion"] = motion.finish(rows)
    record["rows"] = rows
    record["lower"] = lower
    tmp = out.with_suffix(".tmp")
    tmp.write_text(json.dumps(record, separators=(",", ":"), allow_nan=False), encoding="utf8")
    os.replace(tmp, out)


if __name__ == "__main__":
    main()
