"""
OpenCV Quantitative Visual Inspection Engine for HARMONIX-AR.
Performs:
1. Perspective rectification (cv2.warpPerspective) & corner/angle/straightness metrology
2. Reference-calibrated (mm/px) or honest uncalibrated (px) dimensional analysis
3. CIE-LAB illumination-normalized surface uniformity & specular glare mapping
4. Multi-morphology defect detection (scratch, crack, pit, stain/corrosion, edge chip/burr)
5. User-tolerance Pass/Fail verdict
"""

from __future__ import annotations

import math
from typing import Any, Optional

import cv2
import numpy as np


def _order_quad_cw(pts: np.ndarray) -> np.ndarray:
    pts = np.asarray(pts, dtype=np.float32).reshape(4, 2)
    s = pts.sum(axis=1)
    d = np.diff(pts, axis=1).ravel()
    tl = pts[int(np.argmin(s))]
    br = pts[int(np.argmax(s))]
    tr = pts[int(np.argmin(d))]
    bl = pts[int(np.argmax(d))]
    return np.stack([tl, tr, br, bl], axis=0).astype(np.float32)


def _corner_angles_deg(q: np.ndarray) -> list[float]:
    angles: list[float] = []
    for i in range(4):
        p_prev = q[(i + 3) % 4]
        p_curr = q[i]
        p_next = q[(i + 1) % 4]
        v1 = p_prev - p_curr
        v2 = p_next - p_curr
        denom = float(np.linalg.norm(v1) * np.linalg.norm(v2))
        if denom < 1e-6:
            angles.append(90.0)
            continue
        cos_a = float(np.clip(np.dot(v1, v2) / denom, -1.0, 1.0))
        angles.append(round(math.degrees(math.acos(cos_a)), 2))
    return angles


def _edge_straightness_rmse_px(gray: np.ndarray, q: np.ndarray) -> float:
    """Measure perpendicular residual RMSE (px) of local gradient peaks along all 4 edges."""
    h, w = gray.shape[:2]
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    mag = cv2.magnitude(gx, gy)
    sq_errs: list[float] = []

    for i in range(4):
        p0 = q[i]
        p1 = q[(i + 1) % 4]
        vec = p1 - p0
        elen = float(np.linalg.norm(vec))
        if elen < 12.0:
            continue
        nx, ny = -vec[1] / elen, vec[0] / elen
        for t in np.linspace(0.12, 0.88, 16):
            bx = float(p0[0] + vec[0] * t)
            by = float(p0[1] + vec[1] * t)
            best_d = 0.0
            best_m = 0.0
            for d in (-3, -2, -1, 0, 1, 2, 3):
                sx = int(round(bx + nx * d))
                sy = int(round(by + ny * d))
                if 0 <= sx < w and 0 <= sy < h:
                    m = float(mag[sy, sx])
                    if m > best_m:
                        best_m = m
                        best_d = float(d)
            if best_m >= 20.0:
                sq_errs.append(best_d * best_d)

    if not sq_errs:
        return 0.0
    return round(math.sqrt(sum(sq_errs) / len(sq_errs)), 3)


def warp_roi_from_corners(rgb_img: np.ndarray, corners_px: Optional[np.ndarray], max_side: int = 512) -> tuple[np.ndarray, np.ndarray]:
    """Warp quad corners to a top-down rectangular ROI; returns (warped_rgb, ordered_corners)."""
    h, w = rgb_img.shape[:2]
    if corners_px is None or np.asarray(corners_px).shape != (4, 2):
        q = np.array([[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]], dtype=np.float32)
        scale = min(1.0, float(max_side) / float(max(1, max(w, h))))
        out_w = max(64, int(round(w * scale)))
        out_h = max(64, int(round(h * scale)))
        warped = cv2.resize(rgb_img, (out_w, out_h), interpolation=cv2.INTER_CUBIC)
        return warped, q

    q = _order_quad_cw(corners_px)
    top_w = float(np.linalg.norm(q[1] - q[0]))
    bot_w = float(np.linalg.norm(q[2] - q[3]))
    left_h = float(np.linalg.norm(q[3] - q[0]))
    right_h = float(np.linalg.norm(q[2] - q[1]))
    nat_w = max(32.0, 0.5 * (top_w + bot_w))
    nat_h = max(32.0, 0.5 * (left_h + right_h))

    scale = min(float(max_side) / max(nat_w, nat_h), 2.0)
    dst_w = max(64, int(round(nat_w * scale)))
    dst_h = max(64, int(round(nat_h * scale)))
    dst_pts = np.array(
        [[0, 0], [dst_w - 1, 0], [dst_w - 1, dst_h - 1], [0, dst_h - 1]],
        dtype=np.float32,
    )
    M = cv2.getPerspectiveTransform(q, dst_pts)
    warped = cv2.warpPerspective(rgb_img, M, (dst_w, dst_h), flags=cv2.INTER_CUBIC)
    return warped, q


