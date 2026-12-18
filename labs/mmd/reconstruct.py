"""One local GPU task. Inputs and outputs live outside both Git checkouts."""
import json
import os
import sys
import time
from pathlib import Path

started = time.monotonic()
root = Path(os.environ.get("TG3D_ROOT", "G:/models/tg3d"))
pack = Path(os.environ.get("TG3D_PACK", "C:/git/ComfyUI_windows_portable/ComfyUI/custom_nodes/ComfyUI-3D-Pack"))
modules = pack / "Gen_3D_Modules"
sys.path[:0] = [str(modules), str(modules / "Hunyuan3D_V2")]
engine, folder, target = sys.argv[1:]
if engine == "sf":
    sys.path[:0] = [str(root / "sflib"), str(Path(__file__).parent)]
job = Path(folder)
os.environ["HF_HUB_OFFLINE"] = "1"
from PIL import Image, ImageOps
import numpy as np


def status(stage):
    print("STAGE " + stage, flush=True)


def foreground():
    source = ImageOps.exif_transpose(Image.open(job / "input.png")).convert("RGBA")
    source.thumbnail((1536, 1536))
    if source.getchannel("A").getextrema()[0] > 200:
        status("分离人物与背景")
        import onnxruntime as ort
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 4
        session = ort.InferenceSession(str(root / "isnet-anime.onnx"), opts, providers=["CPUExecutionProvider"])
        rgb = np.array(source.convert("RGB").resize((1024, 1024), Image.Resampling.LANCZOS), dtype=np.float32)
        rgb /= max(1, rgb.max())
        rgb -= np.array([0.485, 0.456, 0.406], dtype=np.float32)
        mask = session.run(None, {session.get_inputs()[0].name: rgb.transpose(2, 0, 1)[None]})[0][0, 0]
        mask = (mask - mask.min()) / max(float(np.ptp(mask)), 1e-6)
        if mask.max() < .4 or (mask > .4).mean() < .005:
            status("切换通用前景分割")
            session = ort.InferenceSession(str(root / "u2netp.onnx"), opts, providers=["CPUExecutionProvider"])
            rgb = np.array(source.convert("RGB").resize((320, 320)), dtype=np.float32)
            rgb /= max(1, rgb.max())
            rgb -= np.array([.485, .456, .406], dtype=np.float32)
            rgb /= np.array([.229, .224, .225], dtype=np.float32)
            mask = session.run(None, {session.get_inputs()[0].name: rgb.transpose(2, 0, 1)[None]})[0][0, 0]
            mask = (mask - mask.min()) / max(float(np.ptp(mask)), 1e-6)
        source.putalpha(Image.fromarray((mask * 255).astype(np.uint8)).resize(source.size, Image.Resampling.LANCZOS))
    box = source.getchannel("A").point(lambda a: 255 if a > 90 else 0).getbbox()
    if not box:
        raise ValueError("No foreground")
    cut = source.crop(box)
    size = int(max(cut.size) / 0.85)
    padded = Image.new("RGBA", (size, size))
    padded.paste(cut, ((size-cut.width)//2, (size-cut.height)//2))
    padded.save(job / "cut.png")
    return padded


def reconstruct(image):
    status("加载推理组件")
    import torch
    torch.set_num_threads(4)
    with torch.inference_mode():
        if engine == "hy":
            from hy3dgen.shapegen import Hunyuan3DDiTFlowMatchingPipeline

            status("加载混元 Mini Turbo")
            pipe = Hunyuan3DDiTFlowMatchingPipeline.from_single_file(
                str(root / "model.fp16.safetensors"), str(root / "config.yaml"),
                use_safetensors=True, device="cuda", dtype=torch.bfloat16)
            pipe.model.eval(); pipe.vae.eval(); pipe.conditioner.eval()
            status("推理三维形状")
            mesh = pipe(image=image, num_inference_steps=5, guidance_scale=5.0,
                        octree_resolution=192, num_chunks=6400, enable_pbar=False,
                        generator=torch.Generator("cuda").manual_seed(42))[0]
        else:
            from sf_geometry import generate
            status("Stable Fast 3D 几何推理")
            mesh = generate(pack, root / "sf3d/model.safetensors", image)
    if mesh is None or not len(mesh.faces):
        raise ValueError("No mesh")
    return mesh, round(torch.cuda.max_memory_allocated()/1048576)


def export(mesh, peak):
    import trimesh
    import fast_simplification
    status("导出原始模型并减面")
    mesh.export(job / "original.glb")
    if len(mesh.faces) > int(target):
        v, f = fast_simplification.simplify(np.array(mesh.vertices), np.array(mesh.faces, dtype=np.int32), target_count=int(target))
        low = trimesh.Trimesh(v, f, process=False)
    else:
        low = mesh.copy()
    low.export(job / "reduced.glb")
    stats = dict(engine=engine, original=len(mesh.faces), reduced=len(low.faces),
                 target=int(target), peak=peak, seconds=round(time.monotonic()-started, 1))
    (job / "stats.json").write_text(json.dumps(stats), encoding="utf8")
    print(stats, flush=True)


export(*reconstruct(foreground()))
