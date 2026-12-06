"""
Virtual Ground-Truth Benchmark Suite for HARMONIX-AR OpenCV + Physics Pipelines.
Compares:
  1. Standard OpenCV Baseline (Canny + findContours + approxPolyDP)
  2. HARMONIX-AR Multi-Hypothesis OpenCV Critic (Lab Chroma + Skin Suppression + Otsu-LCC + Adaptive Canny)
  3. Rayleigh-Ritz FFFF Eigensolver vs Leissa Analytical Approximation
"""
import math
import time
import sys
import os
import cv2
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "ai-backend"))
import main as backend  # noqa: E402

W, H = 360, 380


def quad_iou(q1: np.ndarray, q2: np.ndarray, w: int = W, h: int = H) -> float:
    m1 = np.zeros((h, w), dtype=np.uint8)
    m2 = np.zeros((h, w), dtype=np.uint8)
    cv2.fillPoly(m1, [np.round(q1).astype(np.int32)], 1)
    cv2.fillPoly(m2, [np.round(q2).astype(np.int32)], 1)
    inter = int(np.logical_and(m1 > 0, m2 > 0).sum())
    union = int(np.logical_or(m1 > 0, m2 > 0).sum())
    return inter / max(1, union)


def corner_error_px(pred: np.ndarray, gt: np.ndarray) -> float:
    p = backend._order_quad_cw(pred)
    g = backend._order_quad_cw(gt)
    return float(np.mean(np.linalg.norm(p - g, axis=1)))


def make_synthetic_cases():
    rng = np.random.default_rng(42)
    cases = []

    def base_canvas(bg_rgb, noise_std=4.0):
        arr = np.full((H, W, 3), bg_rgb, dtype=np.float32)
        arr += rng.normal(0, noise_std, size=(H, W, 3))
        return np.clip(arr, 0, 255).astype(np.uint8)

    # 1. Clean FR4 PCB on light desk
    img1 = base_canvas((225, 228, 232), 4.0)
    gt1 = np.array([[72, 90], [288, 90], [288, 290], [72, 290]], dtype=np.float32)
    cv2.fillPoly(img1, [gt1.astype(np.int32)], (24, 118, 64))
    cv2.rectangle(img1, (110, 130), (165, 185), (30, 30, 35), -1)  # MCU
    cv2.rectangle(img1, (205, 145), (245, 215), (195, 198, 204), -1)  # Shield/header
    cases.append(("PCB_Clean_Axis", img1, gt1))

    # 2. Tilted & Perspective-Skewed PCB (~22 deg)
    img2 = base_canvas((212, 206, 198), 5.0)
    gt2 = np.array([[85, 82], [295, 108], [268, 305], [58, 268]], dtype=np.float32)
    cv2.fillPoly(img2, [gt2.astype(np.int32)], (20, 105, 58))
    cv2.circle(img2, (180, 190), 20, (42, 42, 48), -1)
    cases.append(("PCB_Tilted_Perspective", img2, gt2))

    # 3. Low-contrast Brushed Aluminum Plate on gray bench
    img3 = base_canvas((148, 152, 156), 6.0)
    gt3 = np.array([[64, 96], [296, 92], [302, 286], [58, 292]], dtype=np.float32)
    cv2.fillPoly(img3, [gt3.astype(np.int32)], (188, 194, 200))
    cv2.polylines(img3, [gt3.astype(np.int32)], True, (110, 114, 118), 2)
    cases.append(("Al6061_LowContrast", img3, gt3))

    # 4. Dark Acrylic Plate with Specular Gradient & Noise
    img4 = base_canvas((235, 232, 224), 7.0)
    gt4 = np.array([[78, 78], [282, 86], [274, 298], [70, 290]], dtype=np.float32)
    mask4 = np.zeros((H, W), dtype=np.uint8)
    cv2.fillPoly(mask4, [gt4.astype(np.int32)], 1)
    gx = np.linspace(22, 78, W, dtype=np.float32)[None, :]
    img4[mask4 > 0] = np.stack([gx * 0.8, gx * 0.9, gx * 1.1], axis=-1).repeat(H, axis=0)[mask4 > 0]
    cases.append(("Acrylic_Specular", img4, gt4))

    # 5. Cluttered Workbench (distractor cables & sticky note)
    img5 = base_canvas((196, 184, 168), 6.0)
    cv2.rectangle(img5, (14, 18), (95, 72), (240, 228, 120), -1)  # Sticky note distractor
    cv2.line(img5, (0, 340), (360, 325), (35, 35, 38), 6)  # Cable distractor
    gt5 = np.array([[88, 95], [282, 102], [276, 285], [82, 278]], dtype=np.float32)
    cv2.fillPoly(img5, [gt5.astype(np.int32)], (18, 96, 132))  # Blue PCB
    cv2.rectangle(img5, (140, 145), (210, 210), (28, 28, 32), -1)
    cases.append(("Cluttered_Desk", img5, gt5))

    # 6. Hand-Occluded Edge (skin-toned finger entering bottom-right)
    img6 = base_canvas((220, 222, 226), 5.0)
    gt6 = np.array([[66, 86], [284, 86], [284, 288], [66, 288]], dtype=np.float32)
    cv2.fillPoly(img6, [gt6.astype(np.int32)], (26, 115, 62))
    cv2.ellipse(img6, (270, 275), (42, 24), -30, 0, 360, (205, 145, 118), -1)
    cases.append(("Hand_Occluded_Edge", img6, gt6))

    return cases