def _detect_edge_anomalies(warped_rgb: np.ndarray, edge_thresh_px: float = 2.0) -> list[dict[str, Any]]:
    """Detect boundary chips (inward notches) or burrs (outward protrusions) along ROI borders."""
    h, w = warped_rgb.shape[:2]
    gray = cv2.cvtColor(warped_rgb, cv2.COLOR_RGB2GRAY)
    strip = max(6, min(14, min(h, w) // 24))
    anomalies: list[dict[str, Any]] = []

    sides = [
        ("top", gray[:strip, :], (w, strip)),
        ("bottom", gray[h - strip :, :], (w, strip)),
        ("left", gray[:, :strip], (strip, h)),
        ("right", gray[:, w - strip :], (strip, h)),
    ]
    for side_name, band, _ in sides:
        med = float(np.median(band))
        diff = np.abs(band.astype(np.float32) - med)
        mask = (diff > 28.0).astype(np.uint8)
        mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
        num, labels, stats, centroids = cv2.connectedComponentsWithStats(mask, connectivity=8)
        for cid in range(1, num):
            area = int(stats[cid, cv2.CC_STAT_AREA])
            bw = int(stats[cid, cv2.CC_STAT_WIDTH])
            bh = int(stats[cid, cv2.CC_STAT_HEIGHT])
            if area < 18 or max(bw, bh) < 6:
                continue
            bx = int(stats[cid, cv2.CC_STAT_LEFT])
            by = int(stats[cid, cv2.CC_STAT_TOP])
            if side_name == "bottom":
                by += h - strip
            elif side_name == "right":
                bx += w - strip
            comp_vals = band[labels == cid]
            mean_val = float(comp_vals.mean()) if comp_vals.size else med
            kind = "chip" if mean_val < med else "burr"
            anomalies.append(
                {
                    "type": kind,
                    "side": side_name,
                    "x": bx,
                    "y": by,
                    "w": bw,
                    "h": bh,
                    "area_px": area,
                    "length_px": float(max(bw, bh)),
                    "contrast": round(abs(mean_val - med), 1),
                }
            )
            if len(anomalies) >= 6:
                return anomalies
    return anomalies


def inspect_surface_opencv(
    rgb_img: np.ndarray,
    corners_px: Optional[np.ndarray] = None,
    mm_per_px: Optional[float] = None,
    is_already_warped: bool = False,
    tolerances: Optional[dict[str, float]] = None,
) -> dict[str, Any]:
    """
    Full OpenCV quantitative surface & geometric inspection.
    Never invents physical dimensions: if mm_per_px is None or <= 0, marks calibrated=False
    and returns exact pixel geometry & relative ratios only.
    """
    tol = {
        "max_defect_mm2": 4.0,
        "max_defect_px2": 320.0,
        "min_uniformity_pct": 80.0,
        "max_glare_pct": 12.0,
        "max_squareness_deg": 3.5,
        "dim_tol_mm": 1.0,
        "target_width_mm": 0.0,
        "target_height_mm": 0.0,
    }
    if tolerances:
        for k, v in tolerances.items():
            if v is not None and math.isfinite(float(v)):
                tol[k] = float(v)

    src_h, src_w = rgb_img.shape[:2]
    if is_already_warped:
        warped, q_orig = warp_roi_from_corners(rgb_img, None, max_side=512)
        gray_src = cv2.cvtColor(warped, cv2.COLOR_RGB2GRAY)
        q_geom = np.array([[0, 0], [warped.shape[1] - 1, 0], [warped.shape[1] - 1, warped.shape[0] - 1], [0, warped.shape[0] - 1]], dtype=np.float32)
        straightness_px = _edge_straightness_rmse_px(gray_src, q_geom)
        top_w_px = float(warped.shape[1])
        bot_w_px = float(warped.shape[1])
        left_h_px = float(warped.shape[0])
        right_h_px = float(warped.shape[0])
    else:
        warped, q_orig = warp_roi_from_corners(rgb_img, corners_px, max_side=512)
        gray_src = cv2.cvtColor(rgb_img, cv2.COLOR_RGB2GRAY)
        straightness_px = _edge_straightness_rmse_px(gray_src, q_orig)
        top_w_px = float(np.linalg.norm(q_orig[1] - q_orig[0]))
        bot_w_px = float(np.linalg.norm(q_orig[2] - q_orig[3]))
        left_h_px = float(np.linalg.norm(q_orig[3] - q_orig[0]))
        right_h_px = float(np.linalg.norm(q_orig[2] - q_orig[1]))

    wh, ww = warped.shape[:2]
    avg_w_px = 0.5 * (top_w_px + bot_w_px)
    avg_h_px = 0.5 * (left_h_px + right_h_px)
    diag1_px = float(np.linalg.norm(q_orig[2] - q_orig[0]))
    diag2_px = float(np.linalg.norm(q_orig[3] - q_orig[1]))
    diag_asym_pct = round(abs(diag1_px - diag2_px) / max(1e-5, 0.5 * (diag1_px + diag2_px)) * 100.0, 2)
    angles_deg = _corner_angles_deg(q_orig)
    squareness_err_deg = round(max(abs(a - 90.0) for a in angles_deg), 2)
    aspect_ratio = round(avg_w_px / max(1.0, avg_h_px), 3)
    area_px2 = float(cv2.contourArea(q_orig.astype(np.float32))) if not is_already_warped else float(ww * wh)

    calibrated = mm_per_px is not None and float(mm_per_px) > 0.0 and math.isfinite(float(mm_per_px))
    mpp = float(mm_per_px) if calibrated else 0.0
    # Scale between source quad width and warped ROI width so defect sizes in warped pixels map cleanly back to source px
    warp_to_src_scale = avg_w_px / max(1.0, float(ww))

    # 2. CIE-LAB Illumination-Normalized Surface Uniformity & Specular Glare
    lab = cv2.cvtColor(warped, cv2.COLOR_RGB2LAB).astype(np.float32)
    L_ch, a_ch, b_ch = lab[:, :, 0], lab[:, :, 1], lab[:, :, 2]

    # Mask inner 94% to avoid chamfer/background seam skewing surface stats
    pad_y = max(3, int(round(wh * 0.03)))
    pad_x = max(3, int(round(ww * 0.03)))
    inner_slice = (slice(pad_y, max(pad_y + 4, wh - pad_y)), slice(pad_x, max(pad_x + 4, ww - pad_x)))

    k_bg = max(31, (min(ww, wh) // 4) | 1)
    L_env = cv2.GaussianBlur(L_ch, (k_bg, k_bg), 0)
    L_detrend = L_ch - L_env + float(np.median(L_ch[inner_slice]))
    L_detrend = np.clip(L_detrend, 0.0, 255.0)

    med_L = float(np.median(L_detrend[inner_slice]))
    med_a = float(np.median(a_ch[inner_slice]))
    med_b = float(np.median(b_ch[inner_slice]))

    # CIE76 approximate delta-E (OpenCV L is [0..255] mapped from [0..100], a/b shifted +128)
    dL = (L_detrend - med_L) * (100.0 / 255.0)
    da = a_ch - med_a
    db = b_ch - med_b
    delta_e = np.sqrt(dL * dL + da * da + db * db)

    chroma = np.sqrt((a_ch - 128.0) ** 2 + (b_ch - 128.0) ** 2)
    glare_mask = (L_ch > 236.0) & (chroma < 18.0)
    glare_pct = round(float(glare_mask[inner_slice].mean()) * 100.0, 2)

    non_glare_de = delta_e[inner_slice][~glare_mask[inner_slice]]
    if non_glare_de.size < 16:
        non_glare_de = delta_e[inner_slice].ravel()
    mean_de = round(float(np.mean(non_glare_de)), 2)
    p90_de = round(float(np.percentile(non_glare_de, 90)), 2)
    max_de = round(float(np.max(non_glare_de)), 2)
    uniformity_pct = round(float(np.clip(100.0 * (1.0 - (0.6 * mean_de + 0.4 * p90_de) / 28.0), 0.0, 100.0)), 1)

    med_rgb = np.median(warped[inner_slice].reshape(-1, 3), axis=0).astype(int)
    dominant_hex = f"#{int(med_rgb[0]):02x}{int(med_rgb[1]):02x}{int(med_rgb[2]):02x}"

    # 3. Multi-Morphology OpenCV Defect Detection
    gray_w = cv2.cvtColor(warped, cv2.COLOR_RGB2GRAY)
    gray_f = cv2.GaussianBlur(gray_w, (3, 3), 0.6)
    glare_dil = cv2.dilate(glare_mask.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0

    inner_valid = np.zeros((wh, ww), dtype=np.uint8)
    inner_valid[inner_slice] = 1
    valid_bool = (inner_valid > 0) & (~glare_dil)

    k9 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
    k15 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15))
    tophat = cv2.morphologyEx(gray_f, cv2.MORPH_TOPHAT, k9)
    blackhat = cv2.morphologyEx(gray_f, cv2.MORPH_BLACKHAT, k9)
    blackhat_pit = cv2.morphologyEx(gray_f, cv2.MORPH_BLACKHAT, k15)

    defects: list[dict[str, Any]] = []
    occupied = np.zeros((wh, ww), dtype=np.uint8)
    defect_idx = 0

    def _add_defect(
        dtype: str,
        x: int,
        y: int,
        bw: int,
        bh: int,
        area_w: int,
        length_w: float,
        contrast_val: float,
        conf: float,
    ):
        nonlocal defect_idx
        defect_idx += 1
        src_area = float(area_w) * (warp_to_src_scale ** 2)
        src_len = float(length_w) * warp_to_src_scale
        area_mm2 = round(src_area * (mpp ** 2), 3) if calibrated else None
        len_mm = round(src_len * mpp, 2) if calibrated else None

        # Severity from physical area or contrast + size
        if calibrated and area_mm2 is not None:
            sev = "high" if area_mm2 >= tol["max_defect_mm2"] else "medium" if area_mm2 >= tol["max_defect_mm2"] * 0.4 else "low"
        else:
            sev = "high" if src_area >= tol["max_defect_px2"] else "medium" if src_area >= tol["max_defect_px2"] * 0.4 else "low"

        defects.append(
            {
                "id": f"D{defect_idx}",
                "type": dtype,
                "severity": sev,
                "bbox_norm": {
                    "x": round(x / float(ww), 4),
                    "y": round(y / float(wh), 4),
                    "w": round(bw / float(ww), 4),
                    "h": round(bh / float(wh), 4),
                },
                "center_norm": {
                    "x": round((x + bw * 0.5) / float(ww), 4),
                    "y": round((y + bh * 0.5) / float(wh), 4),
                },
                "area_px": round(src_area, 1),
                "area_mm2": area_mm2,
                "length_px": round(src_len, 1),
                "length_mm": len_mm,
                "contrast": round(contrast_val, 1),
                "confidence": int(round(np.clip(conf, 50, 99))),
            }
        )

    # 3a. Linear defects: scratches (bright top-hat or subtle line) & cracks (dark black-hat fissure)
    for hat_img, is_dark in ((blackhat, True), (tophat, False)):
        vals = hat_img[valid_bool]
        if vals.size < 32:
            continue
        mu, sd = float(np.mean(vals)), float(np.std(vals))
        thr = max(20.0 if is_dark else 22.0, mu + 3.4 * sd)
        bin_m = ((hat_img >= thr) & valid_bool).astype(np.uint8)
        bin_m = cv2.morphologyEx(bin_m, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
        cnts, _ = cv2.findContours(bin_m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for cnt in cnts:
            area = float(cv2.contourArea(cnt))
            if area < 14.0 or area > (ww * wh * 0.12):
                continue
            rect = cv2.minAreaRect(cnt)
            rw, rh = rect[1]
            long_s, short_s = max(rw, rh), max(1.0, min(rw, rh))
            elong = long_s / short_s
            if elong >= 2.8 and long_s >= 14.0:
                bx, by, bw, bh = cv2.boundingRect(cnt)
                if occupied[by : by + bh, bx : bx + bw].mean() > 0.45:
                    continue
                roi_hat = hat_img[by : by + bh, bx : bx + bw]
                c_strength = float(roi_hat.max())
                dtype = "crack" if (is_dark and c_strength >= thr * 1.25) else "scratch"
                _add_defect(
                    dtype,
                    bx,
                    by,
                    bw,
                    bh,
                    int(round(area)),
                    long_s,
                    c_strength,
                    min(97.0, 64.0 + (c_strength - thr) * 0.6 + elong * 1.5),
                )
                cv2.rectangle(occupied, (bx, by), (bx + bw, by + bh), 1, -1)
                if len(defects) >= 24:
                    break

    # 3b. Compact dark pits / holes
    pit_vals = blackhat_pit[valid_bool]
    if pit_vals.size >= 32:
        p_mu, p_sd = float(np.mean(pit_vals)), float(np.std(pit_vals))
        p_thr = max(24.0, p_mu + 3.6 * p_sd)
        pit_bin = ((blackhat_pit >= p_thr) & valid_bool & (occupied == 0)).astype(np.uint8)
        pit_bin = cv2.morphologyEx(pit_bin, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
        cnts, _ = cv2.findContours(pit_bin, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for cnt in cnts:
            area = float(cv2.contourArea(cnt))
            if area < 10.0 or area > (ww * wh * 0.08):
                continue
            peri = float(cv2.arcLength(cnt, True)) or 1.0
            circ = 4.0 * math.pi * area / (peri * peri)
            bx, by, bw, bh = cv2.boundingRect(cnt)
            ar = max(bw, bh) / max(1.0, min(bw, bh))
            if ar < 2.6 and circ >= 0.35:
                c_strength = float(blackhat_pit[by : by + bh, bx : bx + bw].max())
                dark_min = float(gray_f[by : by + bh, bx : bx + bw].min())
                dtype = "hole" if (dark_min < 36.0 and c_strength > p_thr * 1.4) else "pit"
                _add_defect(
                    dtype,
                    bx,
                    by,
                    bw,
                    bh,
                    int(round(area)),
                    float(max(bw, bh)),
                    c_strength,
                    min(96.0, 62.0 + circ * 18.0 + (c_strength - p_thr) * 0.5),
                )
                cv2.rectangle(occupied, (bx, by), (bx + bw, by + bh), 1, -1)
                if len(defects) >= 32:
                    break

    # 3c. Stains / corrosion (broad CIE-LAB delta-E blotches)
    if non_glare_de.size >= 32:
        de_med = float(np.median(non_glare_de))
        de_mad = float(np.median(np.abs(non_glare_de - de_med)))
        de_thr = max(13.5, de_med + 3.6 * max(1.8, de_mad))
        stain_bin = ((delta_e >= de_thr) & valid_bool & (occupied == 0)).astype(np.uint8)
        stain_bin = cv2.morphologyEx(stain_bin, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
        stain_bin = cv2.morphologyEx(stain_bin, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
        cnts, _ = cv2.findContours(stain_bin, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for cnt in cnts:
            area = float(cv2.contourArea(cnt))
            if area < 55.0 or area > (ww * wh * 0.22):
                continue
            bx, by, bw, bh = cv2.boundingRect(cnt)
            mean_da = float(da[by : by + bh, bx : bx + bw].mean())
            mean_db = float(db[by : by + bh, bx : bx + bw].mean())
            max_de_blob = float(delta_e[by : by + bh, bx : bx + bw].max())
            dtype = "corrosion" if (mean_da > 5.0 or mean_db > 7.5) else "stain"
            _add_defect(
                dtype,
                bx,
                by,
                bw,
                bh,
                int(round(area)),
                float(math.hypot(bw, bh)),
                max_de_blob,
                min(95.0, 60.0 + (max_de_blob - de_thr) * 1.4),
            )
            cv2.rectangle(occupied, (bx, by), (bx + bw, by + bh), 1, -1)
            if len(defects) >= 40:
                break

    # 3d. Perimeter chips / burrs
    for anom in _detect_edge_anomalies(warped):
        _add_defect(
            anom["type"],
            anom["x"],
            anom["y"],
            anom["w"],
            anom["h"],
            anom["area_px"],
            anom["length_px"],
            anom["contrast"],
            min(92.0, 58.0 + anom["contrast"] * 0.4),
        )

    # 4. Tolerance-based Pass/Fail Verdict & Visual Surface Health Score
    high_count = sum(1 for d in defects if d["severity"] == "high")
    med_count = sum(1 for d in defects if d["severity"] == "medium")
    total_defect_px = sum(float(d["area_px"]) for d in defects)
    total_defect_mm2 = round(total_defect_px * (mpp ** 2), 3) if calibrated else None
    max_single_mm2 = max((float(d["area_mm2"]) for d in defects if d["area_mm2"] is not None), default=0.0) if calibrated else None
    max_single_px = max((float(d["area_px"]) for d in defects), default=0.0)

    checks: list[dict[str, Any]] = []
    # Check 1: Uniformity
    checks.append(
        {
            "name": "Surface Uniformity",
            "measured": f"{uniformity_pct:.1f}%",
            "limit": f">= {tol['min_uniformity_pct']:.0f}%",
            "passed": uniformity_pct >= tol["min_uniformity_pct"],
        }
    )
    # Check 2: Squareness
    checks.append(
        {
            "name": "Corner Squareness",
            "measured": f"±{squareness_err_deg:.1f}°",
            "limit": f"<= ±{tol['max_squareness_deg']:.1f}°",
            "passed": squareness_err_deg <= tol["max_squareness_deg"],
        }
    )
    # Check 3: Defect size
    if calibrated and max_single_mm2 is not None:
        checks.append(
            {
                "name": "Max Defect Area",
                "measured": f"{max_single_mm2:.2f} mm²",
                "limit": f"<= {tol['max_defect_mm2']:.2f} mm²",
                "passed": max_single_mm2 <= tol["max_defect_mm2"],
            }
        )
    else:
        checks.append(
            {
                "name": "Max Defect Area (px)",
                "measured": f"{max_single_px:.0f} px²",
                "limit": f"<= {tol['max_defect_px2']:.0f} px²",
                "passed": max_single_px <= tol["max_defect_px2"],
            }
        )
    # Check 4: Glare
    checks.append(
        {
            "name": "Specular Glare",
            "measured": f"{glare_pct:.1f}%",
            "limit": f"<= {tol['max_glare_pct']:.0f}%",
            "passed": glare_pct <= tol["max_glare_pct"],
        }
    )
    # Check 5: Target dimensions if user supplied both calibration + target dim
    if calibrated and tol["target_width_mm"] > 0 and tol["target_height_mm"] > 0:
        w_mm = avg_w_px * mpp
        h_mm = avg_h_px * mpp
        err_mm = max(abs(w_mm - tol["target_width_mm"]), abs(h_mm - tol["target_height_mm"]))
        checks.append(
            {
                "name": "Dimensional Tolerance",
                "measured": f"{w_mm:.1f} × {h_mm:.1f} mm",
                "limit": f"±{tol['dim_tol_mm']:.2f} mm",
                "passed": err_mm <= tol["dim_tol_mm"],
            }
        )

    all_passed = all(c["passed"] for c in checks) and high_count == 0
    verdict = "PASS" if all_passed else "FAIL"
    health_score = int(
        round(
            np.clip(
                0.55 * uniformity_pct
                + 0.45 * max(0.0, 100.0 - high_count * 22.0 - med_count * 9.0 - len(defects) * 2.5),
                0.0,
                100.0,
            )
        )
    )

    geometry: dict[str, Any] = {
        "calibrated": calibrated,
        "mm_per_px": round(mpp, 6) if calibrated else None,
        "width_px": round(avg_w_px, 1),
        "height_px": round(avg_h_px, 1),
        "area_px2": round(area_px2, 1),
        "diag1_px": round(diag1_px, 1),
        "diag2_px": round(diag2_px, 1),
        "diag_asym_pct": diag_asym_pct,
        "aspect_ratio": aspect_ratio,
        "corner_angles_deg": angles_deg,
        "squareness_err_deg": squareness_err_deg,
        "straightness_rmse_px": straightness_px,
        "width_mm": round(avg_w_px * mpp, 2) if calibrated else None,
        "height_mm": round(avg_h_px * mpp, 2) if calibrated else None,
        "area_mm2": round(area_px2 * (mpp ** 2), 2) if calibrated else None,
        "perimeter_mm": round(2.0 * (avg_w_px + avg_h_px) * mpp, 2) if calibrated else None,
        "diag1_mm": round(diag1_px * mpp, 2) if calibrated else None,
        "diag2_mm": round(diag2_px * mpp, 2) if calibrated else None,
        "straightness_rmse_mm": round(straightness_px * mpp, 3) if calibrated else None,
    }

    return {
        "engine": "OpenCV Visual Metrology & Surface Inspector",
        "geometry": geometry,
        "uniformity": {
            "uniformity_pct": uniformity_pct,
            "mean_delta_e": mean_de,
            "p90_delta_e": p90_de,
            "max_delta_e": max_de,
            "glare_pct": glare_pct,
            "dominant_hex": dominant_hex,
        },
        "defects": defects,
        "summary": {
            "verdict": verdict,
            "health_score": health_score,
            "total_defects": len(defects),
            "high_severity": high_count,
            "medium_severity": med_count,
            "total_defect_px2": round(total_defect_px, 1),
            "total_defect_mm2": total_defect_mm2,
        },
        "checks": checks,
    }
