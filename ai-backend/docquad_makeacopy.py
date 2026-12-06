"""
Port of egdels/makeacopy (Apache-2.0) Document/Workpiece Quad Detection:
1. DocQuadNet-256 (MobileNetV3 + FPN, NCNN inference) with 256x256 letterbox
2. DocQuadPostprocessor: 5x5 quadratic subpixel peak refinement + mask-to-quad + path selector
3. EdgeSnapCornerRefiner: High-res Sobel normal-ray edge snapping + robust TLS line intersection
"""

from __future__ import annotations

import os
from typing import Optional

import cv2
import numpy as np

_NCNN_NET = None


def get_docquad_ncnn():
    global _NCNN_NET
    if _NCNN_NET is None:
        try:
            import ncnn

            w_dir = os.path.join(os.path.dirname(__file__), "weights")
            param_path = os.path.join(w_dir, "docquadnet256_trained_opset17.ncnn.param")
            bin_path = os.path.join(w_dir, "docquadnet256_trained_opset17.ncnn.bin")
            if os.path.exists(param_path) and os.path.exists(bin_path):
                net = ncnn.Net()
                net.opt.use_vulkan_compute = False
                net.load_param(param_path)
                net.load_model(bin_path)
                _NCNN_NET = net
            else:
                _NCNN_NET = False
        except Exception:
            _NCNN_NET = False
    return _NCNN_NET if _NCNN_NET is not False else None


def _sigmoid(x: np.ndarray) -> np.ndarray:
    x_clip = np.clip(x, -40.0, 40.0)
    return 1.0 / (1.0 + np.exp(-x_clip))


def _refine_5x5_quadratic(hm: np.ndarray) -> tuple[float, float]:
    """5x5 weighted centroid + 1D parabolic subpixel fit around argmax in 64x64 heatmap."""
    h, w = hm.shape
    flat_idx = int(np.argmax(hm))
    py, px = divmod(flat_idx, w)

    y0 = max(0, py - 2)
    y1 = min(h, py + 3)
    x0 = max(0, px - 2)
    x1 = min(w, px + 3)
    patch = hm[y0:y1, x0:x1].astype(np.float64)
    weights = np.maximum(0.0, patch - float(patch.min()) + 1e-6)
    w_sum = float(weights.sum())
    if w_sum <= 1e-9:
        return float(px) + 0.5, float(py) + 0.5

    yy, xx = np.mgrid[y0:y1, x0:x1]
    cx = float((xx * weights).sum() / w_sum)
    cy = float((yy * weights).sum() / w_sum)

    # 1D parabolic refinement when strictly inside bounds
    if 1 <= px < w - 1:
        denom_x = float(hm[py, px - 1]) - 2.0 * float(hm[py, px]) + float(hm[py, px + 1])
        if denom_x < -1e-6:
            dx = 0.5 * (float(hm[py, px - 1]) - float(hm[py, px + 1])) / denom_x
            if abs(dx) <= 0.75:
                cx = 0.5 * cx + 0.5 * (px + dx)
    if 1 <= py < h - 1:
        denom_y = float(hm[py - 1, px]) - 2.0 * float(hm[py, px]) + float(hm[py + 1, px])
        if denom_y < -1e-6:
            dy = 0.5 * (float(hm[py - 1, px]) - float(hm[py + 1, px])) / denom_y
            if abs(dy) <= 0.75:
                cy = 0.5 * cy + 0.5 * (py + dy)

    return cx + 0.5, cy + 0.5


def _order_quad_cw(pts: np.ndarray) -> np.ndarray:
    pts = np.asarray(pts, dtype=np.float32).reshape(4, 2)
    s = pts.sum(axis=1)
    d = np.diff(pts, axis=1).ravel()
    tl = pts[int(np.argmin(s))]
    br = pts[int(np.argmax(s))]
    tr = pts[int(np.argmin(d))]
    bl = pts[int(np.argmax(d))]
    return np.stack([tl, tr, br, bl], axis=0).astype(np.float32)


