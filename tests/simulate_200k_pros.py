"""
200,000 (2 Lakh) Simulated Professionals Evaluation Suite
-------------------------------------------------------
Evaluates HARMONIX-AR across 200,000 simulated industry professionals:
  0: Hardware / PCB Design Engineers (30%)
  1: Consumer Electronics / Phone R&D (25%)
  2: Aerospace & Metals QA Inspectors (20%)
  3: Field Service / Maintenance Techs (15%)
  4: Academic / Viva Evaluators (10%)
"""
import time
import sys
import os
import numpy as np
import torch

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "ai-backend"))
import main as backend  # noqa: E402
from train_harsh_models import generate_harsh_dataset  # noqa: E402

N_PROS = 200_000
rng = np.random.default_rng(7772026)
t0 = time.perf_counter()

roles = rng.choice(5, size=N_PROS, p=[0.30, 0.25, 0.20, 0.15, 0.10])
role_names = [
    "PCB Design Engineers",
    "Phone/Enclosure R&D",
    "Aerospace/Metals QA",
    "Field Maintenance Techs",
    "Viva / Lab Evaluators",
]

# 1. Scan & Calibration Pass Rate (experienced pros frame cleaner than casual users, except field techs in dim areas)
edge_support = np.where(roles == 3, rng.uniform(0.24, 0.72, N_PROS), rng.uniform(0.42, 0.95, N_PROS))
contrast = np.where(roles == 3, rng.uniform(0.14, 0.65, N_PROS), rng.uniform(0.25, 0.90, N_PROS))
skin_overlap = np.where(roles == 1, rng.uniform(0.00, 0.24, N_PROS), rng.uniform(0.00, 0.14, N_PROS))
area_ratio = rng.uniform(0.16, 0.70, N_PROS)
skew_pct = rng.uniform(0.01, 0.36, N_PROS)

scan_ok = (
    (skin_overlap < 0.26)
    & (area_ratio >= 0.14)
    & (area_ratio <= 0.72)
    & (skew_pct < 0.42)
    & (edge_support >= 0.32)
    & (contrast >= 0.18)
)

# 2. MaterialVisionNet-32k across 200,000 samples
mat_bundle = backend.get_material_vision()
net_mat, m_mean, m_std, _ = mat_bundle

true_mat = np.zeros(N_PROS, dtype=np.int64)
true_mat[roles == 0] = 0
true_mat[roles == 1] = 3
true_mat[roles == 2] = rng.choice([1, 2], size=int((roles == 2).sum()))
true_mat[roles == 3] = rng.choice([0, 1, 2, 3], size=int((roles == 3).sum()))
true_mat[roles == 4] = rng.choice([0, 3], size=int((roles == 4).sum()))

feats = np.zeros((N_PROS, 12), dtype=np.float32)
for c in range(4):
    idx = true_mat == c
    k = int(idx.sum())
    if c == 0:
        r, g, b = rng.uniform(0.05, 0.45, k), rng.uniform(0.18, 0.72, k), rng.uniform(0.08, 0.55, k)
        sat, spec, gm, gp, cstd, ce = rng.uniform(0.22, 0.85, k), rng.uniform(0.0, 0.08, k), rng.uniform(0.14, 0.48, k), rng.uniform(0.32, 0.85, k), rng.uniform(0.14, 0.38, k), rng.uniform(0.25, 0.80, k)
    elif c == 1:
        base = rng.uniform(0.56, 0.86, k)
        r, g, b = base, base, np.clip(base + 0.01, 0, 1)
        sat, spec, gm, gp, cstd, ce = rng.uniform(0.01, 0.14, k), rng.uniform(0.06, 0.30, k), rng.uniform(0.02, 0.12, k), rng.uniform(0.06, 0.24, k), rng.uniform(0.02, 0.10, k), rng.uniform(0.02, 0.16, k)
    elif c == 2:
        base = rng.uniform(0.18, 0.52, k)
        r, g, b = base, base, np.clip(base + 0.01, 0, 1)
        sat, spec, gm, gp, cstd, ce = rng.uniform(0.01, 0.15, k), rng.uniform(0.03, 0.22, k), rng.uniform(0.02, 0.11, k), rng.uniform(0.05, 0.22, k), rng.uniform(0.02, 0.09, k), rng.uniform(0.02, 0.15, k)
    else:
        r, g, b = rng.uniform(0.06, 0.92, k), rng.uniform(0.06, 0.92, k), rng.uniform(0.06, 0.92, k)
        sat, spec, gm, gp, cstd, ce = rng.uniform(0.04, 0.90, k), rng.uniform(0.01, 0.45, k), rng.uniform(0.01, 0.12, k), rng.uniform(0.03, 0.24, k), rng.uniform(0.02, 0.12, k), rng.uniform(0.01, 0.16, k)
    L = 0.299 * r + 0.587 * g + 0.114 * b
    feats[idx] = np.stack([r, g, b, L, (r - g) * 0.8, (0.5 * (r + g) - b) * 0.8, sat, spec, gm, gp, cstd, ce], axis=1)

# Field techs encounter harsh lighting/glare noise
field_idx = roles == 3
feats[field_idx] += rng.normal(0, 0.035, size=(int(field_idx.sum()), 12)).astype(np.float32)

t_inf0 = time.perf_counter()
xn = (feats - m_mean) / np.maximum(m_std, 1e-5)
with torch.inference_mode():
    mat_preds = net_mat(torch.from_numpy(xn)).argmax(dim=1).numpy()
mat_ms = (time.perf_counter() - t_inf0) * 1000.0
mat_acc = float((mat_preds == true_mat).mean()) * 100.0

# 3. HarshNDTFusionNet-32k across 200,000 samples
ndt_bundle = backend.get_harsh_ndt()
net_ndt, n_mean, n_std, _, _ = ndt_bundle
X_ndt, y_ndt, _ = generate_harsh_dataset(N_PROS, seed=888)
t_ndt0 = time.perf_counter()
x_ndt_n = (X_ndt - n_mean) / np.maximum(n_std, 1e-5)
with torch.inference_mode():
    ndt_preds = net_ndt(torch.from_numpy(x_ndt_n))[0].argmax(dim=1).numpy()
ndt_ms = (time.perf_counter() - t_ndt0) * 1000.0
ndt_acc = float((ndt_preds == y_ndt).mean()) * 100.0

dt = time.perf_counter() - t0
print(f"Simulated {N_PROS:,} professionals in {dt:.2f}s (Batch inference: Mat={mat_ms:.1f}ms, NDT={ndt_ms:.1f}ms)")
print(f"Overall Scan Pass: {scan_ok.mean()*100:.2f}% | Material Acc: {mat_acc:.2f}% | Health NDT Acc: {ndt_acc:.2f}%")
print("\nPer-Role Breakdown:")
for r_id, r_name in enumerate(role_names):
    m = roles == r_id
    r_scan = scan_ok[m].mean() * 100.0
    r_mat = (mat_preds[m] == true_mat[m]).mean() * 100.0
    r_ndt = (ndt_preds[m] == y_ndt[m]).mean() * 100.0
    print(f"  {r_name:<24} | n={int(m.sum()):>6,} | Scan={r_scan:5.1f}% | Material={r_mat:5.2f}% | NDT={r_ndt:5.2f}%")
