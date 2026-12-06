"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
  Ruler,
  CornerUpRight,
  ScanLine,
  Sliders,
} from "lucide-react";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { HudHeader } from "@/components/ui/HudHeader";
import { ChamferedCard } from "@/components/ui/ChamferedCard";
import { HudButton } from "@/components/ui/HudButton";
import { HudBadge } from "@/components/ui/HudBadge";
import {
  REFERENCE_PRESETS,
  ReferencePresetId,
  ScaleCalibration,
  InspectionTolerances,
  Point2D,
  computeScaleCalibration,
  computeQuadGeometry,
  getStoredBoundary,
  getStoredCalibration,
  getStoredTolerances,
  getStoredSurfaceProfile,
  hasStoredScan,
} from "@/utils/visualInspection";
import { useAutoAdvance } from "@/context/autopilot";

export default function MeasurePage() {
  const router = useRouter();
  useAutoAdvance(true, 3500);

  const [scanMissing, setScanMissing] = useState(false);
  const [quad, setQuad] = useState<Point2D[]>(() => getStoredBoundary());
  const [presetId, setPresetId] = useState<ReferencePresetId>("uncalibrated");
  const [customMm, setCustomMm] = useState<number>(100);
  const [tolerances, setTolerances] = useState<InspectionTolerances>(() => getStoredTolerances());
  const [warpedThumb, setWarpedThumb] = useState<string | null>(null);
  const [surfaceName, setSurfaceName] = useState<string>("Surface");

  useEffect(() => {
    setScanMissing(!hasStoredScan());
    const storedQuad = getStoredBoundary();
    setQuad(storedQuad);

    const cal = getStoredCalibration();
    setPresetId(cal.presetId);
    if (cal.knownWidthMm && cal.knownWidthMm > 0) setCustomMm(cal.knownWidthMm);
    else if (cal.knownHeightMm && cal.knownHeightMm > 0) setCustomMm(cal.knownHeightMm);

    setTolerances(getStoredTolerances());
    setSurfaceName(getStoredSurfaceProfile().name);

    try {
      const img =
        localStorage.getItem("harmonix_scan_warped") ||
        localStorage.getItem("harmonix_scan_thumb");
      if (img) setWarpedThumb(img);
    } catch {
      // ignore
    }
  }, []);

  const calibration: ScaleCalibration = useMemo(
    () => computeScaleCalibration(quad, presetId, customMm),
    [quad, presetId, customMm]
  );

  const geometry = useMemo(
    () => computeQuadGeometry(quad, calibration.mmPerPx),
    [quad, calibration.mmPerPx]
  );

  // Persist calibration & tolerance updates cleanly
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      localStorage.setItem("harmonix_calibration", JSON.stringify(calibration));
      localStorage.setItem("harmonix_tolerances", JSON.stringify(tolerances));
    } catch {
      // ignore storage quota
    }
  }, [calibration, tolerances]);

  const squarenessPassed = geometry.squareness_err_deg <= tolerances.maxSquarenessDeg;

  const dimCheck = useMemo(() => {
    if (
      !geometry.calibrated ||
      geometry.width_mm === null ||
      geometry.height_mm === null ||
      tolerances.targetWidthMm <= 0 ||
      tolerances.targetHeightMm <= 0
    ) {
      return null;
    }
    const errW = Math.abs(geometry.width_mm - tolerances.targetWidthMm);
    const errH = Math.abs(geometry.height_mm - tolerances.targetHeightMm);
    const maxErr = Math.max(errW, errH);
    return {
      maxErr,
      passed: maxErr <= tolerances.dimTolMm,
    };
  }, [geometry, tolerances]);

  const updateTol = (key: keyof InspectionTolerances, value: number) => {
    const safe = Number.isFinite(value) && value >= 0 ? value : 0;
    setTolerances((prev) => ({ ...prev, [key]: safe }));
  };

  const activePreset = REFERENCE_PRESETS.find((p) => p.id === presetId) ?? REFERENCE_PRESETS[0];

  return (
    <div className="min-h-dvh pb-28 bg-slate-50 dark:bg-[#0D191C] text-slate-900 dark:text-[#F5FDFF]">
      <HudHeader
        step="05"
        title="Dimensional Metrology"
        subtitle={
          geometry.calibrated && geometry.width_mm && geometry.height_mm
            ? `${geometry.width_mm.toFixed(1)} × ${geometry.height_mm.toFixed(1)} mm · ${calibration.refLabel}`
            : `${geometry.width_px.toFixed(0)} × ${geometry.height_px.toFixed(0)} px · Uncalibrated scale`
        }
        backHref="/viewport"
      />

      <main className="px-4 py-4 max-w-2xl mx-auto space-y-4">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-[#8C999A]">
            <span className="uppercase tracking-wider">{surfaceName}</span>
            <span>Step 5 of 12 · Scale & Geometry</span>
          </div>
          <ProgressBar
            label="Step 5 of 12: Scale & Geometry"
            isLabelHidden
            value={5}
            max={12}
            variant={geometry.calibrated ? "success" : "warning"}
          />
        </div>

        {scanMissing && (
          <ChamferedCard variant="danger" className="p-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>No live scan found. Showing sample bounds until you capture an object.</span>
            </div>
            <HudButton size="sm" variant="secondary" onClick={() => router.push("/scan")}>
              <ScanLine className="w-3.5 h-3.5" /> Scan
            </HudButton>
          </ChamferedCard>
        )}

        {/* Scale Calibration Card */}
        <ChamferedCard
          variant={calibration.calibrated ? "safe" : "active"}
          className="p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Ruler className="w-4 h-4 text-sky-600 dark:text-[#0EB29A]" />
              <h2 className="text-sm font-bold">Real-World Scale Calibration (mm)</h2>
            </div>
            <HudBadge variant={calibration.calibrated ? "safe" : "warning"} dot>
              {calibration.calibrated && calibration.mmPerPx
                ? `${calibration.mmPerPx.toFixed(4)} mm/px`
                : "Uncalibrated (px)"}
            </HudBadge>
          </div>

          <p className="text-xs text-slate-600 dark:text-[#8C999A]">
            Choose a known reference object matching the locked quad or enter one measured edge length in mm. Leave uncalibrated for pixel/ratio inspection without assumed millimeters.
          </p>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {REFERENCE_PRESETS.map((preset) => {
              const selected = preset.id === presetId;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setPresetId(preset.id)}
                  className={`text-left px-3 py-2 rounded-xl border text-xs transition-all ${
                    selected
                      ? "bg-sky-600 text-white border-sky-600 dark:bg-[#0EB29A] dark:text-[#041411] dark:border-[#0EB29A] font-semibold shadow-sm"
                      : "bg-white dark:bg-[#101F23] border-slate-200 dark:border-[#294044] text-slate-700 dark:text-[#B8C7C9] hover:border-sky-400 dark:hover:border-[#0EB29A]/60"
                  }`}
                >
                  <div className="truncate">{preset.shortLabel}</div>
                  <div
                    className={`text-[10px] font-mono mt-0.5 truncate ${
                      selected ? "opacity-90" : "text-slate-400 dark:text-[#8C999A]"
                    }`}
                  >
                    {preset.id === "uncalibrated"
                      ? "px & ratio only"
                      : preset.id === "custom-width" || preset.id === "custom-height"
                      ? `${customMm} mm`
                      : preset.widthMm && preset.heightMm
                      ? `${preset.widthMm}×${preset.heightMm}`
                      : "reference"}
                  </div>
                </button>
              );
            })}
          </div>

          {(presetId === "custom-width" || presetId === "custom-height") && (
            <div className="flex items-center gap-3 pt-1">
              <label className="text-xs font-mono text-slate-600 dark:text-[#8C999A] shrink-0">
                {presetId === "custom-width" ? "Known Width (mm):" : "Known Height (mm):"}
              </label>
              <input
                type="number"
                min={1}
                step={0.5}
                value={customMm}
                onChange={(e) => setCustomMm(Math.max(1, Number(e.target.value) || 1))}
                className="w-28 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#294044] bg-white dark:bg-[#101F23] text-xs font-mono"
              />
            </div>
          )}

          <p className="text-[11px] font-mono text-slate-500 dark:text-[#8C999A]">
            {activePreset.note}
          </p>
        </ChamferedCard>

        {/* Rectified Preview + Quantitative Geometry */}
        <ChamferedCard className="p-4 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CornerUpRight className="w-4 h-4 text-sky-600 dark:text-[#0EB29A]" />
              <h2 className="text-sm font-bold">Perspective-Rectified Geometry</h2>
            </div>
            <HudBadge variant={squarenessPassed ? "safe" : "danger"}>
              {squarenessPassed ? "Squareness OK" : "Skew Alert"}
            </HudBadge>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 items-center">
            <div className="sm:col-span-2 relative aspect-[4/3] rounded-xl overflow-hidden bg-slate-900 border border-slate-200 dark:border-[#294044] flex items-center justify-center">
              {warpedThumb ? (
                <img
                  src={warpedThumb}
                  alt="Rectified workpiece preview"
                  className="w-full h-full object-contain"
                />
              ) : (
                <svg viewBox="0 0 360 360" className="w-full h-full">
                  <polygon
                    points={quad.map((p) => `${p.x},${p.y}`).join(" ")}
                    fill="rgba(14,178,154,0.18)"
                    stroke="#0EB29A"
                    strokeWidth="3"
                  />
                  {quad.map((p, idx) => (
                    <circle key={idx} cx={p.x} cy={p.y} r="7" fill="#0EB29A" />
                  ))}
                </svg>
              )}
              <div className="absolute bottom-1.5 left-1.5 px-2 py-0.5 rounded bg-black/75 text-[10px] font-mono text-[#0EB29A]">
                AR {geometry.aspect_ratio.toFixed(2)}:1
              </div>
            </div>

            <div className="sm:col-span-3 grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#101F23] border border-slate-200 dark:border-[#233A3D]">
                <div className="text-[10px] font-mono uppercase text-slate-500 dark:text-[#8C999A]">
                  Width × Height
                </div>
                <div className="font-mono font-bold text-sm mt-0.5">
                  {geometry.calibrated && geometry.width_mm && geometry.height_mm
                    ? `${geometry.width_mm.toFixed(1)} × ${geometry.height_mm.toFixed(1)} mm`
                    : `${geometry.width_px.toFixed(0)} × ${geometry.height_px.toFixed(0)} px`}
                </div>
                <div className="text-[10px] font-mono text-slate-400 dark:text-[#8C999A]">
                  {geometry.calibrated
                    ? `${geometry.width_px.toFixed(0)} × ${geometry.height_px.toFixed(0)} px`
                    : "Uncalibrated pixels"}
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#101F23] border border-slate-200 dark:border-[#233A3D]">
                <div className="text-[10px] font-mono uppercase text-slate-500 dark:text-[#8C999A]">
                  Surface Area
                </div>
                <div className="font-mono font-bold text-sm mt-0.5">
                  {geometry.calibrated && geometry.area_mm2
                    ? `${geometry.area_mm2.toFixed(1)} mm²`
                    : `${Math.round(geometry.area_px2)} px²`}
                </div>
                <div className="text-[10px] font-mono text-slate-400 dark:text-[#8C999A]">
                  {geometry.calibrated && geometry.perimeter_mm
                    ? `Perim: ${geometry.perimeter_mm.toFixed(1)} mm`
                    : `Diag Δ ${geometry.diag_asym_pct.toFixed(1)}%`}
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#101F23] border border-slate-200 dark:border-[#233A3D]">
                <div className="text-[10px] font-mono uppercase text-slate-500 dark:text-[#8C999A]">
                  Squareness Err
                </div>
                <div
                  className={`font-mono font-bold text-sm mt-0.5 ${
                    squarenessPassed
                      ? "text-emerald-600 dark:text-[#4ADE80]"
                      : "text-red-600 dark:text-[#FF4444]"
                  }`}
                >
                  ±{geometry.squareness_err_deg.toFixed(2)}°
                </div>
                <div className="text-[10px] font-mono text-slate-400 dark:text-[#8C999A]">
                  Limit ≤ {tolerances.maxSquarenessDeg.toFixed(1)}°
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#101F23] border border-slate-200 dark:border-[#233A3D]">
                <div className="text-[10px] font-mono uppercase text-slate-500 dark:text-[#8C999A]">
                  Diagonal Asym
                </div>
                <div className="font-mono font-bold text-sm mt-0.5">
                  {geometry.diag_asym_pct.toFixed(2)}%
                </div>
                <div className="text-[10px] font-mono text-slate-400 dark:text-[#8C999A]">
                  {geometry.calibrated && geometry.diag1_mm && geometry.diag2_mm
                    ? `${geometry.diag1_mm.toFixed(1)} / ${geometry.diag2_mm.toFixed(1)} mm`
                    : `${geometry.diag1_px.toFixed(0)} / ${geometry.diag2_px.toFixed(0)} px`}
                </div>
              </div>
            </div>
          </div>

          {/* 4 Corner Angles */}
          <div className="grid grid-cols-4 gap-2 pt-1">
            {geometry.corner_angles_deg.map((deg, idx) => {
              const dev = Math.abs(deg - 90);
              return (
                <div
                  key={idx}
                  className="px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-[#101F23] border border-slate-200 dark:border-[#233A3D] text-center"
                >
                  <div className="text-[10px] font-mono text-slate-500 dark:text-[#8C999A]">
                    Corner P{idx + 1}
                  </div>
                  <div className="font-mono font-bold text-xs mt-0.5">{deg.toFixed(1)}°</div>
                  <div className="text-[10px] font-mono text-slate-400 dark:text-[#8C999A]">
                    Δ {dev.toFixed(1)}°
                  </div>
                </div>
              );
            })}
          </div>
        </ChamferedCard>

        {/* Dimensional & Geometric Tolerances */}
        <ChamferedCard className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-sky-600 dark:text-[#0EB29A]" />
              <h2 className="text-sm font-bold">Geometric & Dimensional Tolerances</h2>
            </div>
            {dimCheck && (
              <HudBadge variant={dimCheck.passed ? "safe" : "danger"} dot>
                {dimCheck.passed
                  ? `Within ±${tolerances.dimTolMm} mm`
                  : `Out by ${dimCheck.maxErr.toFixed(2)} mm`}
              </HudBadge>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <label className="space-y-1">
              <span className="text-[10px] font-mono text-slate-500 dark:text-[#8C999A] block">
                Max Squareness (°)
              </span>
              <input
                type="number"
                step={0.5}
                min={0.5}
                value={tolerances.maxSquarenessDeg}
                onChange={(e) => updateTol("maxSquarenessDeg", Number(e.target.value))}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#294044] bg-white dark:bg-[#101F23] font-mono"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[10px] font-mono text-slate-500 dark:text-[#8C999A] block">
                Target Width (mm)
              </span>
              <input
                type="number"
                step={0.5}
                min={0}
                placeholder="Optional"
                value={tolerances.targetWidthMm || ""}
                onChange={(e) => updateTol("targetWidthMm", Number(e.target.value))}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#294044] bg-white dark:bg-[#101F23] font-mono"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[10px] font-mono text-slate-500 dark:text-[#8C999A] block">
                Target Height (mm)
              </span>
              <input
                type="number"
                step={0.5}
                min={0}
                placeholder="Optional"
                value={tolerances.targetHeightMm || ""}
                onChange={(e) => updateTol("targetHeightMm", Number(e.target.value))}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#294044] bg-white dark:bg-[#101F23] font-mono"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[10px] font-mono text-slate-500 dark:text-[#8C999A] block">
                Dim Tol ± (mm)
              </span>
              <input
                type="number"
                step={0.1}
                min={0.1}
                value={tolerances.dimTolMm}
                onChange={(e) => updateTol("dimTolMm", Number(e.target.value))}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#294044] bg-white dark:bg-[#101F23] font-mono"
              />
            </label>
          </div>

          <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500 dark:text-[#8C999A]">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-[#4ADE80]" />
            <span>
              Set Target Width & Height (when calibrated) to enforce dimensional Pass/Fail checks.
            </span>
          </div>
        </ChamferedCard>

        <HudButton
          variant="primary"
          size="lg"
          fullWidth
          onClick={() => router.push("/inspect")}
        >
          <span>Run Surface Defect Inspection</span>
          <ArrowRight className="w-4 h-4" />
        </HudButton>
      </main>
    </div>
  );
}
