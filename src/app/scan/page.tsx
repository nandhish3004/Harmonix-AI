"use client";

import React, { useRef, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Lock,
  RefreshCw,
  ArrowRight,
  ArrowLeft,
  Sparkles,
  Upload,
  Eye,
  Video,
  X,
  Cpu,
  FlipHorizontal2,
  SwitchCamera,
  Flashlight,
  SlidersHorizontal,
  Check,
} from "lucide-react";
import { ChamferedCard } from "@/components/ui/ChamferedCard";
import { HudButton } from "@/components/ui/HudButton";
import { HudBadge } from "@/components/ui/HudBadge";
import { useBoundaryDetection } from "@/hooks/useBoundaryDetection";
import { detectBoardHF, segmentPlateBackend } from "@/utils/aiClient";
import { preloadVisionModels, onHfProgress } from "@/utils/browserHf";
import { TestGuide } from "@/components/guide/TestGuide";
import { speak } from "@/utils/voice";
import { getUiCopy } from "@/utils/i18n";
import {
  computeHomography,
  applyHomography,
  computeScaleCalibration,
  computeQuadGeometry,
  REFERENCE_PRESETS,
  ReferencePresetId,
} from "@/utils/visualInspection";

export default function WorkpieceScanPage() {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const edgeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const {
    polygonCoords,
    isLocked,
    isAutoTracking,
    cameraActive,
    cameraError,
    edgeConfidence,
    sharpnessScore,
    aspectRatio,
    areaPx2,
    uploadedImageUrl,
    isMirrored,
    setMirrored,
    torchSupported,
    isTorchOn,
    switchCamera,
    toggleTorch,
    startVideoTracking,
    setAutoTracking,
    detectOnce,
    detectInRoi,
    setCornersFromAi,
    getLatestCorners,
    processImageFile,
    clearUploadedImage,
    lockBoundary,
    unlockBoundary,
    updateCornerPoint,
    resetDefaultBoundary,
  } = useBoundaryDetection();

  const [activePinIndex, setActivePinIndex] = useState<number | null>(null);
  const [showEdgeOverlay, setShowEdgeOverlay] = useState<boolean>(true);
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [isAiRunning, setIsAiRunning] = useState<boolean>(false);
  const [guideOpen, setGuideOpen] = useState<boolean>(false);
  const [aiEngine, setAiEngine] = useState<string>("On-device CV");
  const [aiConfirmed, setAiConfirmed] = useState<boolean>(false);
  const [calLengthMm, setCalLengthMm] = useState<string>("");
  const [calWidthMm, setCalWidthMm] = useState<string>("");
  const [refPresetId, setRefPresetId] = useState<ReferencePresetId>("uncalibrated");
  const [onnxProgress, setOnnxProgress] = useState<{ pct: number | null; label?: string }>({ pct: null });
  const [showCalibration, setShowCalibration] = useState<boolean>(false);
  const [reviewThumbUrl, setReviewThumbUrl] = useState<string | null>(null);
  const [autoCapturePct, setAutoCapturePct] = useState<number>(0);
  const [captureFlash, setCaptureFlash] = useState<boolean>(false);
  const [enhanceCrop, setEnhanceCrop] = useState<boolean>(true);
  const autoDetectedRef = useRef<boolean>(false);
  const previewImgRef = useRef<HTMLImageElement | null>(null);
  const isMirroredRef = useRef<boolean>(isMirrored);
  useEffect(() => {
    isMirroredRef.current = isMirrored;
  }, [isMirrored]);

  const triggerCaptureFeedback = () => {
    setCaptureFlash(true);
    setTimeout(() => setCaptureFlash(false), 240);
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(18);
    }
  };

  /** Bilinear perspective-warp of P1–P4 quad into a crisp rectangular preview (Adobe Scan style). */
  const saveThumbnail = (
    cw: number,
    ch: number,
    crispOverride?: boolean,
    coordsOverride?: { x: number; y: number }[]
  ) => {
    try {
      const applyCrisp = crispOverride ?? enhanceCrop;
      const activePoly = coordsOverride ?? polygonCoords;
      const mirroredNow = isMirroredRef.current;
      let src: CanvasImageSource | null = null;
      let sw = 0;
      let sh = 0;
      if (uploadedImageUrl && previewImgRef.current && previewImgRef.current.naturalWidth > 0) {
        src = previewImgRef.current;
        sw = previewImgRef.current.naturalWidth;
        sh = previewImgRef.current.naturalHeight;
      } else if (videoRef.current && videoRef.current.readyState >= 2) {
        src = videoRef.current;
        sw = videoRef.current.videoWidth;
        sh = videoRef.current.videoHeight;
      }
      if (!src || sw === 0 || sh === 0 || activePoly.length !== 4) return;

      const srcRatio = sw / sh;
      const dstRatio = cw / ch;
      let cropX = 0;
      let cropY = 0;
      let cropW = sw;
      let cropH = sh;
      if (srcRatio > dstRatio) {
        cropW = sh * dstRatio;
        cropX = (sw - cropW) / 2;
      } else {
        cropH = sw / dstRatio;
        cropY = (sh - cropH) / 2;
      }

      // Draw normalized viewport frame onto an offscreen canvas first so homography sampling is 1:1
      const vW = Math.max(120, Math.round(cw));
      const vH = Math.max(120, Math.round(ch));
      const viewCanvas = document.createElement("canvas");
      viewCanvas.width = vW;
      viewCanvas.height = vH;
      const vCtx = viewCanvas.getContext("2d");
      if (!vCtx) return;
      if (mirroredNow && !uploadedImageUrl) {
        vCtx.save();
        vCtx.translate(vW, 0);
        vCtx.scale(-1, 1);
        vCtx.drawImage(src, cropX, cropY, cropW, cropH, 0, 0, vW, vH);
        vCtx.restore();
      } else {
        vCtx.drawImage(src, cropX, cropY, cropW, cropH, 0, 0, vW, vH);
      }

      const srcImg = vCtx.getImageData(0, 0, vW, vH);

      // Save high-resolution natural warped ROI (640px wide) for OpenCV defect & CIE-LAB inspection
      try {
        const hiW = 640;
        const hiH = Math.max(240, Math.min(760, Math.round(hiW / Math.max(0.45, aspectRatio))));
        const hiCanvas = document.createElement("canvas");
        hiCanvas.width = hiW;
        hiCanvas.height = hiH;
        const hiCtx = hiCanvas.getContext("2d");
        if (hiCtx) {
          const hiImg = hiCtx.createImageData(hiW, hiH);
          const hd = hiImg.data;
          const Hhi = computeHomography(activePoly);
          const sdHi = srcImg.data;
          for (let y = 0; y < hiH; y++) {
            const v = (y + 0.5) / hiH;
            for (let x = 0; x < hiW; x++) {
              const u = (x + 0.5) / hiW;
              const pt = applyHomography(Hhi, u, v);
              const fx = Math.max(0, Math.min(vW - 1.001, pt.x));
              const fy = Math.max(0, Math.min(vH - 1.001, pt.y));
              const x0 = Math.floor(fx);
              const y0 = Math.floor(fy);
              const dx = fx - x0;
              const dy = fy - y0;
              const w00 = (1 - dx) * (1 - dy);
              const w10 = dx * (1 - dy);
              const w01 = (1 - dx) * dy;
              const w11 = dx * dy;
              const i00 = (y0 * vW + x0) * 4;
              const i10 = i00 + 4;
              const i01 = i00 + vW * 4;
              const i11 = i01 + 4;
              const di = (y * hiW + x) * 4;
              hd[di] = sdHi[i00] * w00 + sdHi[i10] * w10 + sdHi[i01] * w01 + sdHi[i11] * w11;
              hd[di + 1] = sdHi[i00 + 1] * w00 + sdHi[i10 + 1] * w10 + sdHi[i01 + 1] * w01 + sdHi[i11 + 1] * w11;
              hd[di + 2] = sdHi[i00 + 2] * w00 + sdHi[i10 + 2] * w10 + sdHi[i01 + 2] * w01 + sdHi[i11 + 2] * w11;
              hd[di + 3] = 255;
            }
          }
          hiCtx.putImageData(hiImg, 0, 0);
          localStorage.setItem("harmonix_scan_warped", hiCanvas.toDataURL("image/jpeg", 0.92));
        }
      } catch {
        // storage quota fallback uses harmonix_scan_thumb below
      }

      const outW = 240;
      const outH = Math.max(120, Math.min(280, Math.round(outW / Math.max(0.5, aspectRatio))));
      const outCanvas = document.createElement("canvas");
      outCanvas.width = outW;
      outCanvas.height = outH;
      const outCtx = outCanvas.getContext("2d");
      if (!outCtx) return;

      const H = computeHomography(activePoly);
      const outImg = outCtx.createImageData(outW, outH);
      const sd = srcImg.data;
      const od = outImg.data;

      for (let y = 0; y < outH; y++) {
        const v = (y + 0.5) / outH;
        for (let x = 0; x < outW; x++) {
          const u = (x + 0.5) / outW;
          const pt = applyHomography(H, u, v);
          const fx = Math.max(0, Math.min(vW - 1.001, pt.x));
          const fy = Math.max(0, Math.min(vH - 1.001, pt.y));
          const x0 = Math.floor(fx);
          const y0 = Math.floor(fy);
          const dx = fx - x0;
          const dy = fy - y0;
          const w00 = (1 - dx) * (1 - dy);
          const w10 = dx * (1 - dy);
          const w01 = (1 - dx) * dy;
          const w11 = dx * dy;
          const i00 = (y0 * vW + x0) * 4;
          const i10 = i00 + 4;
          const i01 = i00 + vW * 4;
          const i11 = i01 + 4;

          let r = sd[i00] * w00 + sd[i10] * w10 + sd[i01] * w01 + sd[i11] * w11;
          let g = sd[i00 + 1] * w00 + sd[i10 + 1] * w10 + sd[i01 + 1] * w01 + sd[i11 + 1] * w11;
          let b = sd[i00 + 2] * w00 + sd[i10 + 2] * w10 + sd[i01 + 2] * w01 + sd[i11 + 2] * w11;

          const di = (y * outW + x) * 4;
          od[di] = r;
          od[di + 1] = g;
          od[di + 2] = b;
          od[di + 3] = 255;
        }
      }
      if (applyCrisp) {
        // Local illumination normalization (shadow-removal) + crisp contrast stretch
        const gridW = 12;
        const gridH = 12;
        const cellL = new Float32Array(gridW * gridH);
        const cellN = new Uint32Array(gridW * gridH);
        let globalSum = 0;
        let globalCount = 0;
        for (let y = 0; y < outH; y++) {
          const gy = Math.min(gridH - 1, Math.floor((y / outH) * gridH));
          for (let x = 0; x < outW; x++) {
            const gx = Math.min(gridW - 1, Math.floor((x / outW) * gridW));
            const di = (y * outW + x) * 4;
            const lum = 0.299 * od[di] + 0.587 * od[di + 1] + 0.114 * od[di + 2];
            cellL[gy * gridW + gx] += lum;
            cellN[gy * gridW + gx]++;
            globalSum += lum;
            globalCount++;
          }
        }
        const globalMean = Math.max(40, globalSum / Math.max(1, globalCount));
        for (let k = 0; k < gridW * gridH; k++) {
          cellL[k] = cellN[k] > 0 ? cellL[k] / cellN[k] : globalMean;
        }
        for (let y = 0; y < outH; y++) {
          const gy = Math.min(gridH - 1, Math.floor((y / outH) * gridH));
          for (let x = 0; x < outW; x++) {
            const gx = Math.min(gridW - 1, Math.floor((x / outW) * gridW));
            const localMean = Math.max(28, cellL[gy * gridW + gx]);
            const gain = Math.max(0.65, Math.min(1.65, 0.55 + 0.45 * (globalMean / localMean)));
            const di = (y * outW + x) * 4;
            for (let c = 0; c < 3; c++) {
              const v = od[di + c] * gain;
              od[di + c] = Math.max(0, Math.min(255, (v - 128) * 1.18 + 132));
            }
          }
        }
      }
      outCtx.putImageData(outImg, 0, 0);
      const url = outCanvas.toDataURL("image/jpeg", 0.88);
      setReviewThumbUrl(url);
      localStorage.setItem("harmonix_scan_thumb", url);
    } catch {
      // thumbnail is optional
    }
  };

  useEffect(() => {
    preloadVisionModels();
    const unsub = onHfProgress((pct, label) => {
      setOnnxProgress({ pct, label });
    });
    return () => {
      unsub();
    };
  }, []);

  useEffect(() => {
    if (videoRef.current) {
      startVideoTracking(videoRef.current, edgeCanvasRef.current, containerRef.current);
    }
  }, [startVideoTracking]);

  // Automation 1: only auto-load a sample board if camera access failed/unavailable so live camera permission isn't hijacked
  const userTouchedRef = useRef<boolean>(false);
  useEffect(() => {
    if (!cameraError) return;
    const t = setTimeout(() => {
      if (!guideOpen && !userTouchedRef.current && !cameraActive && !uploadedImageUrl) {
        handleLoadSamplePcb();
        setScanMessage("No camera found — I loaded a sample board so you can try the app.");
      }
    }, 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraError, cameraActive, uploadedImageUrl, guideOpen]);

  // Automation 0: periodically run DocAligner + DINOv2 backend segmentation while camera is active & unlocked
  useEffect(() => {
    if (guideOpen || isLocked || aiConfirmed || isAiRunning) return;
    if (!(uploadedImageUrl || cameraActive)) return;
    const t = setTimeout(() => {
      void handleAutoSegment();
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guideOpen, isLocked, aiConfirmed, isAiRunning, cameraActive, uploadedImageUrl]);

  const cw = containerRef.current?.clientWidth || 360;
  const ch = containerRef.current?.clientHeight || 380;

  // Real-time distance, tilt & framing validator to prevent false auto-locks
  const framing = (() => {
    if (polygonCoords.length < 4 || cw <= 0 || ch <= 0) {
      return {
        status: "low-conf" as const,
        label: "AIM AT BOARD",
        detail: "Center the board so all 4 corners fit inside the frame.",
        canLock: false,
        areaPct: 0,
      };
    }
    let area2 = 0;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      area2 += polygonCoords[i].x * polygonCoords[j].y - polygonCoords[j].x * polygonCoords[i].y;
    }
    const polyArea = Math.abs(area2) * 0.5;
    const areaRatio = polyArea / (cw * ch);
    const areaPct = Math.round(areaRatio * 100);

    const topW = Math.hypot(polygonCoords[1].x - polygonCoords[0].x, polygonCoords[1].y - polygonCoords[0].y);
    const botW = Math.hypot(polygonCoords[2].x - polygonCoords[3].x, polygonCoords[2].y - polygonCoords[3].y);
    const leftH = Math.hypot(polygonCoords[3].x - polygonCoords[0].x, polygonCoords[3].y - polygonCoords[0].y);
    const rightH = Math.hypot(polygonCoords[2].x - polygonCoords[1].x, polygonCoords[2].y - polygonCoords[1].y);
    const parallelOk =
      Math.max(topW, botW) > 20 &&
      Math.max(leftH, rightH) > 20 &&
      Math.abs(topW - botW) / Math.max(topW, botW) < 0.38 &&
      Math.abs(leftH - rightH) / Math.max(leftH, rightH) < 0.38;

    const edgeTouches = polygonCoords.filter(
      (p) => p.x <= 12 || p.x >= cw - 12 || p.y <= 12 || p.y >= ch - 12
    ).length;

    if (cameraActive && !uploadedImageUrl && sharpnessScore > 0 && sharpnessScore < 14) {
      return {
        status: "low-conf" as const,
        label: "BLURRY FRAME — HOLD STEADY",
        detail: "Hold phone steady for sharp board edges before locking.",
        canLock: false,
        areaPct,
      };
    }
    if (edgeConfidence < 50) {
      return {
        status: "low-conf" as const,
        label: "LOW CONTRAST — REFRAME",
        detail: "Place board on a plain contrasting surface with even light.",
        canLock: false,
        areaPct,
      };
    }
    if (areaRatio < 0.045) {
      return {
        status: "too-far" as const,
        label: `TOO FAR (${areaPct}% FRAME) — MOVE CLOSER`,
        detail: "Move camera closer so the board fills at least 5%–65% of the view.",
        canLock: false,
        areaPct,
      };
    }
    if (areaRatio > 0.72 || edgeTouches >= 3 || (edgeTouches >= 2 && areaRatio > 0.6)) {
      return {
        status: "too-close" as const,
        label: `TOO CLOSE (${areaPct}% FRAME) — MOVE BACK`,
        detail: "Pull phone back so all 4 corners have clear margin.",
        canLock: false,
        areaPct,
      };
    }
    if (!parallelOk) {
      return {
        status: "tilted" as const,
        label: "TILTED — HOLD PHONE PARALLEL",
        detail: "Hold phone flat above the board to remove perspective skew.",
        canLock: false,
        areaPct,
      };
    }
    if (edgeConfidence < 75) {
      return {
        status: "low-conf" as const,
        label: `HOLD STEADY • ${edgeConfidence}%`,
        detail: "Framing looks good — hold steady for a clean edge lock.",
        canLock: false,
        areaPct,
      };
    }
    return {
      status: "good" as const,
      label: `GOOD DISTANCE (${areaPct}% FRAME)`,
      detail: "All 4 corners framed cleanly at ideal working distance.",
      canLock: true,
      areaPct,
    };
  })();

  // Keep post-capture review sheet open so user can inspect the warped crop, toggle Crisp, or Retake

  // Automation 2b: for photos/sample boards, lock automatically only when framing + confidence pass
  useEffect(() => {
    if (!uploadedImageUrl || isLocked || !framing.canLock || edgeConfidence < 78) return;
    const t = setTimeout(() => {
      const cRect = containerRef.current?.getBoundingClientRect();
      if (cRect) saveThumbnail(cRect.width, cRect.height);
      lockBoundary();
      setScanMessage("AI outlined your board. Review scan below or tap Inspect Live.");
    }, 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploadedImageUrl, edgeConfidence, isLocked, framing.canLock]);

  // Automation 2: Adobe Scan auto-capture countdown when framing & sharpness stay steady
  const lastPolyRef = useRef<{ x: number; y: number }[] | null>(null);
  const stableCountRef = useRef<number>(0);
  useEffect(() => {
    const minAutoConf = aiConfirmed ? 76 : 84;
    const isQuadConvex =
      polygonCoords.length === 4 &&
      (() => {
        let pos = 0;
        let neg = 0;
        for (let i = 0; i < 4; i++) {
          const p0 = polygonCoords[i];
          const p1 = polygonCoords[(i + 1) % 4];
          const p2 = polygonCoords[(i + 2) % 4];
          const cross = (p1.x - p0.x) * (p2.y - p1.y) - (p1.y - p0.y) * (p2.x - p1.x);
          if (cross > 1) pos++;
          else if (cross < -1) neg++;
        }
        return pos === 4 || neg === 4;
      })();
    const sharpEnough = !cameraActive || sharpnessScore >= 8;
    if (
      isLocked ||
      !framing.canLock ||
      !isQuadConvex ||
      !sharpEnough ||
      edgeConfidence < minAutoConf ||
      activePinIndex !== null ||
      (!aiConfirmed && !isAutoTracking)
    ) {
      stableCountRef.current = 0;
      setAutoCapturePct(0);
      lastPolyRef.current = polygonCoords;
      return;
    }
    const prev = lastPolyRef.current;
    if (prev && prev.length === polygonCoords.length) {
      const maxDelta = polygonCoords.reduce(
        (m, p, i) => Math.max(m, Math.hypot(p.x - prev[i].x, p.y - prev[i].y)),
        0
      );
      stableCountRef.current = maxDelta < 4.5 ? stableCountRef.current + 1 : 0;
    }
    lastPolyRef.current = polygonCoords;
    setAutoCapturePct(Math.min(100, Math.round((stableCountRef.current / 18) * 100)));
    if (stableCountRef.current >= 18) {
      const cRect = containerRef.current?.getBoundingClientRect();
      if (cRect) saveThumbnail(cRect.width, cRect.height);
      lockBoundary();
      triggerCaptureFeedback();
      stableCountRef.current = 0;
      setAutoCapturePct(0);
      setScanMessage("Auto-captured! Review perspective crop below.");
      void speak("Board locked.", { interrupt: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [polygonCoords, edgeConfidence, isLocked, activePinIndex]);

  const handlePointerDown = (index: number) => {
    userTouchedRef.current = true;
    if (isLocked) return;
    setActivePinIndex(index);
  };

  const handleContainerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePinIndex === null || isLocked || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = Math.max(10, Math.min(rect.width - 10, e.clientX - rect.left));
    const y = Math.max(10, Math.min(rect.height - 10, e.clientY - rect.top));
    updateCornerPoint(activePinIndex, Math.round(x), Math.round(y));
  };

  const handlePointerUp = () => {
    setActivePinIndex(null);
  };

  const handleAutoSegment = async () => {
    if (isLocked) unlockBoundary();
    setIsAiRunning(true);
    try {
      // Step A: Instantaneous (<20ms) OBB + Region-Growing + Sobel barrier CV snap
      const snapped = detectOnce();
      const snappedCorners = snapped ? getLatestCorners() : null;
      if (snapped) {
        setAiEngine("OBB + Region-Growing CV");
        setScanMessage("Snapped P1–P4 to workpiece contour. Identifying with Hugging Face…");
      }

      // Step B: Fast Hugging Face MobileViT + Spectral CV classification on <=224px cropped ROI
      if (containerRef.current && (cameraActive || uploadedImageUrl)) {
        const rect = containerRef.current.getBoundingClientRect();
        const cw = Math.round(rect.width) || 360;
        const ch = Math.round(rect.height) || 380;
        const S = 1;
        const snap = document.createElement("canvas");
        snap.width = cw * S;
        snap.height = ch * S;
        const sCtx = snap.getContext("2d");
        if (sCtx) {
          let src: CanvasImageSource | null = null;
          let sw = 0;
          let sh = 0;
          if (uploadedImageUrl) {
            const imgEl = new Image();
            imgEl.src = uploadedImageUrl;
            await new Promise<void>((r) => {
              imgEl.onload = () => r();
              imgEl.onerror = () => r();
            });
            src = imgEl;
            sw = imgEl.naturalWidth;
            sh = imgEl.naturalHeight;
          } else if (videoRef.current && videoRef.current.readyState >= 2) {
            src = videoRef.current;
            sw = videoRef.current.videoWidth;
            sh = videoRef.current.videoHeight;
          }
          if (src && sw > 0 && sh > 0) {
            const srcRatio = sw / sh;
            const dstRatio = cw / ch;
            let sx = 0;
            let sy = 0;
            let cropW = sw;
            let cropH = sh;
            if (srcRatio > dstRatio) {
              cropW = sh * dstRatio;
              sx = (sw - cropW) / 2;
            } else {
              cropH = sw / dstRatio;
              sy = (sh - cropH) / 2;
            }
            if (isMirroredRef.current && !uploadedImageUrl) {
              sCtx.save();
              sCtx.translate(cw * S, 0);
              sCtx.scale(-1, 1);
              sCtx.drawImage(src, sx, sy, cropW, cropH, 0, 0, cw * S, ch * S);
              sCtx.restore();
            } else {
              sCtx.drawImage(src, sx, sy, cropW, cropH, 0, 0, cw * S, ch * S);
            }

            // Compact <=256x256 full-frame blob for fast Hugging Face YOLOS-Tiny inference
            const fullScale = Math.min(1, 256 / Math.max(cw, ch));
            const fullCanvas = document.createElement("canvas");
            fullCanvas.width = Math.max(64, Math.round(cw * fullScale));
            fullCanvas.height = Math.max(64, Math.round(ch * fullScale));
            const fullCtx = fullCanvas.getContext("2d");
            let fullBlob: Blob | null = null;
            if (fullCtx) {
              fullCtx.drawImage(snap, 0, 0, cw * S, ch * S, 0, 0, fullCanvas.width, fullCanvas.height);
              fullBlob = await new Promise<Blob | null>((r) =>
                fullCanvas.toBlob(r, "image/jpeg", 0.8)
              );
            } else {
              fullBlob = await new Promise<Blob | null>((r) => snap.toBlob(r, "image/jpeg", 0.8));
            }

            let cropBlob: Blob | undefined;
            if (snappedCorners && snappedCorners.length === 4) {
              const xs = snappedCorners.map((p) => p.x);
              const ys = snappedCorners.map((p) => p.y);
              const minX = Math.min(...xs);
              const maxX = Math.max(...xs);
              const minY = Math.min(...ys);
              const maxY = Math.max(...ys);
              const bw = maxX - minX;
              const bh = maxY - minY;
              const padX = bw * 0.06;
              const padY = bh * 0.06;
              const rx = Math.max(0, Math.round((minX - padX) * S));
              const ry = Math.max(0, Math.round((minY - padY) * S));
              const rw = Math.min(cw * S - rx, Math.round((bw + 2 * padX) * S));
              const rh = Math.min(ch * S - ry, Math.round((bh + 2 * padY) * S));
              if (rw > 20 && rh > 20) {
                const roiScale = Math.min(1, 224 / Math.max(rw, rh));
                const dstW = Math.min(224, Math.max(24, Math.round(rw * roiScale)));
                const dstH = Math.min(224, Math.max(24, Math.round(rh * roiScale)));
                const cropCanvas = document.createElement("canvas");
                cropCanvas.width = dstW;
                cropCanvas.height = dstH;
                const cropCtx = cropCanvas.getContext("2d");
                if (cropCtx) {
                  cropCtx.drawImage(snap, rx, ry, rw, rh, 0, 0, dstW, dstH);
                  const roi = await new Promise<Blob | null>((r) =>
                    cropCanvas.toBlob(r, "image/jpeg", 0.82)
                  );
                  if (roi) cropBlob = roi;
                }
              }
            }

            if (fullBlob) {
              // 1. Only use backend segmentation if Vercel's primary Sobel+Otsu OBB (SOBEL QUAD FIT) did not snap
              if (!snapped) {
                const seg = await segmentPlateBackend(fullBlob, cw, ch);
                if (seg && seg.confidence >= 48) {
                  setCornersFromAi(seg.corners, seg.confidence);
                  setAiEngine(seg.model || "DocAligner + Scene Critic");
                  const detMat = await detectBoardHF(fullBlob, cropBlob ?? fullBlob);
                  if (typeof window !== "undefined" && detMat?.materialId) {
                    localStorage.setItem("harmonix_hf_material", detMat.materialId);
                    localStorage.setItem("harmonix_hf_material_label", detMat.label);
                    if (/esp32/i.test(detMat.label) && refPresetId === "uncalibrated") {
                      setRefPresetId("esp32-devkit");
                      setCalLengthMm("52");
                      setCalWidthMm("28");
                    } else if (/arduino|uno/i.test(detMat.label) && refPresetId === "uncalibrated") {
                      setRefPresetId("arduino-uno");
                      setCalLengthMm("68.6");
                      setCalWidthMm("53.4");
                    }
                  }
                  if (seg.can_lock === false) {
                    setAiConfirmed(false);
                    setScanMessage(seg.reasoning || "No workpiece detected — place board in frame.");
                  } else {
                    setAiConfirmed(true);
                    saveThumbnail(cw, ch, undefined, seg.corners);
                    lockBoundary();
                    setScanMessage(
                      seg.reasoning || `AI locked workpiece (${seg.confidence}% confidence).`
                    );
                    void speak("I found your board.", { interrupt: false });
                  }
                  setTimeout(() => setScanMessage(null), 4500);
                  return;
                }
              }

              // 2. Vercel primary path: trust browser Sobel+Otsu OBB (SOBEL QUAD FIT); run electronics + MobileViT classifier
              const det = await detectBoardHF(fullBlob, cropBlob ?? fullBlob);
              if (det && (snapped || det.boxNorm || det.box)) {
                let validObjectFound = snapped;
                if (!snapped && det.boxNorm) {
                  const roiSnapped = detectInRoi(det.boxNorm);
                  if (roiSnapped) {
                    validObjectFound = true;
                  }
                }

                if (validObjectFound) {
                  setAiConfirmed(det.score >= 0.25);
                  if (typeof window !== "undefined" && det.materialId) {
                    localStorage.setItem("harmonix_hf_material", det.materialId);
                    localStorage.setItem("harmonix_hf_material_label", det.label);
                    if (/esp32/i.test(det.label) && refPresetId === "uncalibrated") {
                      setRefPresetId("esp32-devkit");
                      setCalLengthMm("52");
                      setCalWidthMm("28");
                    } else if (/arduino|uno/i.test(det.label) && refPresetId === "uncalibrated") {
                      setRefPresetId("arduino-uno");
                      setCalLengthMm("68.6");
                      setCalWidthMm("53.4");
                    }
                  }
                  setAiEngine(`Hugging Face · ${det.model.split("/").pop()}`);
                  setScanMessage(
                    `Hugging Face verified "${det.label}" (${Math.round(det.score * 100)}% confidence).`
                  );
                  void speak("I found your board.", { interrupt: false });
                  setTimeout(() => setScanMessage(null), 4000);
                  return;
                }
              }
            }
          }
        }
      }
      setAiEngine("OBB + Region-Growing CV");

      if (!snapped) {
        const found = detectOnce();
        if (found) {
          setScanMessage("OBB region-growing CV snapped P1–P4 to workpiece.");
        } else if (!cameraActive && !uploadedImageUrl) {
          setScanMessage("No camera/photo yet — click SAMPLE or PHOTO below.");
        } else {
          setScanMessage(
            "No physical board or object detected in view — hold your workpiece clearly inside the frame away from walls."
          );
        }
      } else {
        setScanMessage("Workpiece contour snapped (on-device CV).");
      }
      setTimeout(() => setScanMessage(null), 3500);
    } finally {
      setIsAiRunning(false);
    }
  };

  const handleLoadSamplePcb = () => {
    if (isLocked) unlockBoundary();
    autoDetectedRef.current = false;
    const c = document.createElement("canvas");
    c.width = 480;
    c.height = 500;
    const ctx = c.getContext("2d");
    if (!ctx) return;

    // Neutral light-gray workbench background
    ctx.fillStyle = "#E2E8F0";
    ctx.fillRect(0, 0, 480, 500);

    // Slight perspective PCB rectangle
    ctx.fillStyle = "#0F5132";
    ctx.beginPath();
    ctx.moveTo(75, 85);
    ctx.lineTo(410, 72);
    ctx.lineTo(422, 420);
    ctx.lineTo(62, 412);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#D4AF37";
    ctx.lineWidth = 4;
    ctx.stroke();

    // Copper traces & IC chips
    ctx.strokeStyle = "#20C997";
    ctx.lineWidth = 2;
    for (let y = 130; y < 370; y += 35) {
      ctx.beginPath();
      ctx.moveTo(105, y);
      ctx.lineTo(375, y);
      ctx.stroke();
    }
    // BGA MCU
    ctx.fillStyle = "#1E293B";
    ctx.fillRect(190, 195, 95, 95);
    ctx.fillStyle = "#CBD5E1";
    ctx.font = "bold 12px monospace";
    ctx.fillText("MCU-BGA", 210, 246);
    // Crystal
    ctx.fillStyle = "#94A3B8";
    ctx.fillRect(120, 140, 44, 24);
    // Mounting holes
    ctx.fillStyle = "#EAB308";
    [[95, 105], [388, 95], [398, 398], [85, 390]].forEach(([hx, hy]) => {
      ctx.beginPath();
      ctx.arc(hx, hy, 8, 0, Math.PI * 2);
      ctx.fill();
    });

    c.toBlob((blob) => {
      if (blob) {
        const file = new File([blob], "sample-pcb.png", { type: "image/png" });
        setAiConfirmed(true);
        processImageFile(file);
        setScanMessage("Sample FR4 PCB loaded — Sobel CV extracted P1–P4 automatically.");
        setTimeout(() => setScanMessage(null), 3500);
      }
    }, "image/png");
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    userTouchedRef.current = true;
    const file = e.target.files?.[0];
    if (file) {
      if (isLocked) unlockBoundary();
      autoDetectedRef.current = false;
      processImageFile(file);
      setScanMessage("Image loaded — running AI boundary segmentation...");
      setTimeout(() => setScanMessage(null), 3000);
    }
    e.target.value = "";
  };

  const handleConfirmAndProceed = (nextPath = "/material") => {
    const parsedL = Number(calLengthMm);
    const parsedW = Number(calWidthMm);
    const hasCustomDim = Number.isFinite(parsedL) && parsedL >= 5;
    const effectivePreset: ReferencePresetId =
      hasCustomDim && refPresetId === "uncalibrated" ? "custom-width" : refPresetId;
    const calib = computeScaleCalibration(
      polygonCoords,
      effectivePreset,
      hasCustomDim ? parsedL : Number.isFinite(parsedW) && parsedW >= 5 ? parsedW : null
    );
    const geom = computeQuadGeometry(polygonCoords, calib.mmPerPx);

    lockBoundary();
    if (typeof window !== "undefined") {
      // Clear previous board's cached modal frequencies & verification so new scan recalculates fresh
      localStorage.removeItem("harmonix_peak_freq");
      localStorage.removeItem("harmonix_measured_freq");
      localStorage.removeItem("harmonix_freq_source");
      localStorage.removeItem("harmonix_chladni_verified");
      localStorage.setItem("harmonix_boundary", JSON.stringify(polygonCoords));
      localStorage.setItem("harmonix_calibration", JSON.stringify(calib));
      localStorage.setItem(
        "harmonix_plate_area",
        String(geom.area_mm2 !== null ? Math.round(geom.area_mm2) : areaPx2)
      );
      localStorage.setItem("harmonix_aspect_ratio", String(geom.aspect_ratio));
      const cRect = containerRef.current?.getBoundingClientRect();
      if (cRect && cRect.width > 0 && cRect.height > 0) {
        localStorage.setItem("harmonix_scan_aspect", String(cRect.width / cRect.height));
        localStorage.setItem(
          "harmonix_boundary_norm",
          JSON.stringify(polygonCoords.map((p) => ({ x: p.x / cRect.width, y: p.y / cRect.height })))
        );
        saveThumbnail(cRect.width, cRect.height);
      }
    }
    router.push(nextPath);
  };

  return (
    <div className="h-[100dvh] bg-[#070E11] flex flex-col select-none overflow-hidden">
      <div className="flex-1 flex flex-col max-w-[540px] w-full mx-auto relative">
        {/* Adobe Scan-style True Edge-to-Edge Fullscreen Viewfinder */}
        <div
          ref={containerRef}
          onPointerMove={handleContainerPointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
          className="relative flex-1 w-full bg-[#070E11] overflow-hidden flex items-center justify-center cursor-crosshair touch-none"
        >
          {/* Live camera stream */}
          <video
            ref={videoRef}
            playsInline
            muted
            className={`absolute inset-0 w-full h-full object-cover ${
              isMirrored && !uploadedImageUrl ? "scale-x-[-1]" : ""
            } ${
              uploadedImageUrl ? "hidden" : cameraActive ? "opacity-90" : "opacity-20"
            }`}
          />

          {/* Uploaded image fallback */}
          {uploadedImageUrl && (
            <img
              src={uploadedImageUrl}
              alt="Workpiece target"
              ref={previewImgRef}
              className="absolute inset-0 w-full h-full object-cover opacity-90"
            />
          )}

          {/* Real-time Sobel CV Edge Detection Overlay */}
          <canvas
            ref={edgeCanvasRef}
            className={`absolute inset-0 w-full h-full object-cover pointer-events-none transition-opacity ${
              showEdgeOverlay ? "opacity-80" : "opacity-0"
            }`}
          />

          {/* AR grid */}
          <div className="absolute inset-0 ar-grid-bg opacity-35 dark:opacity-25 pointer-events-none" />

          {/* No-camera helper */}
          {!cameraActive && !uploadedImageUrl && (
            <div className="z-10 text-center px-6 py-3 bg-white/90 dark:bg-[#0D191C]/90 rounded-[12px] border border-slate-300 dark:border-[#294044] max-w-[260px] shadow-sm">
              <Video className="w-5 h-5 text-sky-600 dark:text-[#0EB29A] mx-auto mb-1" />
              <div className="text-[11px] font-mono font-bold text-slate-900 dark:text-[#F5FDFF]">
                {cameraError ? "CAMERA PERMISSION NEEDED" : "INITIALIZING OPTICS..."}
              </div>
              <p className="text-[10px] font-mono text-slate-500 dark:text-[#8C999A] mt-0.5 leading-relaxed">
                {cameraError
                  ? "Allow Camera access in browser or Android App Settings, or upload a photo below."
                  : "Upload a PCB/plate photo below or drag P1–P4 manually."}
              </p>
            </div>
          )}

          {/* Advanced AR Boundary Reticle Overlay */}
          <svg className="absolute inset-0 w-full h-full pointer-events-none">
            <defs>
              <linearGradient id="arScanGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor={isLocked ? "#4ADE80" : "#0284C7"} stopOpacity="0.16" />
                <stop offset="100%" stopColor={isLocked ? "#0EB29A" : "#38BDF8"} stopOpacity="0.04" />
              </linearGradient>
              <mask id="boardCutout">
                <rect x="0" y="0" width="100%" height="100%" fill="white" />
                <polygon points={polygonCoords.map((p) => `${p.x},${p.y}`).join(" ")} fill="black" />
              </mask>
            </defs>
            {/* Adobe Scan Spotlight Mask: only dims outside P1-P4 once a board is detected or locked */}
            {(edgeConfidence > 0 || isLocked || Boolean(uploadedImageUrl)) && (
              <rect
                x="0"
                y="0"
                width="100%"
                height="100%"
                fill="rgba(7, 14, 17, 0.48)"
                mask="url(#boardCutout)"
              />
            )}
            <polygon
              points={polygonCoords.map((p) => `${p.x},${p.y}`).join(" ")}
              fill="url(#arScanGrad)"
              className={
                isLocked
                  ? "stroke-emerald-500 dark:stroke-[#4ADE80]"
                  : "stroke-sky-500 dark:stroke-[#0EB29A]"
              }
              strokeWidth="2"
              strokeDasharray={isLocked ? "none" : "6 4"}
            />
            {/* Precision L-bracket corner reticles at P1..P4 */}
            {polygonCoords.map((pt, idx) => {
              const prev = polygonCoords[(idx + 3) % 4];
              const next = polygonCoords[(idx + 1) % 4];
              const d1x = prev.x - pt.x;
              const d1y = prev.y - pt.y;
              const l1 = Math.hypot(d1x, d1y) || 1;
              const d2x = next.x - pt.x;
              const d2y = next.y - pt.y;
              const l2 = Math.hypot(d2x, d2y) || 1;
              const arm = 16;
              const p1x = pt.x + (d1x / l1) * arm;
              const p1y = pt.y + (d1y / l1) * arm;
              const p2x = pt.x + (d2x / l2) * arm;
              const p2y = pt.y + (d2y / l2) * arm;
              return (
                <path
                  key={`bracket-${idx}`}
                  d={`M ${p1x} ${p1y} L ${pt.x} ${pt.y} L ${p2x} ${p2y}`}
                  fill="none"
                  stroke={isLocked ? "#22C55E" : "#38BDF8"}
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              );
            })}
          </svg>

          {/* Adobe Scan Vertical Laser Sweep during AI processing / Auto-capture */}
          {!isLocked && (isAiRunning || autoCapturePct > 0) && (
            <div className="absolute inset-0 pointer-events-none overflow-hidden z-10">
              <div className="w-full h-14 bg-gradient-to-b from-transparent via-sky-400/35 to-emerald-400/55 border-b-2 border-sky-300 shadow-[0_0_20px_rgba(56,189,248,0.65)] animate-adobe-sweep" />
            </div>
          )}

          {/* Camera Shutter Flash on Lock */}
          {captureFlash && (
            <div className="absolute inset-0 bg-white pointer-events-none z-40 animate-shutter-flash" />
          )}

          {/* Mobile-Friendly 44px Touch Handles + Offset Finger Alignment Loupe */}
          {polygonCoords.map((pt, idx) => (
            <div
              key={idx}
              onPointerDown={() => handlePointerDown(idx)}
              style={{
                left: `${pt.x}px`,
                top: `${pt.y}px`,
                transform: "translate(-50%, -50%)",
              }}
              className={`absolute w-11 h-11 flex items-center justify-center cursor-grab active:cursor-grabbing touch-none ${
                activePinIndex === idx ? "z-30" : "z-20"
              }`}
            >
              {activePinIndex === idx && (
                <div className="absolute -top-9 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-full bg-slate-900/90 text-white text-[9px] font-mono font-bold whitespace-nowrap border border-sky-400 shadow-lg pointer-events-none">
                  + P{idx + 1} ({Math.round(pt.x)},{Math.round(pt.y)})
                </div>
              )}
              <span
                className={`w-6 h-6 rounded-full flex items-center justify-center font-mono text-[9px] font-extrabold transition-transform ring-2 ring-white/85 dark:ring-[#0D191C]/85 ${
                  activePinIndex === idx ? "scale-125" : ""
                } ${
                  isLocked
                    ? "bg-emerald-600 text-white shadow-md dark:bg-[#4ADE80] dark:text-[#0D191C]"
                    : "bg-sky-600 text-white shadow-md dark:bg-[#0EB29A] dark:text-[#0D191C]"
                }`}
              >
                P{idx + 1}
              </span>
            </div>
          ))}

          {/* Top Bar: Floating Back + Status Pill + Viewport Controls */}
          <div className="absolute top-3 inset-x-3 flex items-center justify-between gap-2 z-20 pointer-events-none">
            <div className="flex items-center gap-1.5 min-w-0 pointer-events-auto">
              <button
                type="button"
                onClick={() => router.push("/setup")}
                className="w-10 h-10 flex items-center justify-center rounded-full bg-black/55 backdrop-blur-md border border-white/20 text-white shrink-0"
                title="Back to Setup"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <HudBadge
                variant={
                  isLocked
                    ? "safe"
                    : uploadedImageUrl || (cameraActive && edgeConfidence > 0)
                    ? "teal"
                    : "warning"
                }
                dot
                className="max-w-[160px] truncate backdrop-blur-md"
              >
                {isLocked
                  ? `LOCKED • ${edgeConfidence}%`
                  : uploadedImageUrl
                  ? `IMAGE CV • ${edgeConfidence}%`
                  : cameraActive
                  ? edgeConfidence === 0
                    ? "AIM AT BOARD"
                    : isAutoTracking
                    ? `AI TRACKING • ${edgeConfidence}%`
                    : "MANUAL PINS"
                  : "MANUAL MODE"}
              </HudBadge>
            </div>

            <div className="flex items-center gap-1.5 pointer-events-auto">
              <button
                type="button"
                onClick={() => setShowEdgeOverlay((v) => !v)}
                className={`w-10 h-10 flex items-center justify-center rounded-full border backdrop-blur-md transition-colors ${
                  showEdgeOverlay
                    ? "bg-sky-600/90 border-sky-400 text-white dark:bg-[#0EB29A]/90 dark:border-[#0EB29A] dark:text-[#0D191C]"
                    : "bg-white/85 dark:bg-[#0D191C]/85 border-slate-300 dark:border-[#294044] text-slate-700 dark:text-[#8C999A]"
                }`}
                title="Toggle Edge Overlay"
              >
                <Eye className="w-4 h-4" />
              </button>
              {cameraActive && !uploadedImageUrl && (
                <>
                  <button
                    type="button"
                    onClick={() => void switchCamera()}
                    className="w-10 h-10 flex items-center justify-center rounded-full border backdrop-blur-md transition-colors bg-white/85 dark:bg-[#0D191C]/85 border-slate-300 dark:border-[#294044] text-slate-700 dark:text-[#F5FDFF]"
                    title="Switch Front / Back Camera"
                  >
                    <SwitchCamera className="w-4 h-4" />
                  </button>
                  {torchSupported && (
                    <button
                      type="button"
                      onClick={() => void toggleTorch()}
                      className={`w-10 h-10 flex items-center justify-center rounded-full border backdrop-blur-md transition-colors ${
                        isTorchOn
                          ? "bg-amber-500/90 border-amber-400 text-white"
                          : "bg-white/85 dark:bg-[#0D191C]/85 border-slate-300 dark:border-[#294044] text-slate-700 dark:text-[#8C999A]"
                      }`}
                      title="Toggle Flashlight"
                    >
                      <Flashlight className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setMirrored(!isMirrored)}
                    className={`w-10 h-10 flex items-center justify-center rounded-full border backdrop-blur-md transition-colors ${
                      isMirrored
                        ? "bg-sky-600/90 border-sky-400 text-white dark:bg-[#0EB29A]/90 dark:border-[#0EB29A] dark:text-[#0D191C]"
                        : "bg-white/85 dark:bg-[#0D191C]/85 border-slate-300 dark:border-[#294044] text-slate-700 dark:text-[#8C999A]"
                    }`}
                    title="Mirror Webcam"
                  >
                    <FlipHorizontal2 className="w-4 h-4" />
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={resetDefaultBoundary}
                className="w-10 h-10 flex items-center justify-center rounded-full bg-white/85 dark:bg-[#0D191C]/85 backdrop-blur-md border border-slate-300 dark:border-[#294044] text-slate-700 dark:text-[#F5FDFF]"
                title="Reset Pins"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
              {uploadedImageUrl && (
                <button
                  type="button"
                  onClick={clearUploadedImage}
                  className="w-10 h-10 flex items-center justify-center rounded-full bg-white/85 dark:bg-[#0D191C]/85 backdrop-blur-md border border-slate-300 dark:border-[#294044] text-slate-700 dark:text-[#F5FDFF]"
                  title="Clear Photo"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* Bottom-Left Geometry Readout + Live In-Camera Status Pill */}
          <div className="absolute bottom-2.5 inset-x-2.5 z-20 pointer-events-none flex items-center justify-between gap-2">
            <div className="bg-white/90 dark:bg-[#0D191C]/90 backdrop-blur-md px-2.5 py-1 rounded-full border border-slate-200 dark:border-[#294044] text-[10px] font-mono text-slate-600 dark:text-[#8C999A] shadow-xs">
              RATIO <span className="text-slate-900 dark:text-[#F5FDFF] font-bold">{aspectRatio}:1</span> ·{" "}
              <span className="text-sky-700 dark:text-[#DDF0C2] font-bold">
                {refPresetId !== "uncalibrated" || Number(calLengthMm) >= 5
                  ? refPresetId === "id1-card"
                    ? "85.6×54 mm"
                    : `${areaPx2} px² (Cal)`
                  : `${areaPx2} px² (Uncal)`}
              </span>
            </div>
            <div
              className={`px-3 py-1 rounded-full text-[11px] font-bold backdrop-blur-md shadow-sm border truncate max-w-[55%] ${
                isLocked
                  ? "bg-emerald-600/90 text-white border-emerald-400"
                  : framing.canLock
                  ? "bg-sky-600/90 text-white border-sky-400"
                  : "bg-slate-900/80 text-white border-slate-600"
              }`}
            >
              {isLocked
                ? "Locked ✓"
                : autoCapturePct > 0
                ? `Hold steady… ${autoCapturePct}%`
                : framing.label}
            </div>
          </div>
        </div>

        <TestGuide kind="scan" open={guideOpen} onDone={() => setGuideOpen(false)} />

        {/* Real-time Distance & Framing Guidance Coach */}
        {!isLocked && (
          <div
            className={`flex items-center justify-between gap-2 px-3 py-2 rounded-2xl border text-xs transition-colors ${
              framing.status === "good"
                ? "bg-emerald-50 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-700/60 text-emerald-900 dark:text-emerald-200"
                : framing.status === "too-far" || framing.status === "too-close" || framing.status === "tilted"
                ? "bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700/60 text-amber-900 dark:text-amber-200"
                : "bg-slate-50 dark:bg-[#15282C] border-slate-200 dark:border-[#294044] text-slate-700 dark:text-[#DDF0C2]"
            }`}
          >
            <div className="min-w-0">
              <div className="font-extrabold tracking-wide uppercase text-[11px] truncate">
                {framing.label}
              </div>
              <div className="text-[11px] opacity-85 truncate">{framing.detail}</div>
            </div>
            <span className="shrink-0 font-mono text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/80 dark:bg-black/25">
              {framing.areaPct}%
            </span>
          </div>
        )}

        {/* Professional AI Pipeline Telemetry Pill */}
        <div className="px-3 py-2 rounded-2xl bg-white dark:bg-[#15282C] border border-slate-200 dark:border-[#294044] text-xs shadow-xs space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-block w-2 h-2 rounded-full bg-sky-500 dark:bg-[#0EB29A] animate-pulse shrink-0" />
              <span className="font-semibold text-slate-700 dark:text-[#F5FDFF] truncate">
                AI Pipeline:{" "}
                <span className="text-sky-700 dark:text-[#0EB29A]">
                  {onnxProgress.pct !== null
                    ? `${onnxProgress.label || "Loading AI"} (${onnxProgress.pct}%)`
                    : aiEngine}
                </span>
              </span>
            </div>
            <span className="font-mono text-[11px] font-bold text-slate-500 dark:text-[#8C999A] shrink-0">
              {edgeConfidence}% conf
            </span>
          </div>
          {onnxProgress.pct !== null && (
            <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-[#294044] overflow-hidden">
              <div
                className="h-full bg-sky-600 dark:bg-[#0EB29A] transition-all duration-200"
                style={{ width: `${Math.max(4, Math.min(100, onnxProgress.pct))}%` }}
              />
            </div>
          )}
        </div>
        {scanMessage && (
          <div className="px-3 py-2 rounded-xl bg-sky-50 dark:bg-[#15282C] border border-sky-200 dark:border-[#0EB29A]/50 text-xs font-medium text-sky-900 dark:text-[#DDF0C2]">
            {scanMessage}
          </div>
        )}

        {/* Adobe Scan Bottom Camera Shutter Dock */}
        <div className="bg-white dark:bg-[#15282C] border-t border-slate-200 dark:border-[#294044] px-4 py-3 shadow-lg space-y-2.5 shrink-0">
          {!isLocked ? (
            <div className="flex items-center justify-between gap-2">
              {/* Left: Photo Upload + Sample */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex flex-col items-center justify-center w-12 h-12 rounded-2xl bg-slate-100 dark:bg-[#101F23] border border-slate-200 dark:border-[#294044] text-slate-700 dark:text-[#F5FDFF] hover:border-sky-400 transition-colors"
                  title="Upload Photo"
                >
                  <Upload className="w-4 h-4 text-sky-600 dark:text-[#0EB29A]" />
                  <span className="text-[9px] font-bold mt-0.5">Photo</span>
                </button>
                <button
                  type="button"
                  onClick={handleLoadSamplePcb}
                  className="flex flex-col items-center justify-center w-12 h-12 rounded-2xl bg-slate-100 dark:bg-[#101F23] border border-slate-200 dark:border-[#294044] text-slate-700 dark:text-[#F5FDFF] hover:border-emerald-400 transition-colors"
                  title="Load Sample Board"
                >
                  <Cpu className="w-4 h-4 text-emerald-600 dark:text-[#4ADE80]" />
                  <span className="text-[9px] font-bold mt-0.5">Sample</span>
                </button>
              </div>

              {/* Center: Adobe Scan Big Shutter / Capture Button */}
              <button
                type="button"
                disabled={isAiRunning}
                onClick={async () => {
                  await handleAutoSegment();
                  const cRect = containerRef.current?.getBoundingClientRect();
                  const latest = getLatestCorners();
                  if (cRect) saveThumbnail(cRect.width, cRect.height, undefined, latest);
                  lockBoundary();
                  triggerCaptureFeedback();
                }}
                className={`relative w-16 h-16 rounded-full flex items-center justify-center transition-transform active:scale-95 ${
                  framing.canLock
                    ? "ring-4 ring-sky-400/50 dark:ring-[#0EB29A]/50 bg-sky-600 dark:bg-[#0EB29A]"
                    : "ring-4 ring-slate-300 dark:ring-[#294044] bg-slate-800 dark:bg-slate-200"
                }`}
                title="Capture & Lock Board"
              >
                <span
                  className={`w-12 h-12 rounded-full border-2 border-white dark:border-[#0D191C] flex items-center justify-center ${
                    isAiRunning ? "animate-pulse" : ""
                  }`}
                >
                  <Sparkles className="w-5 h-5 text-white dark:text-[#0D191C]" />
                </span>
              </button>

              {/* Right: Auto-Track & Calibration Drawer */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAutoTracking(!isAutoTracking)}
                  className={`flex flex-col items-center justify-center w-12 h-12 rounded-2xl border transition-colors ${
                    isAutoTracking
                      ? "bg-sky-50 dark:bg-[#1C332E] border-sky-400 dark:border-[#0EB29A] text-sky-700 dark:text-[#0EB29A]"
                      : "bg-slate-100 dark:bg-[#101F23] border-slate-200 dark:border-[#294044] text-slate-500 dark:text-[#8C999A]"
                  }`}
                  title="Toggle Auto Edge Tracking"
                >
                  <Lock className="w-4 h-4" />
                  <span className="text-[9px] font-bold mt-0.5">{isAutoTracking ? "Auto" : "Manual"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowCalibration((v) => !v)}
                  className={`flex flex-col items-center justify-center w-12 h-12 rounded-2xl border transition-colors ${
                    showCalibration
                      ? "bg-sky-50 dark:bg-[#1C332E] border-sky-400 dark:border-[#0EB29A] text-sky-700 dark:text-[#0EB29A]"
                      : "bg-slate-100 dark:bg-[#101F23] border-slate-200 dark:border-[#294044] text-slate-600 dark:text-[#8C999A]"
                  }`}
                  title="Scale & Coordinates"
                >
                  <SlidersHorizontal className="w-4 h-4" />
                  <span className="text-[9px] font-bold mt-0.5">Scale</span>
                </button>
              </div>
            </div>
          ) : (
            /* Post-Capture Adobe Scan Review Sheet */
            <div className="space-y-2.5 pop-in">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  {reviewThumbUrl ? (
                    <img
                      src={reviewThumbUrl}
                      alt="Perspective warped scan"
                      className="w-14 h-11 rounded-lg object-cover border border-emerald-400 shadow-xs shrink-0 transition-all"
                    />
                  ) : (
                    <span className="w-8 h-8 rounded-full bg-emerald-600 dark:bg-[#4ADE80] text-white dark:text-[#0D191C] flex items-center justify-center shrink-0">
                      <Check className="w-4 h-4 stroke-[3]" />
                    </span>
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-slate-900 dark:text-[#F5FDFF] truncate">
                      Board Scan Locked
                    </div>
                    <div className="text-[10px] font-mono text-slate-500 dark:text-[#8C999A] truncate">
                      {aspectRatio}:1 · {areaPx2} px² · {edgeConfidence}% conf
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const nextCrisp = !enhanceCrop;
                      setEnhanceCrop(nextCrisp);
                      const cRect = containerRef.current?.getBoundingClientRect();
                      if (cRect) saveThumbnail(cRect.width, cRect.height, nextCrisp);
                    }}
                    className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-bold transition-colors ${
                      enhanceCrop
                        ? "bg-sky-50 dark:bg-[#1C332E] border-sky-400 dark:border-[#0EB29A] text-sky-700 dark:text-[#0EB29A]"
                        : "border-slate-300 dark:border-[#294044] text-slate-600 dark:text-[#8C999A]"
                    }`}
                  >
                    {enhanceCrop ? "Crisp ✓" : "Original"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReviewThumbUrl(null);
                      setAiConfirmed(false);
                      stableCountRef.current = 0;
                      setAutoCapturePct(0);
                      unlockBoundary();
                      setAutoTracking(true);
                      setScanMessage("Aiming at board — hold steady to auto-capture.");
                      setTimeout(() => setScanMessage(null), 2500);
                    }}
                    className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-[#294044] text-xs font-bold text-slate-700 dark:text-[#F5FDFF] hover:bg-slate-100 dark:hover:bg-[#101F23]"
                  >
                    Retake
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-4 gap-2">
                <HudButton
                  variant="secondary"
                  size="lg"
                  fullWidth
                  onClick={() => handleConfirmAndProceed("/material")}
                  className="col-span-1 text-[11px] px-1"
                >
                  <span>Material</span>
                </HudButton>
                <HudButton
                  variant="secondary"
                  size="lg"
                  fullWidth
                  onClick={() => handleConfirmAndProceed("/measure")}
                  className="col-span-1 text-[11px] px-1"
                >
                  <span>Measure</span>
                </HudButton>
                <HudButton
                  variant="primary"
                  size="lg"
                  fullWidth
                  onClick={() => handleConfirmAndProceed("/viewport")}
                  className="col-span-2 flex items-center justify-center gap-1.5"
                >
                  <span>3D AR Grains</span>
                  <ArrowRight className="w-4 h-4" />
                </HudButton>
              </div>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleFileUpload}
            className="hidden"
          />
        </div>

        {/* Collapsible Scale Calibration & Telemetry Sheet */}
        {showCalibration && (
          <div
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end justify-center"
            onClick={() => setShowCalibration(false)}
          >
            <div
              className="w-full max-w-[540px] max-h-[75dvh] overflow-y-auto bg-white dark:bg-[#0D191C] rounded-t-3xl border-t border-slate-200 dark:border-[#294044] p-4 space-y-3"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase tracking-wider text-slate-900 dark:text-[#F5FDFF]">
                  Scale Calibration &amp; Coordinates
                </span>
                <button
                  type="button"
                  onClick={() => setShowCalibration(false)}
                  className="p-1.5 rounded-full bg-slate-100 dark:bg-[#15282C] text-slate-600 dark:text-[#8C999A]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
        {/* Physical Scale Calibration (mm) */}
        <ChamferedCard className="p-3.5 space-y-2">
          <div className="text-xs font-mono text-slate-600 dark:text-[#8C999A] uppercase tracking-wider flex items-center justify-between font-semibold">
            <span>REFERENCE SCALE CALIBRATION (MM)</span>
            <span className="text-sky-600 dark:text-[#0EB29A]">
              {refPresetId === "uncalibrated" && Number(calLengthMm) < 5
                ? `${areaPx2} px² (Uncal)`
                : REFERENCE_PRESETS.find((r) => r.id === refPresetId)?.shortLabel ?? `${calLengthMm} mm`}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {REFERENCE_PRESETS.filter((p) => p.id !== "custom-height").map((p) => {
              const active = refPresetId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setRefPresetId(p.id);
                    if (p.widthMm) setCalLengthMm(String(p.widthMm));
                    else if (p.id === "uncalibrated") {
                      setCalLengthMm("");
                      setCalWidthMm("");
                    }
                    if (p.heightMm) setCalWidthMm(String(p.heightMm));
                  }}
                  className={`px-2 py-1 rounded-lg text-[10px] font-mono font-bold border transition-colors ${
                    active
                      ? "bg-sky-600 text-white border-sky-600 dark:bg-[#0EB29A] dark:text-[#0D191C] dark:border-[#0EB29A]"
                      : "bg-slate-50 dark:bg-[#101F23] text-slate-600 dark:text-[#8C999A] border-slate-200 dark:border-[#294044]"
                  }`}
                >
                  {p.shortLabel}
                </button>
              );
            })}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[10px] font-mono text-slate-500 dark:text-[#8C999A] space-y-1">
              <span>LENGTH (MM)</span>
              <input
                type="number"
                min={10}
                max={1000}
                step="0.1"
                placeholder="Auto"
                value={calLengthMm}
                onChange={(e) => setCalLengthMm(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#101F23] border border-slate-200 dark:border-[#294044] text-xs text-slate-900 dark:text-[#F5FDFF]"
              />
            </label>
            <label className="text-[10px] font-mono text-slate-500 dark:text-[#8C999A] space-y-1">
              <span>WIDTH (MM)</span>
              <input
                type="number"
                min={10}
                max={1000}
                step="0.1"
                placeholder="Auto"
                value={calWidthMm}
                onChange={(e) => setCalWidthMm(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#101F23] border border-slate-200 dark:border-[#294044] text-xs text-slate-900 dark:text-[#F5FDFF]"
              />
            </label>
          </div>
        </ChamferedCard>

        {/* Geometric Telemetry Card */}
        <ChamferedCard className="p-3.5 space-y-2">
          <div className="text-xs font-mono text-slate-600 dark:text-[#8C999A] uppercase tracking-wider flex items-center justify-between font-semibold">
            <span>EDGE VECTOR COORDINATES</span>
            <span className="text-sky-600 dark:text-[#0EB29A]">SOBEL QUAD FIT</span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs font-mono pt-1">
            {polygonCoords.map((pt, i) => (
              <div
                key={i}
                className="p-2 bg-slate-50 dark:bg-[#101F23] rounded-[8px] border border-slate-200 dark:border-[#233A3D] flex justify-between"
              >
                <span className="text-slate-500 dark:text-[#8C999A]">PIN P{i + 1}:</span>
                <span className="text-slate-900 dark:text-[#F5FDFF] font-bold">
                  [{pt.x}, {pt.y}]
                </span>
              </div>
            ))}
          </div>
        </ChamferedCard>

        {/* Bottom CTA to proceed when unlocked */}
        {!isLocked && (
          <div className="pt-1">
            <HudButton
              variant="primary"
              size="lg"
              fullWidth
              onClick={() => handleConfirmAndProceed("/material")}
              className="flex items-center justify-center gap-2"
            >
              <span>{getUiCopy().common.continueBtn}</span>
              <ArrowRight className="w-4 h-4" />
            </HudButton>
          </div>
        )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
