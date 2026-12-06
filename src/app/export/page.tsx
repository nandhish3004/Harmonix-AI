"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  CheckCircle2,
  AlertTriangle,
  CloudUpload,
  FileCode,
  FileJson,
  FileSpreadsheet,
  FileText,
  Layers,
  Ruler,
  RotateCcw,
  ScanLine,
  Share2,
  ShieldCheck,
} from "lucide-react";
import { HudHeader } from "@/components/ui/HudHeader";
import { ChamferedCard } from "@/components/ui/ChamferedCard";
import { HudButton } from "@/components/ui/HudButton";
import { HudBadge } from "@/components/ui/HudBadge";
import { createClient } from "@/utils/supabase/client";
import {
  VisualInspectionResult,
  Point2D,
  DetectedDefect,
  InspectionTolerances,
  analyzeSurfacePixelsInBrowser,
  buildInspectionReport,
  computeQuadGeometry,
  getStoredBoundary,
  getStoredCalibration,
  getStoredInspectionResult,
  getStoredSurfaceProfile,
  getStoredTolerances,
  hasStoredScan,
} from "@/utils/visualInspection";
import { inspectSurfaceBackend } from "@/utils/aiClient";
import {
  evalPlateMechanics,
  getStoredActiveMode,
  getStoredMaterial,
  getStoredPlateGeometry,
  getStoredStandoffs,
  getStoredThickness,
} from "@/utils/physics";

const INITIAL_BOUNDARY: Point2D[] = [
  { x: 55, y: 55, label: "P1" },
  { x: 305, y: 55, label: "P2" },
  { x: 305, y: 315, label: "P3" },
  { x: 55, y: 315, label: "P4" },
];

function syncInspectionWithCurrentState(
  stored: VisualInspectionResult,
  quad: Point2D[],
  mmPerPx: number | null,
  tol: InspectionTolerances
): VisualInspectionResult {
  const calibrated = mmPerPx !== null && Number.isFinite(mmPerPx) && mmPerPx > 0;
  const freshGeom = computeQuadGeometry(
    quad,
    calibrated ? mmPerPx : null,
    stored.geometry?.straightness_rmse_px ?? 0
  );
  const syncedDefects: DetectedDefect[] = (stored.defects ?? []).map((d) => ({
    ...d,
    area_mm2:
      calibrated && mmPerPx
        ? Number((d.area_px * mmPerPx * mmPerPx).toFixed(3))
        : null,
    length_mm:
      calibrated && mmPerPx
        ? Number((d.length_px * mmPerPx).toFixed(2))
        : null,
  }));
  const uniformity = stored.uniformity ?? {
    uniformity_pct: 100,
    mean_delta_e: 0,
    p90_delta_e: 0,
    max_delta_e: 0,
    glare_pct: 0,
    dominant_hex: "#1E293B",
  };
  return buildInspectionReport(
    stored.engine || "Surface Quality Engine",
    freshGeom,
    uniformity,
    syncedDefects,
    tol
  );
}

async function loadImagePixels(
  dataUrl: string
): Promise<{ blob: Blob; rgba: Uint8ClampedArray; width: number; height: number } | null> {
  try {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    const img = new Image();
    img.src = dataUrl;
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Image decode failed"));
    });
    const maxDim = 512;
    const scale = Math.min(1, maxDim / Math.max(1, img.naturalWidth, img.naturalHeight));
    const width = Math.max(32, Math.round(img.naturalWidth * scale));
    const height = Math.max(32, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, width, height);
    const imgData = ctx.getImageData(0, 0, width, height);
    return { blob, rgba: imgData.data, width, height };
  } catch {
    return null;
  }
}

