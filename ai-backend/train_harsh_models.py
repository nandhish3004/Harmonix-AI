"""
HARMONIX-AR Harsh-Condition Multimodal NDT Dataset Generator & Trainer
--------------------------------------------------------------------
Generates 32,000 synthetic multimodal inspection samples spanning harsh
industrial environments:
  - Acoustic SNR from -3 dB (heavy factory machinery) to +35 dB
  - Thermal drift (-20 C to +85 C)
  - Optical surface / edge asymmetry & mass loading (0% to 80%)
  - 4 structural health classes:
      0: NOMINAL (Healthy)
      1: MICRO_CRACK (Localized stiffness drop + mild Q drop)
      2: DELAMINATION (Broad frequency drop + heavy damping/Q collapse)
      3: SOLDER_FATIGUE (Modal coupling shift + high variance + edge asymmetry)

Trains a compact PyTorch Residual MLP (`HarshNDTFusionNet`) and exports
weights + normalization stats to `ai-backend/models/harsh_ndt_net.pt`.
"""
from __future__ import annotations

import os
import time
import numpy as np
import torch
import torch.nn as nn
from torch.utils.data import TensorDataset, DataLoader

NUM_SAMPLES = 32000
SEED = 2026
OUT_DIR = os.path.join(os.path.dirname(__file__), "models")
OUT_PATH = os.path.join(OUT_DIR, "harsh_ndt_net.pt")

CLASSES = ["NOMINAL", "MICRO_CRACK", "DELAMINATION", "SOLDER_FATIGUE"]


