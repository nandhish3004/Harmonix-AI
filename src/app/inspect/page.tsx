"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  Filter,
  Loader2,
  RefreshCw,
  ScanLine,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
} from "lucide-react";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { HudHeader } from "@/components/ui/HudHeader";
import { ChamferedCard } from "@/components/ui/ChamferedCard";
import { HudButton } from "@/components/ui/HudButton";
import { HudBadge } from "@/components/ui/HudBadge";
import { inspectSurfaceBackend } from "@/utils/aiClient";
import {
  DetectedDefect,
  InspectionTolerances,
  VisualInspectionResult,
  analyzeSurfacePixelsInBrowser,
  computeQuadGeometry,
  getStoredBoundary,
  getStoredCalibration,
  getStoredSurfaceProfile,
  getStoredTolerances,
  hasStoredScan,
} from "@/utils/visualInspection";
import { useAutoAdvance } from "@/context/autopilot";

type SeverityFilter = "all" | "high" | "medium" | "low";

const SEVERITY_COLOR: Record<DetectedDefect["severity"], string> = {
  high: "#FF4444",
  medium: "#F5C518",
  low: "#0EB29A",
};

function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(",");
  const mime = parts[0]?.match(/:(.*?);/)?.[1] || "image/jpeg";
  const binary = atob(parts[1] || "");
  const arr = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    arr[i] = binary.charCodeAt(i);
  }
  return new Blob([arr], { type: mime });
}

