"""Geometry-only adapter for the installed ComfyUI-3D-Pack StableFast3D."""
from unittest.mock import patch

import numpy as np
import torch
import trimesh
from omegaconf import OmegaConf
from safetensors.torch import load_model
from StableFast3D.sf3d import system
from StableFast3D.sf3d.models.tokenizers.dinov2 import Dinov2Config, Dinov2Model


class Geometry(system.SF3D):
    def generate_mesh(self, batch, *args):
        for name in ("rgb_cond", "mask_cond"):
            batch[name] = self.image_processor(batch[name], self.cfg.cond_image_size)
        codes, _ = self.get_scene_codes(batch)
        shape = self.triplane_to_meshes(codes)[0]
        mesh = trimesh.Trimesh(shape.v_pos.cpu().numpy(), shape.t_pos_idx.cpu().numpy())
        mesh.apply_transform(trimesh.transformations.rotation_matrix(-np.pi / 2, [1, 0, 0]))
        mesh.apply_transform(trimesh.transformations.rotation_matrix(np.pi / 2, [0, 1, 0]))
        mesh.invert()
        return [mesh], {}


def build(pack):
    # Geometry only: no UV baking or local CUDA compiler needed. The strict
    # checkpoint load below must populate the backbone before any inference.
    cfg = OmegaConf.load(pack / "Configs/StableFast3D_config.yaml")
    cfg.image_estimator.pretrain = ""
    dino = Dinov2Config(hidden_size=1024, num_hidden_layers=24,
                        num_attention_heads=16, image_size=518, patch_size=14)
    with patch.object(system, "TextureBaker", return_value=None), patch.object(
        Dinov2Model, "from_pretrained", side_effect=lambda *_: Dinov2Model(dino)
    ):
        return Geometry(cfg)


def generate(pack, weights, image):
    net = build(pack)
    load_model(net, str(weights), strict=True)
    net.eval().cuda()
    mesh, _ = net.run_image(image, bake_resolution=0)
    return mesh
