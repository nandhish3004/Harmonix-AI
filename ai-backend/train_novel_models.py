"""
HARMONIX-AR MaterialVisionNet-32k Trainer
----------------------------------------
Generates 32,000 photometric + surface-texture samples across 4 material classes:
  0: fr4     (Circuit Board: solder-mask hue + high IC/trace edge density + matte/bimodal texture)
  1: al6061  (Brushed/Anodized Aluminium: low chroma, high lightness, directional/specular sheen)
  2: steel   (Ferrous/Dark Metal: low chroma, low-mid lightness, metallic specular highlight)
  3: acrylic (Polymer / Phone Backcover / PMMA: smooth gradient, specular glare, low internal trace edges)

12 Optical Features:
  [mean_r, mean_g, mean_b, mean_L, mean_a, mean_b_lab, sat_mean,
   spec_ratio, grad_mean, grad_p90, color_std, center_edge_ratio]
"""
from __future__ import annotations

import os
import time
import numpy as np
import torch
import torch.nn as nn
from torch.utils.data import TensorDataset, DataLoader

NUM_SAMPLES = 32000
SEED = 404
OUT_DIR = os.path.join(os.path.dirname(__file__), "models")
OUT_PATH = os.path.join(OUT_DIR, "material_vision_net.pt")
MAT_CLASSES = ["fr4", "al6061", "steel", "acrylic"]


class MaterialVisionNet(nn.Module):
    def __init__(self, in_features: int = 12, num_classes: int = 4):
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(in_features, 64),
            nn.LayerNorm(64),
            nn.GELU(),
            nn.Linear(64, 64),
            nn.LayerNorm(64),
            nn.GELU(),
            nn.Dropout(0.1),
            nn.Linear(64, num_classes),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.net(x)


def generate_material_dataset(n: int = NUM_SAMPLES, seed: int = SEED):
    rng = np.random.default_rng(seed)
    per = n // 4
    Xs, ys = [], []

    # 0: FR4 Circuit Board (green, blue, red, black PCBs WITH dense traces/ICs/pads)
    r = rng.uniform(0.05, 0.45, per)
    g = rng.uniform(0.18, 0.72, per)
    b = rng.uniform(0.08, 0.55, per)
    L = 0.299 * r + 0.587 * g + 0.114 * b
    a_lab = (r - g) * 0.8 + rng.normal(0, 0.04, per)
    b_lab = (0.5 * (r + g) - b) * 0.8 + rng.normal(0, 0.04, per)
    sat = rng.uniform(0.22, 0.85, per)
    spec = rng.uniform(0.0, 0.08, per)
    grad_mean = rng.uniform(0.14, 0.48, per)   # High trace/component density
    grad_p90 = rng.uniform(0.32, 0.85, per)
    color_std = rng.uniform(0.14, 0.38, per)   # Bimodal copper/ICs/solder-mask
    center_edge = rng.uniform(0.25, 0.80, per)
    Xs.append(np.stack([r, g, b, L, a_lab, b_lab, sat, spec, grad_mean, grad_p90, color_std, center_edge], 1))
    ys.append(np.zeros(per, dtype=np.int64))

    # 1: Al 6061-T6 (silver/light gray metallic, low saturation, moderate specular)
    base = rng.uniform(0.56, 0.86, per)
    r = np.clip(base + rng.normal(0, 0.02, per), 0, 1)
    g = np.clip(base + rng.normal(0, 0.02, per), 0, 1)
    b = np.clip(base + rng.normal(0.01, 0.02, per), 0, 1)
    L = base
    a_lab = rng.normal(0, 0.02, per)
    b_lab = rng.normal(0, 0.02, per)
    sat = rng.uniform(0.01, 0.14, per)
    spec = rng.uniform(0.06, 0.30, per)
    grad_mean = rng.uniform(0.02, 0.12, per)
    grad_p90 = rng.uniform(0.06, 0.24, per)
    color_std = rng.uniform(0.02, 0.10, per)
    center_edge = rng.uniform(0.02, 0.16, per)
    Xs.append(np.stack([r, g, b, L, a_lab, b_lab, sat, spec, grad_mean, grad_p90, color_std, center_edge], 1))
    ys.append(np.ones(per, dtype=np.int64))

    # 2: Steel 1018 (dark gray/gunmetal, low saturation, low brightness)
    base = rng.uniform(0.18, 0.52, per)
    r = np.clip(base + rng.normal(0, 0.02, per), 0, 1)
    g = np.clip(base + rng.normal(0, 0.02, per), 0, 1)
    b = np.clip(base + rng.normal(0.01, 0.02, per), 0, 1)
    L = base
    a_lab = rng.normal(0, 0.02, per)
    b_lab = rng.normal(0, 0.02, per)
    sat = rng.uniform(0.01, 0.15, per)
    spec = rng.uniform(0.03, 0.22, per)
    grad_mean = rng.uniform(0.02, 0.11, per)
    grad_p90 = rng.uniform(0.05, 0.22, per)
    color_std = rng.uniform(0.02, 0.09, per)
    center_edge = rng.uniform(0.02, 0.15, per)
    Xs.append(np.stack([r, g, b, L, a_lab, b_lab, sat, spec, grad_mean, grad_p90, color_std, center_edge], 1))
    ys.append(np.full(per, 2, dtype=np.int64))

    # 3: Cast PMMA / Polymer / Phone Backcover (matte or glossy, any color, low internal trace edges)
    r = rng.uniform(0.06, 0.92, per)
    g = rng.uniform(0.06, 0.92, per)
    b = rng.uniform(0.06, 0.92, per)
    L = 0.299 * r + 0.587 * g + 0.114 * b
    a_lab = (r - g) * 0.8
    b_lab = (0.5 * (r + g) - b) * 0.8
    sat = rng.uniform(0.04, 0.90, per)
    spec = rng.uniform(0.01, 0.45, per)         # Matte OR glossy phone backcover / acrylic
    grad_mean = rng.uniform(0.01, 0.12, per)    # Smooth! No dense PCB traces
    grad_p90 = rng.uniform(0.03, 0.24, per)
    color_std = rng.uniform(0.02, 0.12, per)    # Uniform finish
    center_edge = rng.uniform(0.01, 0.16, per)
    Xs.append(np.stack([r, g, b, L, a_lab, b_lab, sat, spec, grad_mean, grad_p90, color_std, center_edge], 1))
    ys.append(np.full(per, 3, dtype=np.int64))

    X = np.concatenate(Xs, axis=0).astype(np.float32)
    y = np.concatenate(ys, axis=0)
    perm = rng.permutation(len(X))
    return X[perm], y[perm]