export default function InspectPage() {
  const router = useRouter();

  const [scanMissing, setScanMissing] = useState(false);
  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [tolerances, setTolerances] = useState<InspectionTolerances>(() => getStoredTolerances());
  const [result, setResult] = useState<VisualInspectionResult | null>(null);
  const [running, setRunning] = useState(true);
  useAutoAdvance(!running && result !== null, 4000);
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [showBoxes, setShowBoxes] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [selectedDefectId, setSelectedDefectId] = useState<string | null>(null);
  const [surfaceName, setSurfaceName] = useState<string>("Surface");

  const runInspection = useCallback(async (tolOverride?: InspectionTolerances) => {
    setRunning(true);
    const activeTol = tolOverride ?? getStoredTolerances();
    const quad = getStoredBoundary();
    const calib = getStoredCalibration();
    const geometry = computeQuadGeometry(quad, calib.mmPerPx);

    let src: string | null = null;
    try {
      src =
        localStorage.getItem("harmonix_scan_warped") ||
        localStorage.getItem("harmonix_scan_thumb");
    } catch {
      src = null;
    }

    if (!src) {
      // No captured image yet -> run cleanly on a synthetic neutral swatch so UI never crashes
      const canvas = document.createElement("canvas");
      canvas.width = 320;
      canvas.height = 240;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#1E2F34";
        ctx.fillRect(0, 0, 320, 240);
        const rgba = new Uint8ClampedArray(ctx.getImageData(0, 0, 320, 240).data);
        const res = analyzeSurfacePixelsInBrowser(rgba, 320, 240, geometry, activeTol);
        setResult(res);
      }
      setRunning(false);
      return;
    }

    setImageSrc(src);

    // 1. Try OpenCV FastAPI backend first
    try {
      const blob = dataUrlToBlob(src);
      const backendRes = await inspectSurfaceBackend(blob, {
        mmPerPx: calib.mmPerPx,
        isWarped: true,
        tolerances: activeTol,
      });
      if (backendRes) {
        const merged: VisualInspectionResult = {
          ...backendRes,
          geometry: {
            ...backendRes.geometry,
            // Preserve calibrated reference quad corners geometry if corners differ
            corner_angles_deg:
              backendRes.geometry.corner_angles_deg?.length === 4
                ? backendRes.geometry.corner_angles_deg
                : geometry.corner_angles_deg,
          },
          timestamp: new Date().toISOString(),
        };
        setResult(merged);
        try {
          localStorage.setItem("harmonix_inspection_result", JSON.stringify(merged));
        } catch {
          // ignore
        }
        setRunning(false);
        return;
      }
    } catch {
      // fall through to offline canvas analyzer
    }

    // 2. Offline browser-canvas pixel analyzer fallback
    await new Promise<void>((resolve) => {
      const img = new Image();
      img.onload = () => {
        const maxSide = 480;
        const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 320, img.naturalHeight || 240));
        const w = Math.max(64, Math.round((img.naturalWidth || 320) * scale));
        const h = Math.max(64, Math.round((img.naturalHeight || 240) * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(img, 0, 0, w, h);
          const rgba = new Uint8ClampedArray(ctx.getImageData(0, 0, w, h).data);
          const offlineRes = analyzeSurfacePixelsInBrowser(rgba, w, h, geometry, activeTol);
          setResult(offlineRes);
          try {
            localStorage.setItem("harmonix_inspection_result", JSON.stringify(offlineRes));
          } catch {
            // ignore
          }
        }
        resolve();
      };
      img.onerror = () => resolve();
      img.src = src!;
    });

    setRunning(false);
  }, []);

  useEffect(() => {
    setScanMissing(!hasStoredScan());
    setTolerances(getStoredTolerances());
    setSurfaceName(getStoredSurfaceProfile().name);
    void runInspection();
  }, [runInspection]);

  const defectTypes = useMemo(() => {
    if (!result) return [];
    return Array.from(new Set(result.defects.map((d) => d.type)));
  }, [result]);

  const filteredDefects = useMemo(() => {
    if (!result) return [];
    return result.defects.filter((d) => {
      if (severityFilter !== "all" && d.severity !== severityFilter) return false;
      if (typeFilter !== "all" && d.type !== typeFilter) return false;
      return true;
    });
  }, [result, severityFilter, typeFilter]);

  const selectedDefect = useMemo(
    () => result?.defects.find((d) => d.id === selectedDefectId) ?? filteredDefects[0] ?? null,
    [result, selectedDefectId, filteredDefects]
  );

  const handleToleranceChange = (key: keyof InspectionTolerances, value: number) => {
    const safe = Number.isFinite(value) && value >= 0 ? value : 0;
    setTolerances((prev) => {
      const next = { ...prev, [key]: safe };
      try {
        localStorage.setItem("harmonix_tolerances", JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const verdictPass = result?.summary.verdict === "PASS";

  return (
    <div className="min-h-dvh pb-28 bg-slate-50 dark:bg-[#0D191C] text-slate-900 dark:text-[#F5FDFF]">
      <HudHeader
        step="06"
        title="Surface Defect Inspection"
        subtitle={
          result
            ? `${result.summary.verdict} · ${result.summary.total_defects} defect(s) · ${result.uniformity.uniformity_pct.toFixed(1)}% uniform`
            : "Running OpenCV CIE-LAB & morphology scan..."
        }
        backHref="/measure"
      />

      <main className="px-4 py-4 max-w-2xl mx-auto space-y-4">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-[#8C999A]">
            <span className="uppercase tracking-wider">{surfaceName}</span>
            <span>Step 6 of 12 · Optical Defect Scan</span>
          </div>
          <ProgressBar
            label="Step 6 of 12: Optical Defect Scan"
            isLabelHidden
            value={6}
            max={12}
            variant={!result ? "accent" : verdictPass ? "success" : "error"}
          />
        </div>

        {scanMissing && (
          <ChamferedCard variant="danger" className="p-3.5 flex items-center justify-between gap-3">
            <span className="text-xs">
              No live capture stored. Scan a part first for real optical defect inspection.
            </span>
            <HudButton size="sm" variant="secondary" onClick={() => router.push("/scan")}>
              <ScanLine className="w-3.5 h-3.5" /> Scan Now
            </HudButton>
          </ChamferedCard>
        )}

        {/* Verdict Banner */}
        <ChamferedCard variant={verdictPass ? "safe" : "danger"} className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2.5">
              {running ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : verdictPass ? (
                <ShieldCheck className="w-5 h-5" />
              ) : (
                <ShieldAlert className="w-5 h-5" />
              )}
              <div>
                <div className="text-sm font-bold">
                  {running
                    ? "Analyzing Surface Morphology..."
                    : `Inspection ${result?.summary.verdict ?? "COMPLETE"}`}
                </div>
                <div className="text-[11px] font-mono opacity-80">
                  {result?.engine ?? "OpenCV Visual Metrology"}
                </div>
              </div>
            </div>

            {result && (
              <div className="flex items-center gap-2">
                <HudBadge variant={verdictPass ? "safe" : "danger"} dot>
                  Health {result.summary.health_score}/100
                </HudBadge>
                <HudButton
                  size="sm"
                  variant="ghost"
                  onClick={() => void runInspection(tolerances)}
                  disabled={running}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${running ? "animate-spin" : ""}`} />
                  Re-Scan
                </HudButton>
              </div>
            )}
          </div>

          {result && (
            <div className="grid grid-cols-4 gap-2 pt-1 text-center text-xs font-mono">
              <div className="p-2 rounded-xl bg-white/60 dark:bg-black/20">
                <div className="text-[10px] opacity-75">Defects</div>
                <div className="font-bold text-sm">{result.summary.total_defects}</div>
              </div>
              <div className="p-2 rounded-xl bg-white/60 dark:bg-black/20">
                <div className="text-[10px] opacity-75">High Sev</div>
                <div className="font-bold text-sm">{result.summary.high_severity}</div>
              </div>
              <div className="p-2 rounded-xl bg-white/60 dark:bg-black/20">
                <div className="text-[10px] opacity-75">Uniformity</div>
                <div className="font-bold text-sm">
                  {result.uniformity.uniformity_pct.toFixed(1)}%
                </div>
              </div>
              <div className="p-2 rounded-xl bg-white/60 dark:bg-black/20">
                <div className="text-[10px] opacity-75">Glare</div>
                <div className="font-bold text-sm">
                  {result.uniformity.glare_pct.toFixed(1)}%
                </div>
              </div>
            </div>
          )}
        </ChamferedCard>

        {/* Annotated Defect Overlay Canvas/SVG */}
        <ChamferedCard className="p-4 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-sky-600 dark:text-[#0EB29A]" />
              <h2 className="text-sm font-bold">Annotated Defect Overlay</h2>
            </div>
            <div className="flex items-center gap-2 text-[11px] font-mono">
              <button
                type="button"
                onClick={() => setShowBoxes((v) => !v)}
                className={`px-2.5 py-1 rounded-lg border ${
                  showBoxes
                    ? "bg-sky-600 text-white border-sky-600 dark:bg-[#0EB29A] dark:text-[#041411] dark:border-[#0EB29A]"
                    : "border-slate-200 dark:border-[#294044] text-slate-500"
                }`}
              >
                Boxes
              </button>
              <button
                type="button"
                onClick={() => setShowLabels((v) => !v)}
                className={`px-2.5 py-1 rounded-lg border ${
                  showLabels
                    ? "bg-sky-600 text-white border-sky-600 dark:bg-[#0EB29A] dark:text-[#041411] dark:border-[#0EB29A]"
                    : "border-slate-200 dark:border-[#294044] text-slate-500"
                }`}
              >
                Labels
              </button>
            </div>
          </div>

          <div className="relative w-full aspect-[4/3] rounded-xl overflow-hidden bg-slate-900 border border-slate-200 dark:border-[#294044]">
            {imageSrc ? (
              <img
                src={imageSrc}
                alt="Inspected surface"
                className="w-full h-full object-contain"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-xs font-mono text-slate-400">
                No captured ROI image
              </div>
            )}

            {showBoxes && (
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full pointer-events-auto"
              >
                {filteredDefects.map((d) => {
                  const color = SEVERITY_COLOR[d.severity];
                  const isSel = selectedDefect?.id === d.id;
                  const bx = d.bbox_norm.x * 100;
                  const by = d.bbox_norm.y * 100;
                  const bw = Math.max(2, d.bbox_norm.w * 100);
                  const bh = Math.max(2, d.bbox_norm.h * 100);
                  return (
                    <g
                      key={d.id}
                      onClick={() => setSelectedDefectId(d.id)}
                      className="cursor-pointer"
                    >
                      <rect
                        x={bx}
                        y={by}
                        width={bw}
                        height={bh}
                        fill="none"
                        stroke={color}
                        strokeWidth={isSel ? 1.1 : 0.65}
                        strokeDasharray={isSel ? undefined : "1.8 0.9"}
                      />
                      {showLabels && (
                        <g>
                          <rect
                            x={bx}
                            y={Math.max(0, by - 4.2)}
                            width={14}
                            height={4}
                            rx={0.8}
                            fill={color}
                          />
                          <text
                            x={bx + 1}
                            y={Math.max(3, by - 1.2)}
                            fill="#041411"
                            fontSize="2.7"
                            fontWeight="bold"
                            fontFamily="monospace"
                          >
                            {d.id} {d.type.slice(0, 4)}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}
              </svg>
            )}
          </div>

          {/* Severity & Type Filter Bar */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
            <Filter className="w-3.5 h-3.5 text-slate-400 mr-1" />
            {(["all", "high", "medium", "low"] as SeverityFilter[]).map((sev) => (
              <button
                key={sev}
                type="button"
                onClick={() => setSeverityFilter(sev)}
                className={`px-2.5 py-1 rounded-full border capitalize ${
                  severityFilter === sev
                    ? "bg-sky-600 text-white border-sky-600 dark:bg-[#0EB29A] dark:text-[#041411] dark:border-[#0EB29A] font-semibold"
                    : "border-slate-200 dark:border-[#294044] text-slate-600 dark:text-[#8C999A]"
                }`}
              >
                {sev}
              </button>
            ))}
            {defectTypes.length > 0 && (
              <>
                <span className="text-slate-300 dark:text-[#294044]">|</span>
                <button
                  type="button"
                  onClick={() => setTypeFilter("all")}
                  className={`px-2.5 py-1 rounded-full border ${
                    typeFilter === "all"
                      ? "bg-slate-800 text-white dark:bg-[#294044]"
                      : "border-slate-200 dark:border-[#294044] text-slate-500"
                  }`}
                >
                  All types
                </button>
                {defectTypes.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTypeFilter(t)}
                    className={`px-2.5 py-1 rounded-full border capitalize ${
                      typeFilter === t
                        ? "bg-slate-800 text-white dark:bg-[#294044]"
                        : "border-slate-200 dark:border-[#294044] text-slate-500"
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </>
            )}
          </div>

          {/* Selected Defect Details or Empty State */}
          {selectedDefect ? (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#101F23] border border-slate-200 dark:border-[#233A3D] flex items-center justify-between gap-3 text-xs">
              <div>
                <div className="flex items-center gap-2 font-bold">
                  <span className="font-mono">{selectedDefect.id}</span>
                  <span className="capitalize">{selectedDefect.type}</span>
                  <HudBadge
                    variant={
                      selectedDefect.severity === "high"
                        ? "danger"
                        : selectedDefect.severity === "medium"
                        ? "warning"
                        : "teal"
                    }
                  >
                    {selectedDefect.severity}
                  </HudBadge>
                </div>
                <div className="text-[11px] font-mono text-slate-500 dark:text-[#8C999A] mt-1">
                  Area:{" "}
                  {selectedDefect.area_mm2 !== null
                    ? `${selectedDefect.area_mm2.toFixed(2)} mm² (${selectedDefect.area_px} px²)`
                    : `${selectedDefect.area_px} px²`}{" "}
                  · Span:{" "}
                  {selectedDefect.length_mm !== null
                    ? `${selectedDefect.length_mm.toFixed(1)} mm`
                    : `${selectedDefect.length_px} px`}
                </div>
              </div>
              <div className="text-right font-mono shrink-0">
                <div className="font-bold">{selectedDefect.confidence}%</div>
                <div className="text-[10px] text-slate-400">Δ {selectedDefect.contrast}</div>
              </div>
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-[#0D2B1A]/60 border border-emerald-200 dark:border-[#4ADE80]/30 text-xs flex items-center gap-2 text-emerald-800 dark:text-[#DDF0C2]">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>No surface defects matched current filter criteria.</span>
            </div>
          )}
        </ChamferedCard>

        {/* CIE-LAB Uniformity & Specular Glare */}
        {result && (
          <ChamferedCard className="p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sun className="w-4 h-4 text-sky-600 dark:text-[#0EB29A]" />
                <h2 className="text-sm font-bold">CIE-LAB Color Uniformity & Glare</h2>
              </div>
              <div className="flex items-center gap-1.5 text-[11px] font-mono">
                <span
                  className="w-4 h-4 rounded-full border border-slate-300 dark:border-[#294044]"
                  style={{ backgroundColor: result.uniformity.dominant_hex }}
                />
                <span>{result.uniformity.dominant_hex}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono">
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#101F23] border border-slate-200 dark:border-[#233A3D]">
                <div className="text-[10px] text-slate-500 dark:text-[#8C999A]">Mean ΔE</div>
                <div className="font-bold mt-0.5">{result.uniformity.mean_delta_e.toFixed(2)}</div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#101F23] border border-slate-200 dark:border-[#233A3D]">
                <div className="text-[10px] text-slate-500 dark:text-[#8C999A]">P90 ΔE</div>
                <div className="font-bold mt-0.5">{result.uniformity.p90_delta_e.toFixed(2)}</div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#101F23] border border-slate-200 dark:border-[#233A3D]">
                <div className="text-[10px] text-slate-500 dark:text-[#8C999A]">Max ΔE</div>
                <div className="font-bold mt-0.5">{result.uniformity.max_delta_e.toFixed(2)}</div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#101F23] border border-slate-200 dark:border-[#233A3D]">
                <div className="text-[10px] text-slate-500 dark:text-[#8C999A]">Specular Glare</div>
                <div className="font-bold mt-0.5">{result.uniformity.glare_pct.toFixed(1)}%</div>
              </div>
            </div>
          </ChamferedCard>
        )}

        {/* Tolerance Checks & Threshold Adjuster */}
        {result && (
          <ChamferedCard className="p-4 space-y-3">
            <h2 className="text-sm font-bold">Pass / Fail Tolerance Gate</h2>
            <div className="space-y-2">
              {result.checks.map((chk) => (
                <div
                  key={chk.name}
                  className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#101F23] border border-slate-200 dark:border-[#233A3D] text-xs"
                >
                  <div>
                    <div className="font-semibold">{chk.name}</div>
                    <div className="text-[10px] font-mono text-slate-500 dark:text-[#8C999A]">
                      Limit: {chk.limit}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 font-mono">
                    <span className="font-bold">{chk.measured}</span>
                    <HudBadge variant={chk.passed ? "safe" : "danger"}>
                      {chk.passed ? "PASS" : "FAIL"}
                    </HudBadge>
                  </div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-3 gap-2 pt-2 text-xs">
              <label className="space-y-1">
                <span className="text-[10px] font-mono text-slate-500 dark:text-[#8C999A] block">
                  {result.geometry.calibrated ? "Max Defect (mm²)" : "Max Defect (px²)"}
                </span>
                <input
                  type="number"
                  min={0.1}
                  step={result.geometry.calibrated ? 0.5 : 25}
                  value={
                    result.geometry.calibrated ? tolerances.maxDefectMm2 : tolerances.maxDefectPx2
                  }
                  onChange={(e) =>
                    handleToleranceChange(
                      result.geometry.calibrated ? "maxDefectMm2" : "maxDefectPx2",
                      Number(e.target.value)
                    )
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#294044] bg-white dark:bg-[#101F23] font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] font-mono text-slate-500 dark:text-[#8C999A] block">
                  Min Uniformity (%)
                </span>
                <input
                  type="number"
                  min={10}
                  max={100}
                  step={1}
                  value={tolerances.minUniformityPct}
                  onChange={(e) =>
                    handleToleranceChange("minUniformityPct", Number(e.target.value))
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#294044] bg-white dark:bg-[#101F23] font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] font-mono text-slate-500 dark:text-[#8C999A] block">
                  Max Glare (%)
                </span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  step={1}
                  value={tolerances.maxGlarePct}
                  onChange={(e) => handleToleranceChange("maxGlarePct", Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#294044] bg-white dark:bg-[#101F23] font-mono"
                />
              </label>
            </div>
          </ChamferedCard>
        )}

        <div className="grid grid-cols-3 gap-2">
          <HudButton variant="secondary" size="sm" onClick={() => router.push("/viewport")}>
            <Eye className="w-4 h-4" /> 3D AR Grains
          </HudButton>
          <HudButton variant="secondary" size="sm" onClick={() => router.push("/tuner")}>
            Vibration Tests
          </HudButton>
          <HudButton variant="primary" size="sm" onClick={() => router.push("/export")}>
            <span>Report</span>
            <ArrowRight className="w-4 h-4" />
          </HudButton>
        </div>
      </main>
    </div>
  );
}