def _is_convex_quad(q: np.ndarray) -> bool:
    if q.shape != (4, 2) or not np.all(np.isfinite(q)):
        return False
    signs = []
    for i in range(4):
        p0 = q[i]
        p1 = q[(i + 1) % 4]
        p2 = q[(i + 2) % 4]
        cross = (p1[0] - p0[0]) * (p2[1] - p1[1]) - (p1[1] - p0[1]) * (p2[0] - p1[0])
        signs.append(cross)
    return all(s > 1e-3 for s in signs) or all(s < -1e-3 for s in signs)


def _quad_from_mask64(mask_logits: np.ndarray) -> Optional[np.ndarray]:
    """Extract 4-corner quad in 256-space from 64x64 mask_logits."""
    prob = _sigmoid(mask_logits)
    mask = (prob > 0.5).astype(np.uint8)
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    if num_labels <= 1:
        return None
    areas = stats[1:, cv2.CC_STAT_AREA]
    best_id = int(np.argmax(areas)) + 1
    if int(areas[best_id - 1]) < 24:
        return None

    comp = (labels == best_id).astype(np.uint8) * 255
    contours, _ = cv2.findContours(comp, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return None
    cnt = max(contours, key=cv2.contourArea)
    hull = cv2.convexHull(cnt)
    peri = cv2.arcLength(hull, True)
    approx = cv2.approxPolyDP(hull, 0.03 * peri, True)
    if len(approx) == 4:
        q64 = approx.reshape(4, 2).astype(np.float32)
    else:
        rect = cv2.minAreaRect(hull)
        q64 = cv2.boxPoints(rect).astype(np.float32)

    q256 = (q64 + 0.5) * 4.0
    return _order_quad_cw(q256)


def _corner_mask_iou(quad256: np.ndarray, mask_bin64: np.ndarray) -> float:
    q64 = np.round(quad256 / 4.0).astype(np.int32)
    poly_mask = np.zeros((64, 64), dtype=np.uint8)
    cv2.fillConvexPoly(poly_mask, q64, 1)
    inter = float(np.logical_and(poly_mask > 0, mask_bin64 > 0).sum())
    union = float(np.logical_or(poly_mask > 0, mask_bin64 > 0).sum())
    return inter / max(1.0, union)


def _fit_line_tls(pts: np.ndarray, weights: Optional[np.ndarray] = None) -> Optional[tuple[float, float, float]]:
    """Weighted Total-Least-Squares line fit ax + by + c = 0 (a^2 + b^2 = 1)."""
    if len(pts) < 4:
        return None
    if weights is None:
        w = np.ones(len(pts), dtype=np.float64)
    else:
        w = np.asarray(weights, dtype=np.float64)
    w_sum = float(w.sum())
    if w_sum <= 1e-9:
        return None
    mx = float((pts[:, 0] * w).sum() / w_sum)
    my = float((pts[:, 1] * w).sum() / w_sum)
    dx = pts[:, 0] - mx
    dy = pts[:, 1] - my
    sxx = float((w * dx * dx).sum())
    syy = float((w * dy * dy).sum())
    sxy = float((w * dx * dy).sum())
    cov = np.array([[sxx, sxy], [sxy, syy]], dtype=np.float64)
    eigvals, eigvecs = np.linalg.eigh(cov)
    # Normal is eigenvector of smallest eigenvalue
    nx, ny = eigvecs[0, 0], eigvecs[1, 0]
    c = -(nx * mx + ny * my)
    return float(nx), float(ny), float(c)


def edge_snap_refine_quad(
    rgb_img: np.ndarray,
    quad_px: np.ndarray,
    skin_mask: Optional[np.ndarray] = None,
) -> np.ndarray:
    """
    Port of egdels/makeacopy EdgeSnapCornerRefiner:
    Snaps the 4 quad edges in high-res image space onto the nearest strong Sobel gradient peaks,
    fits robust TLS lines with 1 outlier-reweighting pass, and intersects adjacent lines.
    """
    h, w = rgb_img.shape[:2]
    max_edge = max(h, w)
    work_scale = min(1.0, 960.0 / float(max(1, max_edge)))
    ww = max(64, int(round(w * work_scale)))
    wh = max(64, int(round(h * work_scale)))

    work_rgb = cv2.resize(rgb_img, (ww, wh), interpolation=cv2.INTER_AREA) if work_scale < 1.0 else rgb_img
    gray = cv2.cvtColor(work_rgb, cv2.COLOR_RGB2GRAY)
    gray = cv2.GaussianBlur(gray, (3, 3), 0.7)
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    grad_mag = cv2.magnitude(gx, gy)
    # Saturate extreme internal edges (e.g. camera island / stickers / glare) so outer edges aren't drowned out
    grad_cap = max(60.0, float(np.percentile(grad_mag, 94)))
    grad_mag = np.minimum(grad_mag, grad_cap)

    if skin_mask is not None:
        sk = cv2.resize(skin_mask.astype(np.float32), (ww, wh), interpolation=cv2.INTER_NEAREST) > 0.35
    else:
        sk = None

    q_work = _order_quad_cw(quad_px).astype(np.float64) * work_scale
    diag = float(np.hypot(ww, wh))
    search_r = max(8, int(round(diag * 0.040)))
    min_grad = max(20.0, float(np.percentile(grad_mag, 60)))
    max_shift = diag * 0.055

    orig_lines = []
    fitted_lines = []
    for side in range(4):
        pA = q_work[side]
        pB = q_work[(side + 1) % 4]
        dx = pB[0] - pA[0]
        dy = pB[1] - pA[1]
        slen = float(np.hypot(dx, dy)) or 1.0
        # Unit normal
        nx = -dy / slen
        ny = dx / slen
        orig_c = -(nx * pA[0] + ny * pA[1])
        orig_lines.append((nx, ny, orig_c))

        pts_found = []
        for s in range(48):
            t = 0.10 + (s / 47.0) * 0.80
            bx = pA[0] + dx * t
            by = pA[1] + dy * t

            # Scan along normal [-search_r, +search_r]
            mags = np.zeros(2 * search_r + 1, dtype=np.float64)
            for idx_d, d in enumerate(range(-search_r, search_r + 1)):
                sx = int(round(bx + nx * d))
                sy = int(round(by + ny * d))
                if 1 <= sx < ww - 1 and 1 <= sy < wh - 1:
                    if sk is not None and sk[sy, sx]:
                        continue
                    mags[idx_d] = float(grad_mag[sy, sx])

            max_m = float(mags.max())
            if max_m < min_grad:
                continue

            # Prefer nearest local maximum to d=0 that reaches >= 50% of max_m
            best_idx = int(np.argmax(mags))
            best_dist = abs(best_idx - search_r)
            for idx_d in range(1, len(mags) - 1):
                if mags[idx_d] >= max(min_grad, 0.50 * max_m):
                    if mags[idx_d] >= mags[idx_d - 1] and mags[idx_d] >= mags[idx_d + 1]:
                        dist0 = abs(idx_d - search_r)
                        if dist0 < best_dist:
                            best_dist = dist0
                            best_idx = idx_d

            d_sub = float(best_idx - search_r)
            if 0 < best_idx < len(mags) - 1:
                denom = mags[best_idx - 1] - 2.0 * mags[best_idx] + mags[best_idx + 1]
                if denom < -1e-6:
                    shift = 0.5 * (mags[best_idx - 1] - mags[best_idx + 1]) / denom
                    if abs(shift) <= 0.6:
                        d_sub += shift
            pts_found.append([bx + nx * d_sub, by + ny * d_sub])

        if len(pts_found) < 20:
            fitted_lines.append(orig_lines[-1])
            continue

        pts_arr = np.asarray(pts_found, dtype=np.float64)
        line1 = _fit_line_tls(pts_arr)
        if line1 is None:
            fitted_lines.append(orig_lines[-1])
            continue
        la, lb, lc = line1
        res1 = np.abs(la * pts_arr[:, 0] + lb * pts_arr[:, 1] + lc)
        med1 = float(np.median(res1))
        if med1 > 4.8:
            # 1 outlier-reweighting pass
            w2 = 1.0 / (1.0 + (res1 / max(1.0, med1)) ** 2)
            line2 = _fit_line_tls(pts_arr, w2)
            if line2 is None:
                fitted_lines.append(orig_lines[-1])
                continue
            la, lb, lc = line2
            res2 = np.abs(la * pts_arr[:, 0] + lb * pts_arr[:, 1] + lc)
            if float(np.median(res2)) > 4.8:
                fitted_lines.append(orig_lines[-1])
                continue
        fitted_lines.append((la, lb, lc))

    # Intersect adjacent lines
    refined = []
    for i in range(4):
        a1, b1, c1 = fitted_lines[(i + 3) % 4]
        a2, b2, c2 = fitted_lines[i]
        det = a1 * b2 - a2 * b1
        if abs(det) < 0.15:
            return quad_px
        ix = (b1 * c2 - b2 * c1) / det
        iy = (c1 * a2 - c2 * a1) / det
        if float(np.hypot(ix - q_work[i, 0], iy - q_work[i, 1])) > max_shift:
            refined.append(q_work[i])
        else:
            refined.append([np.clip(ix, 0, ww - 1), np.clip(iy, 0, wh - 1)])

    ref_arr = np.asarray(refined, dtype=np.float32) / work_scale
    if not _is_convex_quad(ref_arr):
        return quad_px

    # Wall-strip inward trim in work_rgb space: if an outer strip matches background/wall (far from core color),
    # snap that side inward onto the strongest Sobel edge bordering the core object color.
    q_trim = _order_quad_cw(ref_arr).astype(np.float64) * work_scale
    q_cx, q_cy = float(q_trim[:, 0].mean()), float(q_trim[:, 1].mean())
    core_cols = []
    for u in (0.38, 0.5, 0.62):
        for v in (0.38, 0.5, 0.62):
            px = int(np.clip((1 - u) * (1 - v) * q_trim[0, 0] + u * (1 - v) * q_trim[1, 0] + u * v * q_trim[2, 0] + (1 - u) * v * q_trim[3, 0], 0, ww - 1))
            py = int(np.clip((1 - u) * (1 - v) * q_trim[0, 1] + u * (1 - v) * q_trim[1, 1] + u * v * q_trim[2, 1] + (1 - u) * v * q_trim[3, 1], 0, wh - 1))
            core_cols.append(work_rgb[py, px].astype(np.float64))
    core_rgb = np.median(np.asarray(core_cols), axis=0)

    for side in range(4):
        pA = q_trim[side]
        pB = q_trim[(side + 1) % 4]
        dx, dy = pB[0] - pA[0], pB[1] - pA[1]
        slen = float(np.hypot(dx, dy)) or 1.0
        inx, iny = -dy / slen, dx / slen
        mid_x, mid_y = 0.5 * (pA[0] + pB[0]), 0.5 * (pA[1] + pB[1])
        if (q_cx - mid_x) * inx + (q_cy - mid_y) * iny < 0:
            inx, iny = -inx, -iny
        opp_mid = 0.5 * (q_trim[(side + 2) % 4] + q_trim[(side + 3) % 4])
        span = float(np.hypot(opp_mid[0] - mid_x, opp_mid[1] - mid_y))
        max_trim = min(int(round(diag * 0.08)), int(span * 0.22))
        if max_trim < 6:
            continue
        init_off = 0
        for s in range(9):
            t = 0.18 + (s / 8.0) * 0.64
            ix = int(np.clip(round(pA[0] + dx * t + inx * 3.0), 0, ww - 1))
            iy = int(np.clip(round(pA[1] + dy * t + iny * 3.0), 0, wh - 1))
            if float(np.abs(work_rgb[iy, ix].astype(np.float64) - core_rgb).sum()) >= 75.0:
                init_off += 1
        if init_off < 5:
            continue
        best_d, best_e = 0, 0.0
        for d in range(4, max_trim + 1, 2):
            on_core = 0
            e_sum = 0.0
            for s in range(9):
                t = 0.18 + (s / 8.0) * 0.64
                sx = pA[0] + dx * t + inx * d
                sy = pA[1] + dy * t + iny * d
                ix = int(np.clip(round(sx + inx * 3.0), 0, ww - 1))
                iy = int(np.clip(round(sy + iny * 3.0), 0, wh - 1))
                if float(np.abs(work_rgb[iy, ix].astype(np.float64) - core_rgb).sum()) < 70.0:
                    on_core += 1
                gx_i = int(np.clip(round(sx), 1, ww - 2))
                gy_i = int(np.clip(round(sy), 1, wh - 2))
                e_sum += float(grad_mag[gy_i - 1 : gy_i + 2, gx_i - 1 : gx_i + 2].max())
            avg_e = e_sum / 9.0
            if on_core >= 6 and avg_e >= min_grad * 0.75 and avg_e > best_e:
                best_e = avg_e
                best_d = d
        if best_d >= 4:
            pA[0] = np.clip(pA[0] + inx * best_d, 0, ww - 1)
            pA[1] = np.clip(pA[1] + iny * best_d, 0, wh - 1)
            pB[0] = np.clip(pB[0] + inx * best_d, 0, ww - 1)
            pB[1] = np.clip(pB[1] + iny * best_d, 0, wh - 1)

    trimmed = (q_trim / work_scale).astype(np.float32)
    return _order_quad_cw(trimmed) if _is_convex_quad(trimmed) else _order_quad_cw(ref_arr)


def predict_docquad_makeacopy(
    rgb_img: np.ndarray,
    target_w: int,
    target_h: int,
    skin_mask: Optional[np.ndarray] = None,
) -> Optional[dict]:
    """
    Runs egdels/makeacopy DocQuadNet256 (NCNN) + 5x5 quadratic peak refinement +
    mask-to-quad + path selection + EdgeSnapCornerRefiner.
    """
    net = get_docquad_ncnn()
    if net is None:
        return None

    import ncnn

    ih, iw = rgb_img.shape[:2]
    scale = min(256.0 / float(iw), 256.0 / float(ih))
    nw = int(round(iw * scale))
    nh = int(round(ih * scale))
    ox = (256.0 - nw) / 2.0
    oy = (256.0 - nh) / 2.0

    canvas = np.zeros((256, 256, 3), dtype=np.uint8)
    resized = cv2.resize(rgb_img, (nw, nh), interpolation=cv2.INTER_LINEAR)
    x0_i, y0_i = int(round(ox)), int(round(oy))
    x0_i = max(0, min(256 - nw, x0_i))
    y0_i = max(0, min(256 - nh, y0_i))
    canvas[y0_i : y0_i + nh, x0_i : x0_i + nw] = resized

    mat_in = ncnn.Mat.from_pixels(canvas, ncnn.Mat.PixelType.PIXEL_RGB, 256, 256)
    mat_in.substract_mean_normalize([0.0, 0.0, 0.0], [1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0])
    ex = net.create_extractor()
    ex.input("in0", mat_in)
    ret0, out0 = ex.extract("out0")
    ret1, out1 = ex.extract("out1")
    if ret0 != 0 or ret1 != 0:
        return None

    hm = np.array(out0)  # (4, 64, 64)
    ml = np.array(out1)[0]  # (64, 64)

    # 1. Heatmap corners with 5x5 quadratic subpixel refinement
    hm_pts_256 = []
    min_peak_prob = 1.0
    for c in range(4):
        cx64, cy64 = _refine_5x5_quadratic(hm[c])
        hm_pts_256.append([cx64 * 4.0, cy64 * 4.0])
        min_peak_prob = min(min_peak_prob, float(_sigmoid(np.array([hm[c].max()]))[0]))
    q_corners_256 = _order_quad_cw(np.asarray(hm_pts_256, dtype=np.float32))

    # 2. Mask quad
    q_mask_256 = _quad_from_mask64(ml)
    mask_bin64 = (_sigmoid(ml) > 0.5).astype(np.uint8)

    # 3. Choose cleaner path via convexity + mask IoU
    candidates_256: list[tuple[str, np.ndarray, float]] = []
    if _is_convex_quad(q_corners_256):
        iou_c = _corner_mask_iou(q_corners_256, mask_bin64)
        candidates_256.append(("docquad_corners", q_corners_256, iou_c + 0.15 * min_peak_prob))
    if q_mask_256 is not None and _is_convex_quad(q_mask_256):
        iou_m = _corner_mask_iou(q_mask_256, mask_bin64)
        candidates_256.append(("docquad_mask", q_mask_256, iou_m))

    if not candidates_256:
        return None

    candidates_256.sort(key=lambda item: item[2], reverse=True)
    chosen_src, chosen_256, _ = candidates_256[0]

    # Map from 256-letterbox back to original image pixels
    chosen_orig = chosen_256.copy()
    chosen_orig[:, 0] = np.clip((chosen_orig[:, 0] - x0_i) / scale, 0.0, float(iw - 1))
    chosen_orig[:, 1] = np.clip((chosen_orig[:, 1] - y0_i) / scale, 0.0, float(ih - 1))

    # 4. EdgeSnapCornerRefiner in high-res image space
    snapped_orig = edge_snap_refine_quad(rgb_img, chosen_orig, skin_mask=skin_mask)

    # Map to target_w x target_h
    sx = float(target_w) / float(max(1, iw))
    sy = float(target_h) / float(max(1, ih))
    snapped_target = snapped_orig.copy()
    snapped_target[:, 0] = np.clip(snapped_target[:, 0] * sx, 0.0, float(target_w))
    snapped_target[:, 1] = np.clip(snapped_target[:, 1] * sy, 0.0, float(target_h))

    return {
        "quad": _order_quad_cw(snapped_target),
        "source": f"makeacopy_{chosen_src}",
        "min_peak_prob": min_peak_prob,
    }


def detect_hough_orthogonal_quad(
    rgb_img: np.ndarray,
    target_w: int,
    target_h: int,
    human_mask: Optional[np.ndarray] = None,
) -> Optional[np.ndarray]:
    """
    Oriented Hough-Line Orthogonal Quad Detector:
    Detects 4 straight board/tablet edges at ANY tilt angle (-45..+45 deg), even when
    fingers break contours or dark boards sit in front of a person.
    """
    ih, iw = rgb_img.shape[:2]
    scale = min(1.0, 320.0 / float(max(1, max(iw, ih))))
    ww = max(64, int(round(iw * scale)))
    wh = max(64, int(round(ih * scale)))
    small = cv2.resize(rgb_img, (ww, wh), interpolation=cv2.INTER_AREA)

    gray = cv2.cvtColor(small, cv2.COLOR_RGB2GRAY)
    blur = cv2.GaussianBlur(gray, (5, 5), 1.0)
    med = float(np.median(blur))
    low = max(12, int(0.45 * med))
    high = min(240, max(45, int(1.35 * med)))
    edges = cv2.Canny(blur, low, high, apertureSize=3, L2gradient=True)

    if human_mask is not None:
        hm = cv2.resize(human_mask.astype(np.float32), (ww, wh), interpolation=cv2.INTER_NEAREST) > 0.45
        edges[hm] = 0

    # Zero out outer 3px border so frame borders don't create false lines
    edges[:3, :] = 0
    edges[-3:, :] = 0
    edges[:, :3] = 0
    edges[:, -3:] = 0

    min_len = max(18, int(round(0.11 * min(ww, wh))))
    max_gap = max(6, int(round(0.045 * min(ww, wh))))
    segs = cv2.HoughLinesP(edges, 1, np.pi / 180.0, threshold=24, minLineLength=min_len, maxLineGap=max_gap)
    if segs is None or len(segs) < 4:
        return None

    # Compute angle [0, 180) and length for each segment
    items = []
    hist = np.zeros(36, dtype=np.float64)
    for s in segs.reshape(-1, 4):
        x1, y1, x2, y2 = float(s[0]), float(s[1]), float(s[2]), float(s[3])
        ln = float(np.hypot(x2 - x1, y2 - y1))
        if ln < min_len:
            continue
        ang = (np.degrees(np.arctan2(y2 - y1, x2 - x1))) % 180.0
        b = int(ang // 5.0) % 36
        hist[b] += ln
        items.append((x1, y1, x2, y2, ang, ln))

    if len(items) < 4 or float(hist.max()) <= 0:
        return None

    dom_bin = int(np.argmax(hist))
    theta0 = dom_bin * 5.0 + 2.5
    theta1 = (theta0 + 90.0) % 180.0

    def ang_diff(a: float, b: float) -> float:
        d = abs(a - b) % 180.0
        return min(d, 180.0 - d)

    fam_a = [it for it in items if ang_diff(it[4], theta0) <= 14.0]
    fam_b = [it for it in items if ang_diff(it[4], theta1) <= 14.0]
    if len(fam_a) < 2 or len(fam_b) < 2:
        return None

    def two_outer_lines(fam: list, ref_ang: float) -> Optional[tuple[tuple[float, float, float], tuple[float, float, float]]]:
        rad = np.radians(ref_ang)
        nx, ny = -np.sin(rad), np.cos(rad)
        projs = []
        for x1, y1, x2, y2, _, ln in fam:
            mx, my = 0.5 * (x1 + x2), 0.5 * (y1 + y2)
            rho = mx * nx + my * ny
            projs.append((rho, x1, y1, x2, y2, ln))
        projs.sort(key=lambda t: t[0])
        min_rho, max_rho = projs[0][0], projs[-1][0]
        if max_rho - min_rho < 0.16 * min(ww, wh):
            return None
        band = max(5.0, 0.08 * (max_rho - min_rho))
        pts_low, w_low = [], []
        pts_high, w_high = [], []
        for rho, x1, y1, x2, y2, ln in projs:
            if rho <= min_rho + band:
                pts_low.extend([[x1, y1], [0.5 * (x1 + x2), 0.5 * (y1 + y2)], [x2, y2]])
                w_low.extend([ln, ln, ln])
            elif rho >= max_rho - band:
                pts_high.extend([[x1, y1], [0.5 * (x1 + x2), 0.5 * (y1 + y2)], [x2, y2]])
                w_high.extend([ln, ln, ln])
        if len(pts_low) < 3 or len(pts_high) < 3:
            return None
        # _fit_line_tls requires >= 4 points
        if len(pts_low) == 3:
            pts_low.append([0.25 * pts_low[0][0] + 0.75 * pts_low[2][0], 0.25 * pts_low[0][1] + 0.75 * pts_low[2][1]])
            w_low.append(w_low[0])
        if len(pts_high) == 3:
            pts_high.append([0.25 * pts_high[0][0] + 0.75 * pts_high[2][0], 0.25 * pts_high[0][1] + 0.75 * pts_high[2][1]])
            w_high.append(w_high[0])
        l1 = _fit_line_tls(np.asarray(pts_low, dtype=np.float64), np.asarray(w_low, dtype=np.float64))
        l2 = _fit_line_tls(np.asarray(pts_high, dtype=np.float64), np.asarray(w_high, dtype=np.float64))
        if l1 is None or l2 is None:
            return None
        return l1, l2

    pair_a = two_outer_lines(fam_a, theta0)
    pair_b = two_outer_lines(fam_b, theta1)
    if pair_a is None or pair_b is None:
        return None

    la1, la2 = pair_a
    lb1, lb2 = pair_b
    corners_w = []
    for la in (la1, la2):
        for lb in (lb1, lb2):
            det = la[0] * lb[1] - lb[0] * la[1]
            if abs(det) < 0.15:
                return None
            ix = (la[1] * lb[2] - lb[1] * la[2]) / det
            iy = (la[2] * lb[0] - lb[2] * la[0]) / det
            if ix < -0.1 * ww or ix > 1.1 * ww or iy < -0.1 * wh or iy > 1.1 * wh:
                return None
            corners_w.append([np.clip(ix, 0, ww - 1), np.clip(iy, 0, wh - 1)])

    q_orig = _order_quad_cw(np.asarray(corners_w, dtype=np.float32) / scale)
    if not _is_convex_quad(q_orig):
        return None

    q_ref = edge_snap_refine_quad(rgb_img, q_orig, skin_mask=human_mask)
    sx = float(target_w) / float(max(1, iw))
    sy = float(target_h) / float(max(1, ih))
    q_ref[:, 0] = np.clip(q_ref[:, 0] * sx, 0.0, float(target_w))
    q_ref[:, 1] = np.clip(q_ref[:, 1] * sy, 0.0, float(target_h))
    return _order_quad_cw(q_ref)
