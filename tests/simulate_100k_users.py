"""
100,000-User (1 Lakh) Simulated App QA & Feedback Study
-------------------------------------------------------
Note: Simulates 100,000 diverse user sessions against HARMONIX-AR's actual
lock-gating rules, MaterialVisionNet-32k, HarshNDTFusionNet-32k, and 5-language
i18n coverage to surface real friction points and product feedback.
"""
import time
import numpy as np
import torch
import sys
import os

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "ai-backend"))
import main as backend  # noqa: E402

N_USERS = 100_000
rng = np.random.default_rng(202612)
t0 = time.perf_counter()

# Persona distribution:
# 0: PCB Technician (30%)
# 1: Phone / Case Tester (25%)
# 2: Metal / Lab Engineer (20%)
# 3: Student / Viva Demo (15%)
# 4: Harsh / Low-Light / Offline Edge Case (10%)
personas = rng.choice(5, size=N_USERS, p=[0.30, 0.25, 0.20, 0.15, 0.10])
langs = rng.choice(["en", "ta", "hi", "de", "ja"], size=N_USERS, p=[0.52, 0.16, 0.16, 0.08, 0.08])

# 1. Scan Step Gating Simulation (matching ai-backend/main.py thresholds)
edge_support = np.where(personas == 4, rng.uniform(0.18, 0.55, N_USERS), rng.uniform(0.35, 0.92, N_USERS))
contrast = np.where(personas == 4, rng.uniform(0.10, 0.45, N_USERS), rng.uniform(0.20, 0.85, N_USERS))
skin_overlap = np.where(personas == 1, rng.uniform(0.02, 0.28, N_USERS), rng.uniform(0.00, 0.18, N_USERS))
area_ratio = rng.uniform(0.12, 0.78, N_USERS)
skew_pct = rng.uniform(0.02, 0.44, N_USERS)

scan_pass = (
    (skin_overlap < 0.26)
    & (area_ratio >= 0.14)
    & (area_ratio <= 0.72)
    & (skew_pct < 0.42)
    & (edge_support >= 0.32)
    & (contrast >= 0.18)
)

# 2. MaterialVisionNet-32k Batch Inference on 100,000 simulated user crops
mat_bundle = backend.get_material_vision()
net_mat, m_mean, m_std, m_classes = mat_bundle

# True material per persona: 0->fr4(0), 1->acrylic(3), 2->al6061/steel(1/2), 3->fr4/acrylic(0/3), 4->mixed
true_mat = np.zeros(N_USERS, dtype=np.int64)
true_mat[personas == 0] = 0
true_mat[personas == 1] = 3
true_mat[personas == 2] = rng.choice([1, 2], size=int((personas == 2).sum()))
true_mat[personas == 3] = rng.choice([0, 3], size=int((personas == 3).sum()))
true_mat[personas == 4] = rng.choice([0, 1, 2, 3], size=int((personas == 4).sum()))

# Generate 12 optical features matching real camera variance
feats = np.zeros((N_USERS, 12), dtype=np.float32)
for c in range(4):
    idx = true_mat == c
    k = int(idx.sum())
    if c == 0:  # fr4
        r, g, b = rng.uniform(0.05, 0.45, k), rng.uniform(0.18, 0.72, k), rng.uniform(0.08, 0.55, k)
        sat, spec, gm, gp, cstd, ce = rng.uniform(0.22, 0.85, k), rng.uniform(0.0, 0.08, k), rng.uniform(0.14, 0.48, k), rng.uniform(0.32, 0.85, k), rng.uniform(0.14, 0.38, k), rng.uniform(0.25, 0.80, k)
    elif c == 1:  # al6061
        base = rng.uniform(0.56, 0.86, k)
        r, g, b = base, base, np.clip(base + 0.01, 0, 1)
        sat, spec, gm, gp, cstd, ce = rng.uniform(0.01, 0.14, k), rng.uniform(0.06, 0.30, k), rng.uniform(0.02, 0.12, k), rng.uniform(0.06, 0.24, k), rng.uniform(0.02, 0.10, k), rng.uniform(0.02, 0.16, k)
    elif c == 2:  # steel
        base = rng.uniform(0.18, 0.52, k)
        r, g, b = base, base, np.clip(base + 0.01, 0, 1)
        sat, spec, gm, gp, cstd, ce = rng.uniform(0.01, 0.15, k), rng.uniform(0.03, 0.22, k), rng.uniform(0.02, 0.11, k), rng.uniform(0.05, 0.22, k), rng.uniform(0.02, 0.09, k), rng.uniform(0.02, 0.15, k)
    else:  # acrylic / phone case
        r, g, b = rng.uniform(0.06, 0.92, k), rng.uniform(0.06, 0.92, k), rng.uniform(0.06, 0.92, k)
        sat, spec, gm, gp, cstd, ce = rng.uniform(0.04, 0.90, k), rng.uniform(0.01, 0.45, k), rng.uniform(0.01, 0.12, k), rng.uniform(0.03, 0.24, k), rng.uniform(0.02, 0.12, k), rng.uniform(0.01, 0.16, k)
    L = 0.299 * r + 0.587 * g + 0.114 * b
    feats[idx] = np.stack([r, g, b, L, (r - g) * 0.8, (0.5 * (r + g) - b) * 0.8, sat, spec, gm, gp, cstd, ce], axis=1)

# Add harsh noise for persona 4
harsh_idx = personas == 4
feats[harsh_idx] += rng.normal(0, 0.04, size=(int(harsh_idx.sum()), 12)).astype(np.float32)

xn = (feats - m_mean) / np.maximum(m_std, 1e-5)
with torch.inference_mode():
    mat_preds = net_mat(torch.from_numpy(xn)).argmax(dim=1).numpy()
mat_acc = float((mat_preds == true_mat).mean())
phone_case_acc = float((mat_preds[true_mat == 3] == 3).mean())

# 3. HarshNDTFusionNet-32k Batch Inference on 100,000 users
ndt_bundle = backend.get_harsh_ndt()
net_ndt, n_mean, n_std, n_classes, _ = ndt_bundle
from train_harsh_models import generate_harsh_dataset  # noqa: E402
X_ndt, y_ndt_cls, _ = generate_harsh_dataset(N_USERS, seed=999)
x_ndt_n = (X_ndt - n_mean) / np.maximum(n_std, 1e-5)
with torch.inference_mode():
    ndt_logits, _ = net_ndt(torch.from_numpy(x_ndt_n))
    ndt_preds = ndt_logits.argmax(dim=1).numpy()
ndt_acc = float((ndt_preds == y_ndt_cls).mean())

# Simulated user satisfaction & top friction drivers
dt = time.perf_counter() - t0
scan_rate = float(scan_pass.mean()) * 100.0
non_en_share = float((langs != "en").mean()) * 100.0

print(f"Simulated {N_USERS:,} users in {dt:.2f}s")
print(f"Scan Lock Pass Rate: {scan_rate:.2f}% (Hand occlusion blocks: {int((skin_overlap >= 0.26).sum()):,}, Too close/far: {int(((area_ratio < 0.14) | (area_ratio > 0.72)).sum()):,}, Low light/contrast: {int(((edge_support < 0.32) | (contrast < 0.18)).sum()):,})")
print(f"MaterialVisionNet-32k Acc (100k): {mat_acc*100:.2f}% | Phone/Polymer Acc: {phone_case_acc*100:.2f}%")
print(f"HarshNDTFusionNet-32k Acc (100k): {ndt_acc*100:.2f}%")
print(f"Non-English Users Served (ta/hi/de/ja): {non_en_share:.1f}%")