class HarshNDTFusionNet(nn.Module):
    def __init__(self, in_features: int = 10, num_classes: int = 4):
        super().__init__()
        self.input_proj = nn.Sequential(
            nn.Linear(in_features, 64),
            nn.LayerNorm(64),
            nn.GELU(),
        )
        self.block1 = nn.Sequential(
            nn.Linear(64, 64),
            nn.LayerNorm(64),
            nn.GELU(),
            nn.Dropout(0.1),
            nn.Linear(64, 64),
            nn.LayerNorm(64),
        )
        self.head_cls = nn.Linear(64, num_classes)
        self.head_sev = nn.Sequential(nn.Linear(64, 1), nn.Sigmoid())

    def forward(self, x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        h = self.input_proj(x)
        h = torch.relu(h + self.block1(h))
        return self.head_cls(h), self.head_sev(h).squeeze(-1)


def generate_harsh_dataset(n: int = NUM_SAMPLES, seed: int = SEED):
    rng = np.random.default_rng(seed)
    per_class = n // 4

    X_list = []
    y_cls_list = []
    y_sev_list = []

    for cls_idx in range(4):
        # Harsh environmental confounders present in ALL classes
        snr_db = rng.uniform(-3.0, 35.0, size=per_class)
        ambient_db = rng.uniform(-75.0, -25.0, size=per_class)
        temp_c = rng.uniform(-20.0, 85.0, size=per_class)
        mass_ratio = rng.uniform(0.0, 0.75, size=per_class)
        thickness_mm = rng.uniform(0.6, 5.0, size=per_class)

        # Thermal modulus drift (~ -0.08% / C from 25 C)
        thermal_freq_shift = -0.0008 * (temp_c - 25.0)
        # Noise-induced measurement jitter increases at low SNR
        noise_sigma = np.where(snr_db < 5.0, 0.018, np.where(snr_db < 15.0, 0.008, 0.003))

        if cls_idx == 0:  # NOMINAL
            true_df = rng.normal(0.0, 0.006, size=per_class)
            q_ratio = rng.normal(1.0, 0.06, size=per_class)
            edge_asym = rng.uniform(0.0, 0.08, size=per_class)
            damping_shift = rng.normal(0.0, 0.05, size=per_class)
            severity = rng.uniform(0.0, 0.12, size=per_class)
        elif cls_idx == 1:  # MICRO_CRACK
            true_df = rng.uniform(-0.085, -0.022, size=per_class)
            q_ratio = rng.uniform(0.68, 0.90, size=per_class)
            edge_asym = rng.uniform(0.10, 0.35, size=per_class)
            damping_shift = rng.uniform(0.08, 0.28, size=per_class)
            severity = np.clip(-true_df * 6.0 + edge_asym * 0.4, 0.25, 0.78)
        elif cls_idx == 2:  # DELAMINATION
            true_df = rng.uniform(-0.24, -0.075, size=per_class)
            q_ratio = rng.uniform(0.28, 0.62, size=per_class)
            edge_asym = rng.uniform(0.22, 0.65, size=per_class)
            damping_shift = rng.uniform(0.32, 0.85, size=per_class)
            severity = np.clip(-true_df * 3.5 + (1.0 - q_ratio) * 0.4, 0.55, 1.0)
        else:  # SOLDER_FATIGUE
            true_df = rng.uniform(-0.06, 0.055, size=per_class)
            # Ensure solder fatigue has noticeable shift or asymmetry
            true_df = np.where(np.abs(true_df) < 0.018, np.sign(true_df + 1e-4) * 0.025, true_df)
            q_ratio = rng.uniform(0.55, 0.82, size=per_class)
            edge_asym = rng.uniform(0.35, 0.85, size=per_class)
            damping_shift = rng.uniform(0.18, 0.50, size=per_class)
            severity = np.clip(edge_asym * 0.7 + np.abs(true_df) * 3.0, 0.35, 0.92)

        freq_ratio = np.clip(1.0 + true_df + thermal_freq_shift + rng.normal(0.0, noise_sigma), 0.55, 1.35)
        stiffness_delta = (freq_ratio ** 2) - 1.0
        q_ratio = np.clip(q_ratio + rng.normal(0.0, 0.03, size=per_class), 0.15, 1.35)
        edge_asym = np.clip(edge_asym + rng.normal(0.0, 0.02, size=per_class), 0.0, 1.0)
        damping_shift = np.clip(damping_shift + rng.normal(0.0, 0.03, size=per_class), -0.2, 1.2)

        feats = np.stack(
            [
                freq_ratio,
                q_ratio,
                snr_db / 35.0,
                (ambient_db + 80.0) / 60.0,
                edge_asym,
                (temp_c - 25.0) / 60.0,
                mass_ratio,
                thickness_mm / 5.0,
                stiffness_delta,
                damping_shift,
            ],
            axis=1,
        ).astype(np.float32)

        X_list.append(feats)
        y_cls_list.append(np.full(per_class, cls_idx, dtype=np.int64))
        y_sev_list.append(severity.astype(np.float32))

    X = np.concatenate(X_list, axis=0)
    y_cls = np.concatenate(y_cls_list, axis=0)
    y_sev = np.concatenate(y_sev_list, axis=0)

    perm = rng.permutation(len(X))
    return X[perm], y_cls[perm], y_sev[perm]


def train():
    t0 = time.perf_counter()
    X, y_cls, y_sev = generate_harsh_dataset(NUM_SAMPLES, SEED)
    split = int(0.85 * len(X))
    X_tr, X_va = X[:split], X[split:]
    yc_tr, yc_va = y_cls[:split], y_cls[split:]
    ys_tr, ys_va = y_sev[:split], y_sev[split:]

    mean = X_tr.mean(axis=0)
    std = np.maximum(X_tr.std(axis=0), 1e-5)
    X_tr_n = (X_tr - mean) / std
    X_va_n = (X_va - mean) / std

    ds_tr = TensorDataset(torch.from_numpy(X_tr_n), torch.from_numpy(yc_tr), torch.from_numpy(ys_tr))
    dl_tr = DataLoader(ds_tr, batch_size=256, shuffle=True)

    model = HarshNDTFusionNet(in_features=10, num_classes=4)
    opt = torch.optim.AdamW(model.parameters(), lr=2.5e-3, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=18)
    ce_loss = nn.CrossEntropyLoss()
    mse_loss = nn.MSELoss()

    for epoch in range(18):
        model.train()
        for xb, ycb, ysb in dl_tr:
            opt.zero_grad()
            logits, sev = model(xb)
            loss = ce_loss(logits, ycb) + 0.5 * mse_loss(sev, ysb)
            loss.backward()
            opt.step()
        sched.step()

    model.eval()
    with torch.inference_mode():
        logits_va, sev_va = model(torch.from_numpy(X_va_n))
        preds = logits_va.argmax(dim=1).numpy()
        acc = float((preds == yc_va).mean())
        sev_mae = float(np.abs(sev_va.numpy() - ys_va).mean())
        # Harsh subset (SNR < 5 dB)
        harsh_mask = (X_va[:, 2] * 35.0) < 5.0
        harsh_acc = float((preds[harsh_mask] == yc_va[harsh_mask]).mean()) if harsh_mask.any() else acc

    os.makedirs(OUT_DIR, exist_ok=True)
    torch.save(
        {
            "state_dict": model.state_dict(),
            "mean": mean.tolist(),
            "std": std.tolist(),
            "classes": CLASSES,
            "val_acc": round(acc, 4),
            "harsh_snr_acc": round(harsh_acc, 4),
            "sev_mae": round(sev_mae, 4),
            "num_samples": NUM_SAMPLES,
        },
        OUT_PATH,
    )
    dt = time.perf_counter() - t0
    print(
        f"Trained HarshNDTFusionNet on {NUM_SAMPLES} samples in {dt:.2f}s | "
        f"Val Acc: {acc*100:.2f}% | Harsh (<5dB SNR) Acc: {harsh_acc*100:.2f}% | "
        f"Severity MAE: {sev_mae:.4f} -> saved to {OUT_PATH}"
    )


if __name__ == "__main__":
    train()
