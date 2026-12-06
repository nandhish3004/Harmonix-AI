"""
Automated CV benchmark & regression suite for HARMONIX-AR:
Tests real user webcam captures + synthetic ground-truth tilted/occluded/human scenes.
"""

import asyncio
import io
import os
import time
import cv2
import numpy as np
from PIL import Image
import main as m


class _DummyUpload:
    def __init__(self, data: bytes):
        self._data = data

    async def read(self) -> bytes:
        return self._data


def _run_case(rgb_or_pil, tw: int = 360, th: int = 380):
    if isinstance(rgb_or_pil, np.ndarray):
        pil = Image.fromarray(rgb_or_pil)
    else:
        pil = rgb_or_pil
    buf = io.BytesIO()
    pil.save(buf, format="JPEG", quality=90)
    t0 = time.time()
    res = asyncio.run(m.segment_plate(file=_DummyUpload(buf.getvalue()), target_width=tw, target_height=th))
    dt = (time.time() - t0) * 1000.0
    return res, dt


def _quad_iou(q1: np.ndarray, q2: np.ndarray, w: int = 360, h: int = 380) -> float:
    m1 = np.zeros((h, w), dtype=np.uint8)
    m2 = np.zeros((h, w), dtype=np.uint8)
    cv2.fillConvexPoly(m1, np.round(q1).astype(np.int32), 1)
    cv2.fillConvexPoly(m2, np.round(q2).astype(np.int32), 1)
    inter = float(np.logical_and(m1 > 0, m2 > 0).sum())
    union = float(np.logical_or(m1 > 0, m2 > 0).sum())
    return inter / max(1.0, union)


def make_synthetic_tilted_board(angle_deg: float = -30.0, board_color=(32, 42, 48)):
    w, h = 360, 380
    img = np.full((h, w, 3), 175, dtype=np.uint8)
    # Add wall corner gradient
    img[:, :140] = np.clip(img[:, :140].astype(np.int32) - 18, 0, 255).astype(np.uint8)
    # Draw human torso & head behind board
    cv2.rectangle(img, (20, 250), (310, 380), (170, 38, 32), -1)  # red shirt
    cv2.circle(img, (185, 115), 62, (150, 108, 86), -1)  # face
    cv2.ellipse(img, (185, 78), (66, 38), 0, 180, 360, (24, 22, 26), -1)  # hair

    # Draw tilted board/tablet
    cx, cy = 155.0, 185.0
    bw, bh = 165.0, 115.0
    rad = np.radians(angle_deg)
    c, s = np.cos(rad), np.sin(rad)
    local = np.array([[-bw / 2, -bh / 2], [bw / 2, -bh / 2], [bw / 2, bh / 2], [-bw / 2, bh / 2]], dtype=np.float32)
    rot = np.stack([local[:, 0] * c - local[:, 1] * s + cx, local[:, 0] * s + local[:, 1] * c + cy], axis=1)
    cv2.fillConvexPoly(img, np.round(rot).astype(np.int32), board_color)
    # Draw 2 occluding fingers
    cv2.line(img, (175, 225), (225, 175), (155, 112, 90), 12)
    cv2.line(img, (155, 240), (205, 195), (155, 112, 90), 11)
    return img, rot


def make_pure_human_negative():
    w, h = 360, 380
    img = np.full((h, w, 3), 172, dtype=np.uint8)
    cv2.rectangle(img, (40, 230), (320, 380), (175, 36, 30), -1)
    cv2.circle(img, (180, 130), 65, (155, 112, 90), -1)
    cv2.ellipse(img, (180, 88), (68, 42), 0, 180, 360, (22, 20, 24), -1)
    return img


def main():
    print("=== 1. Real User Webcam Test Cases ===")
    real_cases = [
        ("horiz_phone_wall", r"C:\Users\Nandheesaprasad\.gemini\antigravity\brain\3ee6dc37-3eb0-4505-abde-dfd953c50ac5\.user_uploaded\media_1796405354271_0cb8e0d1.jpg", (0.13, 0.0, 0.94, 0.84)),
        ("vert_phone_island", r"C:\Users\Nandheesaprasad\.gemini\antigravity\brain\3ee6dc37-3eb0-4505-abde-dfd953c50ac5\.user_uploaded\media_1796407131708_d1e7f764.jpg", (0.02, 0.0, 0.92, 0.88)),
        ("tilted_tablet_human", r"C:\Users\Nandheesaprasad\.gemini\antigravity\brain\3ee6dc37-3eb0-4505-abde-dfd953c50ac5\.user_uploaded\media_1796533916925_4df22185.jpg", (0.0, 0.0, 0.56, 0.65)),
        ("horiz_phone_hair", r"C:\Users\Nandheesaprasad\.gemini\antigravity\brain\3ee6dc37-3eb0-4505-abde-dfd953c50ac5\.user_uploaded\media_1796409365033_2784e91c.jpg", (0.02, 0.08, 0.92, 0.72)),
    ]
    for name, path, (x0, y0, x1, y1) in real_cases:
        if not os.path.exists(path):
            continue
        img = Image.open(path).convert("RGB")
        w, h = img.size
        crop = img.crop((int(w * x0), int(h * y0), int(w * x1), int(h * y1)))
        res, dt = _run_case(crop)
        pts = [(round(p["x"] / 3.6, 1), round(p["y"] / 3.8, 1)) for p in res.get("corners", [])]
        print(f"{name:20s} | {dt:6.1f}ms | lock={str(res.get('can_lock')):5s} | conf={res.get('confidence')} | {res.get('model')} | pts={pts}")

    print("\n=== 2. Synthetic Ground-Truth & Negative Test Cases ===")
    syn_img, gt_quad = make_synthetic_tilted_board(-28.0)
    res_syn, dt_syn = _run_case(syn_img)
    pred_q = np.array([[p["x"], p["y"]] for p in res_syn["corners"]], dtype=np.float32)
    iou = _quad_iou(pred_q, gt_quad)
    print(f"tilted_dark_tablet   | {dt_syn:6.1f}ms | lock={str(res_syn.get('can_lock')):5s} | conf={res_syn.get('confidence')} | IoU={iou:.3f} | {res_syn.get('model')}")

    hum_img = make_pure_human_negative()
    res_hum, dt_hum = _run_case(hum_img)
    print(f"pure_human_negative  | {dt_hum:6.1f}ms | lock={str(res_hum.get('can_lock')):5s} | conf={res_hum.get('confidence')} | reason={res_hum.get('reasoning')}")


if __name__ == "__main__":
    main()