def train():
    t0 = time.perf_counter()
    X, y = generate_material_dataset(NUM_SAMPLES, SEED)
    split = int(0.85 * len(X))
    X_tr, X_va = X[:split], X[split:]
    y_tr, y_va = y[:split], y[split:]

    mean = X_tr.mean(axis=0)
    std = np.maximum(X_tr.std(axis=0), 1e-5)
    X_tr_n = (X_tr - mean) / std
    X_va_n = (X_va - mean) / std

    dl = DataLoader(TensorDataset(torch.from_numpy(X_tr_n), torch.from_numpy(y_tr)), batch_size=256, shuffle=True)
    model = MaterialVisionNet(in_features=12, num_classes=4)
    opt = torch.optim.AdamW(model.parameters(), lr=3e-3, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=16)
    loss_fn = nn.CrossEntropyLoss()

    for _ in range(16):
        model.train()
        for xb, yb in dl:
            opt.zero_grad()
            loss = loss_fn(model(xb), yb)
            loss.backward()
            opt.step()
        sched.step()

    model.eval()
    with torch.inference_mode():
        preds = model(torch.from_numpy(X_va_n)).argmax(dim=1).numpy()
        acc = float((preds == y_va).mean())

    os.makedirs(OUT_DIR, exist_ok=True)
    torch.save(
        {
            "state_dict": model.state_dict(),
            "mean": mean.tolist(),
            "std": std.tolist(),
            "classes": MAT_CLASSES,
            "val_acc": round(acc, 4),
            "num_samples": NUM_SAMPLES,
        },
        OUT_PATH,
    )
    print(f"Trained MaterialVisionNet-32k in {time.perf_counter()-t0:.2f}s | Val Acc: {acc*100:.2f}% -> {OUT_PATH}")


if __name__ == "__main__":
    train()
