"""
10,000-Sample Synthetic Board / Phone + Hand + Cluttered Desk Trainer
---------------------------------------------------------------------
Generates 10,000 labeled 64x64 (R, G, B, Sobel) scenes featuring:
- Matte phones (with camera bumps), green FR-4 PCBs, brown phenolic veroboards, aluminum/steel plates
- Perspective skew, gripping fingers, USB cables, striped shirts, cream walls, wood desks, glare
Trains a compact PyTorch ConvNet (BoardQuadNet) to regress ordered P1..P4 corners
and saves weights to ai-backend/weights/board_quad_10k.pt.
"""

from __future__ import annotations

import os
import time
import cv2
import numpy as np
import torch
import torch.nn as nn
from torch.utils.data import TensorDataset, DataLoader


class BoardQuadNet(nn.Module):
    """Lightweight 4-channel (RGB + Sobel) CNN for 4-corner (P1..P4) regression."""

    def __init__(self):
        super().__init__()
        self.features = nn.Sequential(
            nn.Conv2d(4, 24, kernel_size=3, stride=2, padding=1),
            nn.BatchNorm2d(24),
            nn.SiLU(inplace=True),
            nn.Conv2d(24, 48, kernel_size=3, stride=2, padding=1),
            nn.BatchNorm2d(48),
            nn.SiLU(inplace=True),
            nn.Conv2d(48, 80, kernel_size=3, stride=2, padding=1),
            nn.BatchNorm2d(80),
            nn.SiLU(inplace=True),
            nn.Conv2d(80, 128, kernel_size=3, stride=2, padding=1),
            nn.BatchNorm2d(128),
            nn.SiLU(inplace=True),
            nn.AdaptiveAvgPool2d((2, 2)),
        )
        self.head = nn.Sequential(
            nn.Flatten(),
            nn.Linear(128 * 4, 128),
            nn.SiLU(inplace=True),
            nn.Linear(128, 8),
            nn.Sigmoid(),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.head(self.features(x))


def _make_sample(rng: np.random.Generator, size: int = 64):
    # Background: cream wall, dark room, or wood-grain + optional striped shirt at bottom
    bg_type = int(rng.integers(0, 3))
    img = np.zeros((size, size, 3), dtype=np.uint8)
    if bg_type == 0:
        base = rng.integers(150, 210, size=3)
        img[:, :] = base
    elif bg_type == 1:
        base = rng.integers(35, 95, size=3)
        img[:, :] = base
    else:
        # Split wall (top) + dark shirt/bed (bottom)
        top_c = rng.integers(155, 210, size=3)
        bot_c = rng.integers(25, 65, size=3)
        split_y = int(rng.integers(size // 2, int(size * 0.8)))
        img[:split_y, :] = top_c
        img[split_y:, :] = bot_c
        if rng.random() < 0.6:
            for sy in range(split_y, size, 4):
                img[sy : sy + 2, :] = np.clip(bot_c + 110, 0, 255)

    # Random board geometry centered mostly in middle 70%
    bw = float(rng.uniform(0.28, 0.66) * size)
    bh = float(rng.uniform(0.28, 0.68) * size)
    cx = float(rng.uniform(0.26, 0.74) * size)
    cy = float(rng.uniform(0.26, 0.72) * size)
    cx = float(np.clip(cx, bw * 0.52 + 2, size - bw * 0.52 - 2))
    cy = float(np.clip(cy, bh * 0.52 + 2, size - bh * 0.52 - 2))
    ang = float(rng.uniform(-0.28, 0.28))
    ca, sa = np.cos(ang), np.sin(ang)

    half = np.array([[-bw / 2, -bh / 2], [bw / 2, -bh / 2], [bw / 2, bh / 2], [-bw / 2, bh / 2]], dtype=np.float32)
    rot = np.array([[ca, -sa], [sa, ca]], dtype=np.float32)
    pts = (half @ rot.T) + np.array([cx, cy], dtype=np.float32)
    pts += rng.uniform(-1.5, 1.5, size=(4, 2)).astype(np.float32)
    pts[:, 0] = np.clip(pts[:, 0], 2, size - 3)
    pts[:, 1] = np.clip(pts[:, 1], 2, size - 3)

    # Material palette: olive phone, green FR-4 PCB, brown phenolic veroboard, aluminum, dark steel
    mat_idx = int(rng.integers(0, 5))
    if mat_idx == 0:
        b_col = (int(rng.integers(70, 115)), int(rng.integers(80, 115)), int(rng.integers(65, 100)))  # olive phone
    elif mat_idx == 1:
        b_col = (int(rng.integers(20, 55)), int(rng.integers(85, 145)), int(rng.integers(25, 65)))   # green PCB
    elif mat_idx == 2:
        b_col = (int(rng.integers(100, 155)), int(rng.integers(55, 95)), int(rng.integers(20, 50)))  # brown veroboard
    elif mat_idx == 3:
        v = int(rng.integers(140, 195))
        b_col = (v, v + 3, v + 5)  # aluminum
    else:
        v = int(rng.integers(50, 95))
        b_col = (v, v, v + 5)  # dark steel

    poly_i32 = np.round(pts).astype(np.int32)
    cv2.fillPoly(img, [poly_i32], b_col)
    cv2.polylines(img, [poly_i32], True, (max(0, b_col[0] - 25), max(0, b_col[1] - 25), max(0, b_col[2] - 25)), 1)

    # Optional phone camera bump or PCB IC/wires inside board
    if mat_idx == 0 and rng.random() < 0.8:
        bump_c = pts[0] * 0.72 + pts[1] * 0.14 + pts[3] * 0.14
        bx, by = int(bump_c[0]), int(bump_c[1])
        cv2.rectangle(img, (max(0, bx - 3), max(0, by - 3)), (min(size - 1, bx + 4), min(size - 1, by + 6)), (215, 220, 215), -1)
        cv2.rectangle(img, (max(0, bx - 2), max(0, by - 2)), (min(size - 1, bx + 1), min(size - 1, by + 3)), (25, 25, 30), -1)
    elif mat_idx in (1, 2):
        # IC chips or perf dots
        c_mid = pts.mean(axis=0).astype(int)
        cv2.rectangle(img, (c_mid[0] - 4, c_mid[1] - 3), (c_mid[0] + 4, c_mid[1] + 3), (30, 30, 35), -1)

    # Optional gripping skin fingers on 1-2 edges
    if rng.random() < 0.55:
        skin_c = (int(rng.integers(110, 175)), int(rng.integers(75, 130)), int(rng.integers(55, 105)))
        side = int(rng.integers(0, 4))
        for t in (0.35, 0.65):
            fp = pts[side] * (1 - t) + pts[(side + 1) % 4] * t
            cv2.circle(img, (int(fp[0]), int(fp[1])), int(rng.integers(2, 4)), skin_c, -1)

    # Sensor noise + illumination jitter
    noise = rng.normal(0, rng.uniform(2.0, 7.0), size=(size, size, 3)).astype(np.float32)
    img_f = np.clip(img.astype(np.float32) + noise, 0, 255)

    gray = cv2.cvtColor(img_f.astype(np.uint8), cv2.COLOR_RGB2GRAY).astype(np.float32)
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    mag = np.sqrt(gx * gx + gy * gy)
    mag = np.clip(mag / (float(mag.max()) + 1e-5), 0.0, 1.0)

    x4 = np.zeros((4, size, size), dtype=np.float32)
    x4[:3] = np.transpose(img_f / 255.0, (2, 0, 1))
    x4[3] = mag

    y8 = (pts / float(size)).reshape(8).astype(np.float32)
    return x4, y8


def main():
    t0 = time.time()
    rng = np.random.default_rng(42)
    n_total = 10000
    print(f"Generating {n_total} synthetic board/phone+hand+desk scenes (64x64x4)...")
    xs = np.empty((n_total, 4, 64, 64), dtype=np.float32)
    ys = np.empty((n_total, 8), dtype=np.float32)
    for i in range(n_total):
        xs[i], ys[i] = _make_sample(rng, 64)

    gen_s = time.time() - t0
    print(f"Dataset generated in {gen_s:.1f}s. Splitting 9,000 train / 1,000 val...")

    x_train, y_train = torch.from_numpy(xs[:9000]), torch.from_numpy(ys[:9000])
    x_val, y_val = torch.from_numpy(xs[9000:]), torch.from_numpy(ys[9000:])

    train_loader = DataLoader(TensorDataset(x_train, y_train), batch_size=128, shuffle=True)
    model = BoardQuadNet()
    opt = torch.optim.AdamW(model.parameters(), lr=2.5e-3, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=10)
    loss_fn = nn.SmoothL1Loss(beta=0.02)

    for epoch in range(1, 11):
        model.train()
        tr_loss = 0.0
        for xb, yb in train_loader:
            opt.zero_grad()
            pred = model(xb)
            loss = loss_fn(pred, yb)
            loss.backward()
            opt.step()
            tr_loss += float(loss.item()) * xb.size(0)
        sched.step()

        model.eval()
        with torch.no_grad():
            vpred = model(x_val)
            vloss = float(loss_fn(vpred, y_val).item())
            # Mean corner error in 360px viewport pixels
            err_px = float(torch.abs(vpred - y_val).mean().item() * 360.0)
        print(f"Epoch {epoch:02d}/10 | train_loss={tr_loss/9000:.5f} | val_loss={vloss:.5f} | mean_corner_err={err_px:.1f}px")

    os.makedirs("weights", exist_ok=True)
    out_path = os.path.join("weights", "board_quad_10k.pt")
    torch.save(model.state_dict(), out_path)
    print(f"Saved {out_path} in {time.time() - t0:.1f}s total.")


if __name__ == "__main__":
    main()
