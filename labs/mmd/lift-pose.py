"""Offline temporal prior for a lab RTMW review. VideoPose3D (Pavllo et al.)
https://github.com/facebookresearch/VideoPose3D — external CC BY-NC 4.0 weights.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile

import numpy as np
import torch
from torch.nn import functional as F


def infer(x, state):
    """Evaluate the five dilated temporal blocks with frozen normalization."""
    def layer(v, conv, bn, dilation=1):
        v = F.conv1d(v, state[conv + ".weight"], dilation=dilation)
        stats = [state[bn + "." + k] for k in ("running_mean", "running_var", "weight", "bias")]
        return F.batch_norm(v, *stats).relu_()

    v = layer(x, "expand_conv", "expand_bn")
    for i, gap in enumerate((3, 9, 27, 81)):
        residual = v[:, :, gap:-gap]
        for j, step in enumerate((gap, 1)):
            k = str(2*i+j)
            v = layer(v, "layers_conv." + k, "layers_bn." + k, step)
        v += residual
    return F.conv1d(v, state["shrink.weight"], state["shrink.bias"])


def resample(x, source, dest):
    flat = x.reshape(len(x), -1)
    return np.stack([np.interp(dest, source, col) for col in flat.T], 1).reshape(len(dest), *x.shape[1:])


@torch.inference_mode()
def lift(record, model):
    # COCO 17, anatomical left first. Preserve aspect and use one virtual
    # camera for the clip so a bent knee cannot cause a zoom.
    lo = np.asarray(record["lower"])
    pts = np.concatenate((lo[:, :5], np.asarray(record["rows"])[:, :8], lo[:, 5:9]), 1)
    n = len(pts)
    ticks = np.arange(n)
    for joint in pts.transpose(1, 0, 2):
        valid = (joint[:, 2] > 1.4) & np.isfinite(joint).all(1)
        if valid.any():
            for coord in joint[:, :2].T:
                coord[:] = np.interp(ticks, ticks[valid], coord[valid])
    xy = pts[:, :, :2] - 0.5
    xy[:, :, 0] *= record["width"] / record["height"]
    span = np.median(xy[:, 15:17, 1].max(1) - xy[:, 5:7, 1].mean(1))
    xy *= np.clip(0.64 / max(span, 0.1), 0.75, 2.0)
    # The checkpoint was trained at 50 Hz. Do not round the source fps.
    time = ticks / record["fps"]
    clock = np.arange(int(np.ceil(time[-1]*50))+1) / 50
    raw = resample(xy, time, clock)
    flip = raw[:, [0, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15]] * [-1, 1]
    x = torch.tensor(np.stack([raw, flip]), dtype=torch.float32).flatten(2).transpose(1, 2)
    x = F.pad(x, (121, 121), mode="replicate")
    digest = hashlib.sha256(model.read_bytes()).hexdigest()
    if digest != "d3219e005b50591f694da5cbaf6849f060d6b2cf895864a779f8a992ac63a232":
        raise ValueError("Expected official pretrained_h36m_detectron_coco.bin")
    state = torch.load(model, weights_only=True, map_location="cpu")["model_pos"]
    blocks = [infer(x[:, :, i:i+1024+242], state) for i in range(0, len(raw), 1024)]
    output = torch.cat(blocks, 2).transpose(1, 2).reshape(2, len(raw), 17, 3).numpy()
    # H36M output. Unmirror the second prediction, convert to Y-up, Z towards camera.
    a = output[0]
    b = output[1, :, :, :][:, [0, 4, 5, 6, 1, 2, 3, 7, 8, 9, 10, 14, 15, 16, 11, 12, 13]] * [-1, 1, 1]
    xyz = (a+b)*[0.5, -0.5, -0.5]
    uncertainty = np.linalg.norm(a-b, axis=2, keepdims=True)
    return resample(np.concatenate((xyz, uncertainty), 2), clock, time).round(5).tolist()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("key")
    parser.add_argument("--model", type=Path, default=Path(os.getenv("TG3D_ROOT", "G:/models/tg3d")) /
                        "vision/temporal/pretrained_h36m_detectron_coco.bin")
    args = parser.parse_args()
    if not re.fullmatch(r"BV[A-Za-z0-9]{10}-\d+(?:-q\d+)?", args.key):
        parser.error("Invalid cache key")
    path = Path(__file__).parent / "gene" / "mocap" / (args.key + ".arms.json")
    source = path.read_bytes()
    record = json.loads(source)
    torch.set_num_threads(6)
    record["videoPose3D"] = lift(record, args.model)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, suffix=".tmp") as tmp:
        dest = Path(tmp.name)
    try:
        dest.write_text(json.dumps(record, allow_nan=False, separators=(",", ":")), encoding="utf8")
        if source != path.read_bytes():
            raise RuntimeError("Review changed while lifting")
        os.replace(dest, path)
    finally:
        dest.unlink(missing_ok=True)
    print("VideoPose3D", len(record["videoPose3D"]), "frames")


if __name__ == "__main__":
    main()