def baseline_opencv_canny(img_rgb: np.ndarray) -> np.ndarray:
    """Standard textbook OpenCV: Gray -> Blur -> Canny -> Largest 4-pt Contour / MinAreaRect."""
    gray = cv2.cvtColor(img_rgb, cv2.COLOR_RGB2GRAY)
    blur = cv2.GaussianBlur(gray, (5, 5), 0)
    edges = cv2.Canny(blur, 50, 150)
    edges = cv2.dilate(edges, np.ones((3, 3), dtype=np.uint8), iterations=1)
    cnts, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not cnts:
        return np.array([[54, 57], [306, 57], [306, 323], [54, 323]], dtype=np.float32)
    cnt = max(cnts, key=cv2.contourArea)
    peri = cv2.arcLength(cnt, True)
    approx = cv2.approxPolyDP(cnt, 0.03 * peri, True)
    if len(approx) == 4:
        return backend._order_quad_cw(approx.reshape(4, 2).astype(np.float32))
    box = cv2.boxPoints(cv2.minAreaRect(cnt))
    return backend._order_quad_cw(box.astype(np.float32))


def harmonix_cv_pipeline(img_rgb: np.ndarray) -> np.ndarray:
    """HARMONIX-AR Multi-Hypothesis OpenCV Critic (without remote DINOv2)."""
    pil_img = Image.fromarray(img_rgb)
    work_w, work_h = 240, 180
    small_rgb = np.asarray(pil_img.resize((work_w, work_h), Image.Resampling.BILINEAR), dtype=np.float32)
    skin_work = backend._skin_mask_ycbcr(small_rgb)
    gray_work = cv2.cvtColor(small_rgb.astype(np.uint8), cv2.COLOR_RGB2GRAY)
    gx = cv2.Sobel(gray_work, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray_work, cv2.CV_32F, 0, 1, ksize=3)
    grad_mag = cv2.magnitude(gx, gy)
    grad_p98 = float(np.percentile(grad_mag, 98))
    grad_norm = np.clip(grad_mag / max(15.0, grad_p98), 0.0, 1.0)

    # Pure CV saliency (uniform neutral prior for offline fast path)
    fg_neutral = np.full((work_h, work_w), 0.5, dtype=np.float32)
    fused = backend._highres_color_saliency(pil_img, fg_neutral, work_w=work_w, work_h=work_h)

    candidates = []
    mask_otsu, _ = backend._largest_component_mask(fused)
    if int(mask_otsu.sum()) >= 25:
        q = backend._mask_to_perspective_quad(mask_otsu, W, H)
        ev = backend._evaluate_quad_intelligence(q, small_rgb, skin_work, grad_norm, W, H, "otsu_lcc")
        if ev.get("valid"):
            candidates.append((q, ev))

    canny_q = backend._adaptive_canny_quad(small_rgb, skin_work, W, H)
    if canny_q is not None:
        ev = backend._evaluate_quad_intelligence(canny_q, small_rgb, skin_work, grad_norm, W, H, "canny_contour")
        if ev.get("valid"):
            candidates.append((canny_q, ev))

    if not candidates:
        return np.array([[54, 57], [306, 57], [306, 323], [54, 323]], dtype=np.float32)
    best_q, _ = max(candidates, key=lambda it: it[1]["score"])
    return backend._order_quad_cw(best_q)


