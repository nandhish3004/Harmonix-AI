"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Camera,
  FlipHorizontal2,
  Grid3X3,
  Lock,
  Ruler,
  ScanLine,
  Sparkles,
  Sun,
  SwitchCamera,
  Unlock,
} from "lucide-react";
import { HudHeader } from "@/components/ui/HudHeader";
import { ChamferedCard } from "@/components/ui/ChamferedCard";
import { HudButton } from "@/components/ui/HudButton";
import { HudBadge } from "@/components/ui/HudBadge";
import { detectQuadFromSource } from "@/hooks/useBoundaryDetection";
import {
  Point2D,
  applyHomography,
  computeHomography,
  computeQuadGeometry,
  getStoredBoundary,
  getStoredCalibration,
  getStoredSurfaceProfile,
} from "@/utils/visualInspection";

const VIEW_SIZE = 360;

export default function VisualArViewportPage() {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const probeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [isMirrored, setIsMirrored] = useState(false);
  const [anchorLocked, setAnchorLocked] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [showAngles, setShowAngles] = useState(true);
  const [showGlareOverlay, setShowGlareOverlay] = useState(true);

  const [quad, setQuad] = useState<Point2D[]>(() => getStoredBoundary());
  const [mmPerPx, setMmPerPx] = useState<number | null>(null);
  const [refLabel, setRefLabel] = useState<string>("Uncalibrated");
  const [surfaceName, setSurfaceName] = useState<string>("Workpiece");
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [liveStats, setLiveStats] = useState<{
    glarePct: number;
    meanLuma: number;
    contrastStd: number;
  }>({ glarePct: 0, meanLuma: 0, contrastStd: 0 });

  useEffect(() => {
    setQuad(getStoredBoundary());
    const cal = getStoredCalibration();
    setMmPerPx(cal.calibrated ? cal.mmPerPx : null);
    setRefLabel(cal.refLabel);
    setSurfaceName(getStoredSurfaceProfile().name);
    try {
      const thumb =
        localStorage.getItem("harmonix_scan_warped") ||
        localStorage.getItem("harmonix_scan_thumb");
      if (thumb) setThumbUrl(thumb);
    } catch {
      // ignore
    }
  }, []);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  const startCamera = useCallback(
    async (mode: "environment" | "user") => {
      stopCamera();
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: mode }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setCameraActive(true);
      } catch {
        setCameraActive(false);
      }
    },
    [stopCamera]
  );

  useEffect(() => {
    void startCamera(facingMode);
    return () => stopCamera();
  }, [facingMode, startCamera, stopCamera]);

  // Real-time CV edge tracking + live glare/contrast probe + perspective AR overlay
  useEffect(() => {
    let rafId = 0;
    let lastDetectMs = 0;
    let lastStatsMs = 0;

    if (!probeCanvasRef.current) {
      const pCanvas = document.createElement("canvas");
      pCanvas.width = 160;
      pCanvas.height = 160;
      probeCanvasRef.current = pCanvas;
    }

    const renderFrame = (now: number) => {
      const canvas = canvasRef.current;
      const video = videoRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.clearRect(0, 0, VIEW_SIZE, VIEW_SIZE);

          // Optional live boundary tracking when unlocked
          if (
            cameraActive &&
            video &&
            video.readyState >= 2 &&
            !anchorLocked &&
            probeCanvasRef.current &&
            now - lastDetectMs > 240
          ) {
            lastDetectMs = now;
            try {
              const tracked = detectQuadFromSource(
                video,
                video.videoWidth,
                video.videoHeight,
                VIEW_SIZE,
                VIEW_SIZE,
                null,
                probeCanvasRef.current,
                null,
                null,
                isMirrored
              );
              if (tracked?.corners?.length === 4 && tracked.confidence >= 45) {
                const nextCorners = tracked.corners;
                setQuad((prev) =>
                  nextCorners.map((c, idx) => ({
                    x: Math.round(prev[idx].x * 0.55 + c.x * 0.45),
                    y: Math.round(prev[idx].y * 0.55 + c.y * 0.45),
                    label: `P${idx + 1}`,
                  }))
                );
              }
            } catch {
              // ignore transient video frame read errors
            }
          }

          // Sample live glare & luma inside video quad
          const glarePts: { x: number; y: number }[] = [];
          if (cameraActive && video && video.readyState >= 2 && now - lastStatsMs > 300) {
            lastStatsMs = now;
            const pCtx = probeCanvasRef.current?.getContext("2d", { willReadFrequently: true });
            if (pCtx && probeCanvasRef.current) {
              const vw = video.videoWidth || 640;
              const vh = video.videoHeight || 480;
              const side = Math.min(vw, vh);
              const sx = (vw - side) / 2;
              const sy = (vh - side) / 2;
              pCtx.save();
              if (isMirrored) {
                pCtx.translate(160, 0);
                pCtx.scale(-1, 1);
              }
              pCtx.drawImage(video, sx, sy, side, side, 0, 0, 160, 160);
              pCtx.restore();

              const data = pCtx.getImageData(0, 0, 160, 160).data;
              let sum = 0;
              let sumSq = 0;
              let glare = 0;
              const total = 160 * 160;
              for (let i = 0; i < data.length; i += 4) {
                const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
                const maxC = Math.max(data[i], data[i + 1], data[i + 2]);
                const minC = Math.min(data[i], data[i + 1], data[i + 2]);
                sum += luma;
                sumSq += luma * luma;
                if (luma > 240 && maxC - minC < 22) {
                  glare++;
                }
              }
              const mean = sum / total;
              const variance = Math.max(0, sumSq / total - mean * mean);
              setLiveStats({
                glarePct: Number(((glare / total) * 100).toFixed(1)),
                meanLuma: Math.round(mean),
                contrastStd: Math.round(Math.sqrt(variance)),
              });
            }
          }

          // Specular glare overlay dots (from video pixels mapped onto quad interior)
          if (showGlareOverlay && cameraActive && video && video.readyState >= 2 && probeCanvasRef.current) {
            const pCtx = probeCanvasRef.current.getContext("2d", { willReadFrequently: true });
            if (pCtx) {
              const data = pCtx.getImageData(0, 0, 160, 160).data;
              for (let py = 8; py < 152; py += 6) {
                for (let px = 8; px < 152; px += 6) {
                  const idx = (py * 160 + px) * 4;
                  const luma = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
                  const sat =
                    Math.max(data[idx], data[idx + 1], data[idx + 2]) -
                    Math.min(data[idx], data[idx + 1], data[idx + 2]);
                  if (luma > 242 && sat < 20) {
                    glarePts.push({ x: (px / 160) * VIEW_SIZE, y: (py / 160) * VIEW_SIZE });
                  }
                }
              }
            }
          }

          for (const gp of glarePts) {
            ctx.fillStyle = "rgba(245, 197, 24, 0.72)";
            ctx.beginPath();
            ctx.arc(gp.x, gp.y, 2.4, 0, Math.PI * 2);
            ctx.fill();
          }

          // Perspective gridlines inside locked/tracked quad
          if (showGrid && quad.length === 4) {
            const H = computeHomography(quad);
            ctx.strokeStyle = anchorLocked ? "rgba(74, 222, 128, 0.45)" : "rgba(14, 178, 154, 0.45)";
            ctx.lineWidth = 1;
            for (const t of [0.25, 0.5, 0.75]) {
              const a = applyHomography(H, t, 0);
              const b = applyHomography(H, t, 1);
              ctx.beginPath();
              ctx.moveTo(a.x, a.y);
              ctx.lineTo(b.x, b.y);
              ctx.stroke();

              const c = applyHomography(H, 0, t);
              const d = applyHomography(H, 1, t);
              ctx.beginPath();
              ctx.moveTo(c.x, c.y);
              ctx.lineTo(d.x, d.y);
              ctx.stroke();
            }
          }

          // Draw quad perimeter
          if (quad.length === 4) {
            const edgeColor = anchorLocked ? "#4ADE80" : "#0EB29A";
            ctx.strokeStyle = edgeColor;
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.moveTo(quad[0].x, quad[0].y);
            for (let i = 1; i < 4; i++) ctx.lineTo(quad[i].x, quad[i].y);
            ctx.closePath();
            ctx.stroke();

            const geom = computeQuadGeometry(quad, mmPerPx);

            // Edge measurement labels along top & left edges
            ctx.font = "bold 11px monospace";
            ctx.textAlign = "center";
            const topMid = {
              x: (quad[0].x + quad[1].x) / 2,
              y: (quad[0].y + quad[1].y) / 2 - 8,
            };
            const widthLabel =
              geom.calibrated && geom.width_mm ? `${geom.width_mm.toFixed(1)} mm` : `${geom.width_px.toFixed(0)} px`;
            ctx.fillStyle = "rgba(13, 25, 28, 0.85)";
            ctx.fillRect(topMid.x - 32, topMid.y - 11, 64, 15);
            ctx.fillStyle = edgeColor;
            ctx.fillText(widthLabel, topMid.x, topMid.y);

            const leftMid = {
              x: (quad[0].x + quad[3].x) / 2 + 28,
              y: (quad[0].y + quad[3].y) / 2,
            };
            const heightLabel =
              geom.calibrated && geom.height_mm ? `${geom.height_mm.toFixed(1)} mm` : `${geom.height_px.toFixed(0)} px`;
            ctx.fillStyle = "rgba(13, 25, 28, 0.85)";
            ctx.fillRect(leftMid.x - 30, leftMid.y - 11, 60, 15);
            ctx.fillStyle = edgeColor;
            ctx.fillText(heightLabel, leftMid.x, leftMid.y);

            // Corner nodes + optional degree readouts
            quad.forEach((p, idx) => {
              ctx.fillStyle = edgeColor;
              ctx.beginPath();
              ctx.arc(p.x, p.y, 5.5, 0, Math.PI * 2);
              ctx.fill();
              ctx.strokeStyle = "#041411";
              ctx.lineWidth = 1.5;
              ctx.stroke();

              if (showAngles) {
                const deg = geom.corner_angles_deg[idx] ?? 90;
                const tx = Math.min(VIEW_SIZE - 26, Math.max(24, p.x));
                const ty = p.y < 30 ? p.y + 18 : p.y - 10;
                ctx.fillStyle = "rgba(13, 25, 28, 0.8)";
                ctx.fillRect(tx - 18, ty - 10, 36, 13);
                ctx.fillStyle = "#F5FDFF";
                ctx.font = "10px monospace";
                ctx.fillText(`${deg.toFixed(0)}°`, tx, ty);
              }
            });
          }
        }
      }
      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [anchorLocked, cameraActive, isMirrored, mmPerPx, quad, showAngles, showGlareOverlay, showGrid]);

  const geom = computeQuadGeometry(quad, mmPerPx);

  return (
    <div className="min-h-dvh pb-28 bg-slate-50 dark:bg-[#0D191C] text-slate-900 dark:text-[#F5FDFF]">
      <HudHeader
        title="Live AR Visual Overlay"
        subtitle={`${surfaceName} · ${refLabel}`}
        backHref="/inspect"
      />

      <main className="px-4 py-4 max-w-2xl mx-auto space-y-4">
        {/* Live Camera / AR Viewport */}
        <ChamferedCard className="p-3 space-y-3">
          <div className="relative w-full aspect-square max-w-[360px] mx-auto rounded-2xl overflow-hidden bg-slate-950 border border-slate-200 dark:border-[#294044]">
            <video
              ref={videoRef}
              playsInline
              muted
              className={`absolute inset-0 w-full h-full object-cover ${
                isMirrored ? "scale-x-[-1]" : ""
              } ${cameraActive ? "opacity-100" : "opacity-0"}`}
            />
            {!cameraActive && thumbUrl && (
              <img
                src={thumbUrl}
                alt="Captured surface fallback"
                className="absolute inset-0 w-full h-full object-cover opacity-80"
              />
            )}
            <canvas
              ref={canvasRef}
              width={VIEW_SIZE}
              height={VIEW_SIZE}
              className="relative z-10 w-full h-full"
            />

            {/* Top HUD chips */}
            <div className="absolute top-2.5 left-2.5 right-2.5 z-20 flex items-center justify-between gap-2 pointer-events-none">
              <HudBadge variant={cameraActive ? "safe" : "warning"} dot>
                {cameraActive ? "Live Camera" : "Offline Preview"}
              </HudBadge>
              <HudBadge variant={anchorLocked ? "safe" : "teal"}>
                {anchorLocked ? "Quad Locked" : "Auto-Tracking"}
              </HudBadge>
            </div>
          </div>

          {/* Camera & Overlay Controls */}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <HudButton
              size="sm"
              variant={anchorLocked ? "safe" : "secondary"}
              onClick={() => setAnchorLocked((v) => !v)}
            >
              {anchorLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
              {anchorLocked ? "Locked" : "Lock Quad"}
            </HudButton>
            <HudButton
              size="sm"
              variant="secondary"
              onClick={() =>
                setFacingMode((m) => (m === "environment" ? "user" : "environment"))
              }
            >
              <SwitchCamera className="w-3.5 h-3.5" /> Flip Cam
            </HudButton>
            <HudButton size="sm" variant="secondary" onClick={() => setIsMirrored((v) => !v)}>
              <FlipHorizontal2 className="w-3.5 h-3.5" /> Mirror
            </HudButton>
            <HudButton
              size="sm"
              variant={showGrid ? "primary" : "ghost"}
              onClick={() => setShowGrid((v) => !v)}
            >
              <Grid3X3 className="w-3.5 h-3.5" /> Grid
            </HudButton>
            <HudButton
              size="sm"
              variant={showGlareOverlay ? "primary" : "ghost"}
              onClick={() => setShowGlareOverlay((v) => !v)}
            >
              <Sun className="w-3.5 h-3.5" /> Glare
            </HudButton>
          </div>
        </ChamferedCard>

        {/* Live Telemetry Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs font-mono">
          <ChamferedCard className="p-3">
            <div className="text-[10px] text-slate-500 dark:text-[#8C999A]">Dimensions</div>
            <div className="font-bold text-sm mt-0.5">
              {geom.calibrated && geom.width_mm && geom.height_mm
                ? `${geom.width_mm.toFixed(1)}×${geom.height_mm.toFixed(1)} mm`
                : `${geom.width_px.toFixed(0)}×${geom.height_px.toFixed(0)} px`}
            </div>
          </ChamferedCard>
          <ChamferedCard className="p-3">
            <div className="text-[10px] text-slate-500 dark:text-[#8C999A]">Squareness Err</div>
            <div className="font-bold text-sm mt-0.5">±{geom.squareness_err_deg.toFixed(2)}°</div>
          </ChamferedCard>
          <ChamferedCard className="p-3">
            <div className="text-[10px] text-slate-500 dark:text-[#8C999A]">Live Glare</div>
            <div
              className={`font-bold text-sm mt-0.5 ${
                liveStats.glarePct > 12 ? "text-amber-500" : "text-emerald-600 dark:text-[#4ADE80]"
              }`}
            >
              {liveStats.glarePct.toFixed(1)}%
            </div>
          </ChamferedCard>
          <ChamferedCard className="p-3">
            <div className="text-[10px] text-slate-500 dark:text-[#8C999A]">Exposure / σ</div>
            <div className="font-bold text-sm mt-0.5">
              {liveStats.meanLuma} / {liveStats.contrastStd}
            </div>
          </ChamferedCard>
        </div>

        {/* Navigation Actions */}
        <div className="grid grid-cols-3 gap-2">
          <HudButton variant="secondary" size="sm" onClick={() => router.push("/scan")}>
            <ScanLine className="w-3.5 h-3.5" /> Re-Scan
          </HudButton>
          <HudButton variant="secondary" size="sm" onClick={() => router.push("/measure")}>
            <Ruler className="w-3.5 h-3.5" /> Measure
          </HudButton>
          <HudButton variant="primary" size="sm" onClick={() => router.push("/inspect")}>
            <Sparkles className="w-3.5 h-3.5" /> Inspect <ArrowRight className="w-3.5 h-3.5" />
          </HudButton>
        </div>

        {!cameraActive && (
          <ChamferedCard variant="subtle" className="p-3 text-xs flex items-center gap-2">
            <Camera className="w-4 h-4 shrink-0" />
            <span>
              Camera inactive or permission denied — displaying last captured ROI preview with interactive calibration metrics.
            </span>
          </ChamferedCard>
        )}
      </main>
    </div>
  );
}