export default function VisualInspectionReportPage() {
  const router = useRouter();

  const [certId, setCertId] = useState("HX-2026-VIS01");
  const [generatedAt, setGeneratedAt] = useState("");
  const [projectName, setProjectName] = useState("Workpiece Visual Audit #01");
  const [inspectorName, setInspectorName] = useState("Lead QA Inspector");

  const [scanPresent, setScanPresent] = useState(true);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [surfaceName, setSurfaceName] = useState("FR-4 / PCB Laminate");
  const [refLabel, setRefLabel] = useState("Uncalibrated (px)");
  const [thicknessMm, setThicknessMm] = useState<number>(1.6);
  const [boundary, setBoundary] = useState<Point2D[]>(INITIAL_BOUNDARY);
  const [inspection, setInspection] = useState<VisualInspectionResult | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [modalSummary, setModalSummary] = useState<{
    modeIndices: string;
    modeName: string;
    freqHz: number;
    peakStressMpa: number;
    safetyScore: number;
  }>({
    modeIndices: "(2, 2)",
    modeName: "Radial Cross",
    freqHz: 740,
    peakStressMpa: 42.5,
    safetyScore: 88,
  });

  const [isSyncingSupabase, setIsSyncingSupabase] = useState(false);
  const [syncStatus, setSyncStatus] = useState<"idle" | "synced" | "error">("idle");
  const [syncError, setSyncError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const now = new Date();
    setGeneratedAt(now.toISOString().replace("T", " ").slice(0, 19) + " UTC");
    setCertId(`HX-${now.getFullYear()}-${String(Math.floor(1000 + (now.getTime() % 9000)))}V`);

    setScanPresent(hasStoredScan());
    const quad = getStoredBoundary();
    const cal = getStoredCalibration();
    const tol = getStoredTolerances();
    const prof = getStoredSurfaceProfile();

    setBoundary(quad);
    setSurfaceName(prof.name);
    setRefLabel(cal.refLabel);

    let thumb: string | null = null;
    try {
      thumb =
        localStorage.getItem("harmonix_scan_warped") ||
        localStorage.getItem("harmonix_scan_thumb");
      if (thumb) setThumbUrl(thumb);
    } catch {
      // ignore
    }

    // Populate Chladni modal & structural test telemetry if present
    try {
      const mat = getStoredMaterial();
      const thick = getStoredThickness();
      setThicknessMm(thick);
      const geo = getStoredPlateGeometry();
      const mode = getStoredActiveMode();
      const standoffs = getStoredStandoffs().map((s) => ({ nx: s.x / 360, ny: s.y / 320 }));
      const mech = evalPlateMechanics(0.5, 0.5, mode.m, mode.n, mat, thick, geo.areaMm2, geo.aspectRatio, standoffs);
      const savedScore = Number(localStorage.getItem("harmonix_safety_score"));
      const measHz = Number(localStorage.getItem("harmonix_measured_freq"));
      setModalSummary({
        modeIndices: mode.indices,
        modeName: mode.name,
        freqHz: Number.isFinite(measHz) && measHz > 40 ? Number(measHz.toFixed(1)) : mode.freqHz,
        peakStressMpa: Number(mech.vonMisesMpa.toFixed(1)),
        safetyScore: Number.isFinite(savedScore) && savedScore > 0 ? savedScore : 88,
      });
    } catch {
      // ignore
    }

    const mmPerPx = cal.calibrated ? cal.mmPerPx : null;
    const storedRes = getStoredInspectionResult();
    if (storedRes) {
      setInspection(syncInspectionWithCurrentState(storedRes, quad, mmPerPx, tol));
      return () => {
        cancelled = true;
      };
    }

    // Auto-run surface inspection if a captured workpiece image exists without cached /inspect result
    if (thumb) {
      setIsAnalyzing(true);
      (async () => {
        const decoded = await loadImagePixels(thumb!);
        if (cancelled) return;
        if (decoded) {
          let result: VisualInspectionResult | null = await inspectSurfaceBackend(decoded.blob, {
            mmPerPx,
            isWarped: true,
            corners: quad.map((p) => ({ x: p.x, y: p.y })),
            tolerances: tol,
          });
          if (!result) {
            const baseGeom = computeQuadGeometry(quad, mmPerPx);
            result = analyzeSurfacePixelsInBrowser(
              decoded.rgba,
              decoded.width,
              decoded.height,
              baseGeom,
              tol
            );
          }
          if (cancelled) return;
          const synced = syncInspectionWithCurrentState(result, quad, mmPerPx, tol);
          try {
            localStorage.setItem("harmonix_inspection_result", JSON.stringify(synced));
          } catch {
            // ignore storage quota errors
          }
          setInspection(synced);
          setIsAnalyzing(false);
          return;
        }
        setIsAnalyzing(false);
      })();
      return () => {
        cancelled = true;
      };
    }

    // Fallback: geometric-only baseline when no image is stored
    const geom = computeQuadGeometry(quad, mmPerPx);
    const squareOk = geom.squareness_err_deg <= tol.maxSquarenessDeg;
    setInspection({
      engine: "Geometry-Only Baseline (Capture scan & run Surface Inspect for full QC)",
      geometry: geom,
      uniformity: {
        uniformity_pct: 100,
        mean_delta_e: 0,
        p90_delta_e: 0,
        max_delta_e: 0,
        glare_pct: 0,
        dominant_hex: "#1E293B",
      },
      defects: [],
      summary: {
        verdict: squareOk ? "PASS" : "FAIL",
        health_score: squareOk ? 90 : 60,
        total_defects: 0,
        high_severity: 0,
        medium_severity: 0,
        total_defect_px2: 0,
        total_defect_mm2: geom.calibrated ? 0 : null,
      },
      checks: [
        {
          name: "Corner Squareness",
          measured: `±${geom.squareness_err_deg.toFixed(1)}°`,
          limit: `<= ±${tol.maxSquarenessDeg.toFixed(1)}°`,
          passed: squareOk,
        },
      ],
      timestamp: now.toISOString(),
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const svgNormPoints = useMemo(() => {
    if (!boundary.length) return INITIAL_BOUNDARY;
    const xs = boundary.map((p) => p.x);
    const ys = boundary.map((p) => p.y);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const maxX = Math.max(...xs);
    const maxY = Math.max(...ys);
    const span = Math.max(1, maxX - minX, maxY - minY);
    return boundary.map((p) => ({
      x: Number((12 + ((p.x - minX) / span) * 96).toFixed(1)),
      y: Number((12 + ((p.y - minY) / span) * 96).toFixed(1)),
    }));
  }, [boundary]);

  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleExportJson = () => {
    const payload = {
      certificateId: certId,
      generatedAt,
      projectName,
      inspectorName,
      surfaceProfile: surfaceName,
      thicknessMm,
      calibration: refLabel,
      boundaryVerticesPx: boundary,
      inspection,
      chladniDiagnostics: modalSummary,
    };
    triggerDownload(
      new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }),
      `${certId}-VISUAL-INSPECTION.json`
    );
  };

  const handleExportCsv = () => {
    const lines = [
      "defect_id,type,severity,area_px,area_mm2,length_px,length_mm,contrast,confidence",
      ...(inspection?.defects ?? []).map((d) =>
        [
          d.id,
          d.type,
          d.severity,
          d.area_px,
          d.area_mm2 ?? "",
          d.length_px,
          d.length_mm ?? "",
          d.contrast,
          d.confidence,
        ].join(",")
      ),
    ];
    triggerDownload(
      new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" }),
      `${certId}-DEFECT-LOG.csv`
    );
  };

  const handleExportDxf = () => {
    if (!boundary.length) return;
    const geom = inspection?.geometry;
    const scale = geom?.calibrated && geom.mm_per_px ? geom.mm_per_px : 1;
    const minX = Math.min(...boundary.map((p) => p.x));
    const maxY = Math.max(...boundary.map((p) => p.y));
    const entities = boundary
      .map((p, idx) => {
        const next = boundary[(idx + 1) % boundary.length];
        const x1 = ((p.x - minX) * scale).toFixed(3);
        const y1 = ((maxY - p.y) * scale).toFixed(3);
        const x2 = ((next.x - minX) * scale).toFixed(3);
        const y2 = ((maxY - next.y) * scale).toFixed(3);
        return `0\nLINE\n8\nOUTLINE\n10\n${x1}\n20\n${y1}\n30\n0.0\n11\n${x2}\n21\n${y2}\n31\n0.0`;
      })
      .join("\n");
    const dxf = `0\nSECTION\n2\nENTITIES\n${entities}\n0\nENDSEC\n0\nEOF\n`;
    triggerDownload(
      new Blob([dxf], { type: "application/dxf" }),
      `${certId}-OUTLINE.dxf`
    );
  };

  const handleSyncToSupabase = async () => {
    setIsSyncingSupabase(true);
    setSyncError(null);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        setSyncError("Not signed in — report stays available for local JSON, CSV, DXF, and PDF export.");
        setSyncStatus("error");
        return;
      }

      const { data: scanData, error: scanError } = await (supabase
        .from("workpiece_scans") as any)
        .insert({
          user_id: user.id,
          name: `${certId} — ${projectName}`,
          material_type: surfaceName,
          thickness_mm: thicknessMm,
          boundary_polygon: boundary,
        } as any)
        .select()
        .single();

      if (scanError) throw scanError;

      const { error: sessionError } = await (supabase
        .from("inspection_sessions") as any)
        .insert({
          scan_id: scanData?.id,
          peak_frequency_hz: modalSummary.freqHz,
          active_mode: `${modalSummary.modeIndices} ${modalSummary.modeName} (${refLabel})`,
          vibration_score: inspection?.summary.health_score ?? modalSummary.safetyScore ?? 0,
          defect_detected: inspection?.summary.verdict === "FAIL",
        } as any);

      if (sessionError) throw sessionError;
      setSyncStatus("synced");
    } catch (err: unknown) {
      setSyncError(err instanceof Error ? err.message : "Cloud sync failed.");
      setSyncStatus("error");
    } finally {
      setIsSyncingSupabase(false);
    }
  };

  const isLoadingReport = isAnalyzing || inspection === null;
  const verdictPass = !isLoadingReport && inspection.summary.verdict !== "FAIL";
  const geom = inspection?.geometry;

  return (
    <div className="min-h-screen pb-28 bg-slate-50 dark:bg-[#0D191C] text-slate-900 dark:text-[#F5FDFF] flex flex-col print:bg-white print:text-black">
      <div className="print:hidden">
        <HudHeader
          title="Final Report"
          step="12"
          subtitle="Visual Metrology & Structural QC"
          backHref="/inspect"
          rightAction={
            <HudBadge variant={isLoadingReport ? "neutral" : verdictPass ? "safe" : "danger"} dot>
              {isLoadingReport ? "ANALYZING" : inspection.summary.verdict}
            </HudBadge>
          }
        />
      </div>

      <main className="p-4 max-w-2xl w-full mx-auto space-y-4 flex-1 flex flex-col">
        {!scanPresent && (
          <ChamferedCard variant="danger" className="p-3.5 flex items-center justify-between gap-2 print:hidden">
            <span className="text-xs">No live workpiece scan stored. Capture one to generate a certified inspection report.</span>
            <HudButton size="sm" variant="secondary" onClick={() => router.push("/scan")}>
              <ScanLine className="w-3.5 h-3.5" /> Scan
            </HudButton>
          </ChamferedCard>
        )}

        {/* Verdict Hero Banner */}
        <ChamferedCard
          variant={isLoadingReport ? "default" : verdictPass ? "safe" : "danger"}
          className="p-4 print:bg-slate-50 print:text-slate-900 print:border-slate-300"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-[10px] font-mono uppercase text-slate-600 dark:text-[#8C999A]">
                {certId} · {generatedAt}
              </div>
              <div
                className={`text-xl font-extrabold flex items-center gap-2 mt-1 ${
                  isLoadingReport
                    ? "text-slate-900 dark:text-[#F5FDFF]"
                    : verdictPass
                      ? "text-emerald-700 dark:text-[#4ADE80]"
                      : "text-red-700 dark:text-[#FF4444]"
                }`}
              >
                {isLoadingReport ? (
                  <ScanLine className="w-6 h-6 animate-pulse shrink-0" />
                ) : verdictPass ? (
                  <CheckCircle2 className="w-6 h-6 shrink-0" />
                ) : (
                  <AlertTriangle className="w-6 h-6 shrink-0" />
                )}
                <span>
                  VERDICT: {isLoadingReport ? "ANALYZING..." : inspection.summary.verdict}
                </span>
              </div>
              <div className="text-xs text-slate-700 dark:text-[#B5C4BE] mt-1">
                {isLoadingReport ? "Computing surface uniformity and tolerances..." : inspection.engine}
              </div>
            </div>
            <div className="text-right font-mono shrink-0">
              <div
                className={`text-2xl font-black ${
                  isLoadingReport
                    ? "text-slate-900 dark:text-[#F5FDFF]"
                    : verdictPass
                      ? "text-emerald-700 dark:text-[#4ADE80]"
                      : "text-red-700 dark:text-[#FF4444]"
                }`}
              >
                {isLoadingReport ? "—" : inspection.summary.health_score}
              </div>
              <div className="text-[10px] uppercase text-slate-600 dark:text-[#8C999A]">Health / 100</div>
            </div>
          </div>
        </ChamferedCard>

        {/* Editable Metadata */}
        <ChamferedCard className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-[10px] font-mono text-slate-500 dark:text-[#8C999A] block">
              PROJECT / PART LOT
            </span>
            <input
              type="text"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#294044] bg-slate-50 dark:bg-[#101F23] font-semibold"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[10px] font-mono text-slate-500 dark:text-[#8C999A] block">
              INSPECTOR
            </span>
            <input
              type="text"
              value={inspectorName}
              onChange={(e) => setInspectorName(e.target.value)}
              className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#294044] bg-slate-50 dark:bg-[#101F23] font-semibold"
            />
          </label>
        </ChamferedCard>

        {/* Section 1: Geometric Metrology */}
        <ChamferedCard className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-mono font-bold text-sky-700 dark:text-[#0EB29A] uppercase">
              <Ruler className="w-4 h-4" />
              <span>1. Measured Geometry ({geom?.calibrated ? "Calibrated" : "Uncalibrated"})</span>
            </div>
            <HudBadge variant={geom?.calibrated ? "safe" : "warning"}>{refLabel}</HudBadge>
          </div>

          <div className="flex items-center gap-3">
            {thumbUrl ? (
              <img
                src={thumbUrl}
                alt="Inspected surface"
                className="w-20 h-20 rounded-xl object-cover border border-slate-200 dark:border-[#294044] shrink-0"
              />
            ) : (
              <div className="w-20 h-20 rounded-xl bg-slate-100 dark:bg-[#101F23] border border-slate-200 dark:border-[#294044] flex items-center justify-center text-[10px] font-mono text-slate-400 shrink-0">
                No crop
              </div>
            )}
            <svg
              viewBox="0 0 120 120"
              className="w-20 h-20 rounded-xl bg-slate-50 dark:bg-[#101F23] border border-slate-200 dark:border-[#294044] shrink-0"
            >
              <polygon
                points={svgNormPoints.map((p) => `${p.x},${p.y}`).join(" ")}
                fill="rgba(14, 178, 154, 0.2)"
                stroke="#0EB29A"
                strokeWidth="2.5"
              />
              {svgNormPoints.map((pt, i) => (
                <circle key={i} cx={pt.x} cy={pt.y} r="3" fill="#0EB29A" />
              ))}
            </svg>

            <div className="grid grid-cols-2 gap-1.5 flex-1 text-[11px] font-mono">
              <div>
                <span className="text-slate-500 block text-[9px]">WIDTH × HEIGHT</span>
                <span className="font-bold">
                  {!geom
                    ? "—"
                    : geom.calibrated && geom.width_mm && geom.height_mm
                      ? `${geom.width_mm.toFixed(1)} × ${geom.height_mm.toFixed(1)} mm`
                      : `${(geom.width_px ?? 0).toFixed(0)} × ${(geom.height_px ?? 0).toFixed(0)} px`}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block text-[9px]">AREA</span>
                <span className="font-bold">
                  {!geom
                    ? "—"
                    : geom.calibrated && geom.area_mm2
                      ? `${geom.area_mm2.toFixed(1)} mm²`
                      : `${Math.round(geom.area_px2 ?? 0)} px²`}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block text-[9px]">SQUARENESS ERR</span>
                <span className="font-bold">
                  {geom && Number.isFinite(geom.squareness_err_deg)
                    ? `±${geom.squareness_err_deg.toFixed(2)}°`
                    : "—"}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block text-[9px]">ASPECT RATIO</span>
                <span className="font-bold">
                  {geom && Number.isFinite(geom.aspect_ratio)
                    ? `${geom.aspect_ratio.toFixed(2)}:1`
                    : "—"}
                </span>
              </div>
            </div>
          </div>
        </ChamferedCard>

        {/* Section 2: Optical Uniformity & Defects */}
        <ChamferedCard className="p-4 space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-mono font-bold text-sky-700 dark:text-[#0EB29A] uppercase">
            <Layers className="w-4 h-4" />
            <span>2. Surface Finish &amp; Defect Summary ({surfaceName})</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono">
            <div className="p-2 rounded-lg bg-slate-50 dark:bg-[#101F23] print:bg-slate-50 print:text-slate-900">
              <span className="text-[9px] text-slate-500 block">UNIFORMITY</span>
              <span className="font-bold">
                {Number.isFinite(inspection?.uniformity?.uniformity_pct)
                  ? `${inspection!.uniformity.uniformity_pct.toFixed(1)}%`
                  : "—"}
              </span>
            </div>
            <div className="p-2 rounded-lg bg-slate-50 dark:bg-[#101F23] print:bg-slate-50 print:text-slate-900">
              <span className="text-[9px] text-slate-500 block">MEAN / P90 ΔE</span>
              <span className="font-bold">
                {Number.isFinite(inspection?.uniformity?.mean_delta_e) &&
                Number.isFinite(inspection?.uniformity?.p90_delta_e)
                  ? `${inspection!.uniformity.mean_delta_e.toFixed(1)} / ${inspection!.uniformity.p90_delta_e.toFixed(1)}`
                  : "—"}
              </span>
            </div>
            <div className="p-2 rounded-lg bg-slate-50 dark:bg-[#101F23] print:bg-slate-50 print:text-slate-900">
              <span className="text-[9px] text-slate-500 block">SPECULAR GLARE</span>
              <span className="font-bold">
                {Number.isFinite(inspection?.uniformity?.glare_pct)
                  ? `${inspection!.uniformity.glare_pct.toFixed(1)}%`
                  : "—"}
              </span>
            </div>
            <div className="p-2 rounded-lg bg-slate-50 dark:bg-[#101F23] print:bg-slate-50 print:text-slate-900">
              <span className="text-[9px] text-slate-500 block">DEFECTS FOUND</span>
              <span className="font-bold">
                {inspection
                  ? `${inspection.summary.total_defects ?? 0} (${inspection.summary.high_severity ?? 0} high)`
                  : "—"}
              </span>
            </div>
          </div>
        </ChamferedCard>

        {/* Section 3: Tolerance Pass / Fail Table */}
        <ChamferedCard className="p-4 space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-mono font-bold text-sky-700 dark:text-[#0EB29A] uppercase">
            <ShieldCheck className="w-4 h-4" />
            <span>3. Quality Gate Results</span>
          </div>
          <div className="space-y-1.5 text-xs font-mono">
            {(inspection?.checks ?? []).map((c) => (
              <div
                key={c.name}
                className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#101F23] print:bg-slate-50 print:text-slate-900"
              >
                <span>
                  {c.name} <span className="opacity-60">({c.limit})</span>
                </span>
                <span className={c.passed ? "text-emerald-600 dark:text-[#4ADE80] font-bold print:text-emerald-700" : "text-red-500 font-bold print:text-red-700"}>
                  {c.measured} · {c.passed ? "PASS" : "FAIL"}
                </span>
              </div>
            ))}
          </div>
        </ChamferedCard>

        {/* Section 4: Chladni Modal & Structural Tests */}
        <ChamferedCard className="p-4 space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-mono font-bold text-sky-700 dark:text-[#0EB29A] uppercase">
            <Activity className="w-4 h-4" />
            <span>4. Chladni Grains &amp; Structural Diagnostics</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono">
            <div className="p-2 rounded-lg bg-slate-50 dark:bg-[#101F23] print:bg-slate-50 print:text-slate-900">
              <span className="text-[9px] text-slate-500 block">ACTIVE MODE</span>
              <span className="font-bold">
                {modalSummary.modeIndices} {modalSummary.modeName}
              </span>
            </div>
            <div className="p-2 rounded-lg bg-slate-50 dark:bg-[#101F23] print:bg-slate-50 print:text-slate-900">
              <span className="text-[9px] text-slate-500 block">RESONANT f</span>
              <span className="font-bold">{modalSummary.freqHz} Hz</span>
            </div>
            <div className="p-2 rounded-lg bg-slate-50 dark:bg-[#101F23] print:bg-slate-50 print:text-slate-900">
              <span className="text-[9px] text-slate-500 block">PEAK STRESS</span>
              <span className="font-bold">{modalSummary.peakStressMpa} MPa</span>
            </div>
            <div className="p-2 rounded-lg bg-slate-50 dark:bg-[#101F23] print:bg-slate-50 print:text-slate-900">
              <span className="text-[9px] text-slate-500 block">SAFETY SCORE</span>
              <span className="font-bold text-emerald-600 dark:text-[#4ADE80] print:text-emerald-700">
                {modalSummary.safetyScore}/100
              </span>
            </div>
          </div>
        </ChamferedCard>

        {/* Export Actions */}
        <div className="space-y-2.5 print:hidden">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <HudButton
              variant="primary"
              size="lg"
              fullWidth
              onClick={async () => {
                const verdictStr = inspection?.summary.verdict ?? "PENDING";
                const healthStr = inspection?.summary.health_score ?? "—";
                const unifStr = Number.isFinite(inspection?.uniformity?.uniformity_pct)
                  ? `${inspection!.uniformity.uniformity_pct.toFixed(1)}%`
                  : "—";
                const defectCount = inspection?.summary.total_defects ?? 0;
                const text = `HARMONIX QC ${certId}: ${verdictStr}, Health ${healthStr}/100, Uniformity ${unifStr}, Defects ${defectCount}, Modal ${modalSummary.modeIndices} @ ${modalSummary.freqHz} Hz.`;
                if (typeof navigator !== "undefined" && navigator.share) {
                  await navigator.share({ title: certId, text }).catch(() => {});
                } else {
                  handleExportJson();
                }
              }}
              className="sm:col-span-2"
            >
              <Share2 className="w-4 h-4" /> <span>SHARE INSPECTION SUMMARY</span>
            </HudButton>

            <HudButton variant="secondary" size="lg" fullWidth onClick={handleExportCsv}>
              <FileSpreadsheet className="w-4 h-4 text-sky-600 dark:text-[#0EB29A]" />
              <span>EXPORT DEFECT CSV</span>
            </HudButton>

            <HudButton variant="secondary" size="lg" fullWidth onClick={() => window.print()}>
              <FileText className="w-4 h-4 text-sky-600 dark:text-[#0EB29A]" />
              <span>PRINT / SAVE PDF</span>
            </HudButton>

            <HudButton variant="lime" size="lg" fullWidth onClick={handleExportDxf}>
              <FileCode className="w-4 h-4 text-[#0D191C]" />
              <span>EXPORT CAD DXF</span>
            </HudButton>

            <HudButton variant="secondary" size="lg" fullWidth onClick={handleExportJson}>
              <FileJson className="w-4 h-4 text-sky-600 dark:text-[#0EB29A]" />
              <span>EXPORT JSON REPORT</span>
            </HudButton>
          </div>

          <HudButton
            variant={syncStatus === "synced" ? "safe" : "secondary"}
            size="lg"
            fullWidth
            isLoading={isSyncingSupabase}
            onClick={handleSyncToSupabase}
          >
            <CloudUpload className="w-4 h-4" />
            <span>
              {syncStatus === "synced" ? "SESSION SYNCED TO CLOUD" : "SYNC SESSION TO CLOUD"}
            </span>
          </HudButton>

          {syncError && (
            <p className="text-[11px] font-mono text-red-500 text-center">{syncError}</p>
          )}

          <HudButton variant="ghost" size="md" fullWidth onClick={() => router.push("/scan")}>
            <RotateCcw className="w-4 h-4" /> <span>START NEW VISUAL INSPECTION</span>
          </HudButton>
        </div>
      </main>
    </div>
  );
}