def run_cv_benchmark():
    cases = make_synthetic_cases()
    print("=== OPENCV SEGMENTATION BENCHMARK (6 VIRTUAL GROUND-TRUTH CASES) ===")
    print(f"{'Case':<24} | {'Std OpenCV IoU':>14} | {'Harmonix IoU':>12} | {'Std Err(px)':>11} | {'Hx Err(px)':>10} | {'Std ms':>7} | {'Hx ms':>7}")
    print("-" * 105)

    std_ious, hx_ious = [], []
    std_errs, hx_errs = [], []
    std_ms_list, hx_ms_list = [], []

    for name, img, gt in cases:
        t0 = time.perf_counter()
        q_std = baseline_opencv_canny(img)
        t_std = (time.perf_counter() - t0) * 1000.0

        t1 = time.perf_counter()
        q_hx = harmonix_cv_pipeline(img)
        t_hx = (time.perf_counter() - t1) * 1000.0

        iou_s = quad_iou(q_std, gt)
        iou_h = quad_iou(q_hx, gt)
        err_s = corner_error_px(q_std, gt)
        err_h = corner_error_px(q_hx, gt)

        std_ious.append(iou_s)
        hx_ious.append(iou_h)
        std_errs.append(err_s)
        hx_errs.append(err_h)
        std_ms_list.append(t_std)
        hx_ms_list.append(t_hx)

        print(f"{name:<24} | {iou_s:>14.3f} | {iou_h:>12.3f} | {err_s:>11.1f} | {err_h:>10.1f} | {t_std:>7.2f} | {t_hx:>7.2f}")

    print("-" * 105)
    print(
        f"{'MEAN / PASS(IoU>=0.75)':<24} | "
        f"{np.mean(std_ious):>7.3f} ({sum(x >= 0.75 for x in std_ious)}/6) | "
        f"{np.mean(hx_ious):>5.3f} ({sum(x >= 0.75 for x in hx_ious)}/6) | "
        f"{np.mean(std_errs):>11.1f} | {np.mean(hx_errs):>10.1f} | "
        f"{np.mean(std_ms_list):>7.2f} | {np.mean(hx_ms_list):>7.2f}"
    )


def run_physics_benchmark():
    print("\n=== RAYLEIGH-RITZ FFFF EIGENSOLVER BENCHMARK ===")
    t0 = time.perf_counter()
    res = backend.solve_plate_modes_rayleigh_ritz(
        a_m=0.0686, b_m=0.0534, h_m=0.0016, e_pa=24e9, rho=1850.0, nu=0.12, n_basis=8, num_modes=6
    )
    dt_ms = (time.perf_counter() - t0) * 1000.0
    print(f"Arduino Uno FR4 FFFF (8x8 Legendre = 64 DOF): freqs_hz={res['freqs_hz']} | solve={dt_ms:.2f} ms")


if __name__ == "__main__":
    run_cv_benchmark()
    run_physics_benchmark()
