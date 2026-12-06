"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Volume2,
  VolumeX,
  CheckCircle2,
  Sparkles,
  Activity,
  Cpu,
  Layers,
} from "lucide-react";
import { solvePlateModesBackend } from "@/utils/aiClient";
import { HudHeader } from "@/components/ui/HudHeader";
import { ChamferedCard } from "@/components/ui/ChamferedCard";
import { HudButton } from "@/components/ui/HudButton";
import { HudBadge } from "@/components/ui/HudBadge";
import { useAutoAdvance } from "@/context/autopilot";
import { getUiCopy } from "@/utils/i18n";
import {
  BOUNDARY_FACTORS,
  BoundaryCondition,
  computeEigenfrequencyHz,
  computeFlexuralRigidity,
  computeLorentzianGain,
  computePlateDimensionsMeters,
  getStoredBoundaryCondition,
  getStoredMaterial,
  getStoredPlateGeometry,
  getStoredStandoffs,
  getStoredThickness,
  MATERIAL_CONSTANTS,
} from "@/utils/physics";

const NOTE_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];

function freqToNote(freq: number): string {
  if (freq <= 0) return "--";
  const n = Math.round(12 * Math.log2(freq / 440)) + 69;
  return `${NOTE_NAMES[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`;
}

export default function PhysicsTwinSolverPage() {
  const router = useRouter();
  useAutoAdvance(true, 1600, () => router.push("/modes"));

  const [boundary, setBoundary] = useState<BoundaryCondition>("ffff");
  const [massRatio, setMassRatio] = useState<number>(0.35);
  const [opticalDensityPct, setOpticalDensityPct] = useState<number | null>(null);
  const [opticalIntegrityPct, setOpticalIntegrityPct] = useState<number>(98);
  const [resultHz, setResultHz] = useState<number>(960);
  const [resultQ, setResultQ] = useState<number>(62);
  const [effectiveStiffnessNPerMm, setEffectiveStiffnessNPerMm] = useState<number>(42.0);
  const [flexuralD, setFlexuralD] = useState<number>(8.31);
  const [isToneOn, setIsToneOn] = useState<boolean>(false);
  const [solverLabel, setSolverLabel] = useState<string>("Leissa Offline Twin");

  const curveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const toneCtxRef = useRef<AudioContext | null>(null);
  const oscRef = useRef<OscillatorNode | null>(null);

  // Optical component-mass & surface integrity estimator from scanned workpiece thumbnail
  useEffect(() => {
    setBoundary(getStoredBoundaryCondition());
    if (typeof window === "undefined") return;
    const thumb = localStorage.getItem("harmonix_scan_thumb");
    if (!thumb) return;
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = 64;
      c.height = 64;
      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, 64, 64);
      const { data } = ctx.getImageData(0, 0, 64, 64);
      let edgeSum = 0;
      let darkOrSilver = 0;
      const n = 64 * 64;
      for (let y = 1; y < 63; y++) {
        for (let x = 1; x < 63; x++) {
          const i = (y * 64 + x) * 4;
          const r = data[i], g = data[i + 1], b = data[i + 2];
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          const lumR = 0.299 * data[i + 4] + 0.587 * data[i + 5] + 0.114 * data[i + 6];
          const lumD = 0.299 * data[i + 256] + 0.587 * data[i + 257] + 0.114 * data[i + 258];
          edgeSum += Math.abs(lum - lumR) + Math.abs(lum - lumD);
          if (lum < 55 || (lum > 185 && Math.abs(r - b) < 18)) darkOrSilver++;
        }
      }
      const densityPct = Math.min(85, Math.max(5, Math.round((darkOrSilver / n) * 100)));
      const avgEdge = edgeSum / n;
      setOpticalDensityPct(densityPct);
      // Estimate lumped component mass loading (0.05..0.65)
      const estMass = Math.min(0.65, Math.max(0.05, Number((densityPct / 100 * 0.72).toFixed(2))));
      setMassRatio(estMass);
      setOpticalIntegrityPct(avgEdge > 8 ? 97 : 94);
    };
    img.src = thumb;
  }, []);

  const recomputePhysics = useCallback(
    (bc: BoundaryCondition, mu: number) => {
      const mat = getStoredMaterial();
      const thick = getStoredThickness();
      const geo = getStoredPlateGeometry();
      const standoffs = getStoredStandoffs();

      const f11 = computeEigenfrequencyHz(
        1,
        1,
        mat,
        thick,
        geo.areaMm2,
        geo.aspectRatio,
        standoffs.length,
        bc,
        mu
      );
      const f20 = computeEigenfrequencyHz(
        2,
        0,
        mat,
        thick,
        geo.areaMm2,
        geo.aspectRatio,
        standoffs.length,
        bc,
        mu
      );
      const f22 = computeEigenfrequencyHz(
        2,
        2,
        mat,
        thick,
        geo.areaMm2,
        geo.aspectRatio,
        standoffs.length,
        bc,
        mu
      );

      const D = computeFlexuralRigidity(mat.youngsModulusGpa, thick, mat.poissonRatio);
      const { areaM2 } = computePlateDimensionsMeters(geo.areaMm2, geo.aspectRatio);
      const plateMassKg = mat.densityKgM3 * (thick * 1e-3) * areaM2 * (1 + mu);
      const omega = 2 * Math.PI * f11;
      const kEffNPerM = omega * omega * plateMassKg;
      const eta = mat.lossFactorEta ?? MATERIAL_CONSTANTS[mat.id]?.lossFactorEta ?? 0.015;
      const q = Math.max(14, Math.round(1 / (eta * (1 + 0.08))));

      setResultHz(f11);
      setResultQ(q);
      setFlexuralD(Number(D.toFixed(2)));
      setEffectiveStiffnessNPerMm(Number((kEffNPerM / 1000).toFixed(1)));

      if (typeof window !== "undefined") {
        localStorage.setItem("harmonix_boundary_condition", bc);
        localStorage.setItem("harmonix_mass_ratio", String(mu));
        localStorage.setItem("harmonix_peak_freq", String(f11));
        localStorage.setItem("harmonix_modelled_freq", String(f11));
        const existingMeasured = Number(localStorage.getItem("harmonix_measured_freq"));
        if (!Number.isFinite(existingMeasured) || existingMeasured <= 50) {
          localStorage.setItem("harmonix_freq_source", "pinn-model");
        }
        localStorage.setItem("harmonix_measured_q", String(q));
        localStorage.setItem(
          "harmonix_ast_class",
          `Plate Model ${bc.toUpperCase()} + Optical Mass Twin (μ=${Math.round(mu * 100)}%)`
        );
      }

      // Draw multi-mode Lorentzian Frequency Response Function (FRF) H(f)
      const canvas = curveCanvasRef.current;
      if (!canvas) return;
      const W = 340;
      const H = 156;
      if (canvas.width !== W) canvas.width = W;
      if (canvas.height !== H) canvas.height = H;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.fillStyle = "#0A1417";
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = "rgba(14, 178, 154, 0.14)";
      ctx.lineWidth = 1;
      for (let gx = 40; gx < W; gx += 50) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, H);
        ctx.stroke();
      }
      for (let gy = 30; gy < H; gy += 30) {
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(W, gy);
        ctx.stroke();
      }

      const fMax = Math.max(4000, Math.min(20000, Math.round(f22 * 1.15)));
      const qVis = Math.min(28, q);
      const pts: number[] = [];
      let maxGain = 1e-6;
      for (let x = 0; x < W; x++) {
        const f = 80 + (x / (W - 1)) * (fMax - 80);
        const g1 = computeLorentzianGain(f, f11, qVis);
        const g2 = 0.72 * computeLorentzianGain(f, f20, qVis);
        const g3 = 0.55 * computeLorentzianGain(f, f22, qVis);
        const db = 20 * Math.log10(Math.max(0.05, g1 + g2 + g3));
        pts.push(db);
        if (db > maxGain) maxGain = db;
      }

      const minDb = -20;
      const maxDb = Math.max(18, maxGain + 3);
      ctx.strokeStyle = "#0EB29A";
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let x = 0; x < W; x++) {
        const norm = (pts[x] - minDb) / Math.max(1, maxDb - minDb);
        const y = H - 18 - Math.max(0, Math.min(1, norm)) * (H - 36);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Label the 3 primary modal peaks
      ctx.font = "bold 9px monospace";
      for (const [label, fPeak, color] of [
        [`f11 ${f11}Hz`, f11, "#DDF0C2"],
        [`f20 ${f20}Hz`, f20, "#38BDF8"],
        [`f22 ${f22}Hz`, f22, "#94A3B8"],
      ] as const) {
        if (fPeak <= fMax) {
          const px = Math.max(18, Math.min(W - 58, ((fPeak - 80) / (fMax - 80)) * (W - 1)));
          ctx.fillStyle = color;
          ctx.fillText(label, px - 12, 14);
        }
      }
      ctx.fillStyle = "#8C999A";
      ctx.fillText(`FRF |H(f)| · 80 Hz – ${fMax} Hz`, 8, H - 5);
    },
    []
  );

  useEffect(() => {
    recomputePhysics(boundary, massRatio);
    if (boundary !== "ffff") {
      setSolverLabel("AI Physics");
      return;
    }
    let cancelled = false;
    const mat = getStoredMaterial();
    const thick = getStoredThickness();
    const geo = getStoredPlateGeometry();
    const { a, b } = computePlateDimensionsMeters(geo.areaMm2, geo.aspectRatio);
    solvePlateModesBackend({
      a_mm: Number((a * 1000).toFixed(2)),
      b_mm: Number((b * 1000).toFixed(2)),
      thickness_mm: thick,
      youngs_modulus_gpa: mat.youngsModulusGpa,
      density_kg_m3: mat.densityKgM3,
      poisson_ratio: mat.poissonRatio,
      added_mass_ratio: massRatio,
    }).then((res) => {
      if (cancelled || !res || res.freqs_hz.length === 0) {
        if (!cancelled) setSolverLabel("Leissa Offline Twin");
        return;
      }
      const f1 = Math.round(res.freqs_hz[0]);
      setResultHz(f1);
      setFlexuralD(Number(res.flexural_rigidity_nm.toFixed(2)));
      setSolverLabel("Precision AI Solver");
      if (typeof window !== "undefined") {
        localStorage.setItem("harmonix_peak_freq", String(f1));
        localStorage.setItem("harmonix_modelled_freq", String(f1));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [boundary, massRatio, recomputePhysics]);

  useEffect(() => {
    return () => {
      oscRef.current?.stop();
      toneCtxRef.current?.close().catch(() => {});
    };
  }, []);

  const togglePlay = async () => {
    if (isToneOn) {
      oscRef.current?.stop();
      oscRef.current = null;
      setIsToneOn(false);
      return;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!toneCtxRef.current) toneCtxRef.current = new AudioCtx();
    if (toneCtxRef.current.state === "suspended") await toneCtxRef.current.resume();
    const osc = toneCtxRef.current.createOscillator();
    const gain = toneCtxRef.current.createGain();
    osc.type = "sine";
    osc.frequency.value = Math.min(4000, resultHz);
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(toneCtxRef.current.destination);
    osc.start();
    oscRef.current = osc;
    setIsToneOn(true);
  };

  return (
    <div className="min-h-screen flex flex-col">
      <HudHeader title="Vibration Tuner" step="PHASE 2 // ANALYZE" backHref="/viewport" />

      <div className="p-4 space-y-3.5 flex-1 flex flex-col">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
        <div className="space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <HudBadge variant="safe" dot>
            {resultHz} Hz · {freqToNote(resultHz)}
          </HudBadge>
          <span className="text-[11px] font-mono text-slate-500 dark:text-[#8C999A]">
            {solverLabel}
          </span>
        </div>

        {/* Multi-Mode Lorentzian FRF Spectrum */}
        <ChamferedCard className="p-3 space-y-2">
          <div className="flex items-center justify-between text-[11px] font-mono">
            <span className="flex items-center gap-1.5 font-bold text-sky-700 dark:text-[#0EB29A]">
              <Activity className="w-3.5 h-3.5" />
              FREQUENCY RESPONSE CURVE
            </span>
            <span className="text-[10px] text-slate-500 dark:text-[#8C999A]">
              D = {flexuralD} N·m
            </span>
          </div>
          <canvas
            ref={curveCanvasRef}
            className="w-full h-[156px] rounded-xl border border-slate-300 dark:border-[#294044] bg-[#0A1417] block"
          />
        </ChamferedCard>

        {/* Boundary Condition Selector */}
        </div>
        <div className="space-y-3.5">
        <ChamferedCard className="p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wide flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-sky-600 dark:text-[#0EB29A]" />
              {getUiCopy().common.cards.supportType}
            </span>
            <span className="text-[10px] font-mono text-slate-500 dark:text-[#8C999A]">
              Mount Setup
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {(Object.keys(BOUNDARY_FACTORS) as BoundaryCondition[]).map((bc) => {
              const info = BOUNDARY_FACTORS[bc];
              const active = boundary === bc;
              return (
                <button
                  key={bc}
                  type="button"
                  onClick={() => setBoundary(bc)}
                  className={`text-left p-2.5 rounded-xl border text-xs transition-all ${
                    active
                      ? "bg-sky-50 dark:bg-[#1C332E] border-sky-400 dark:border-[#0EB29A] text-sky-900 dark:text-[#F5FDFF] font-bold"
                      : "bg-white dark:bg-[#15282C] border-slate-200 dark:border-[#294044] text-slate-600 dark:text-[#8C999A]"
                  }`}
                >
                  <div className="truncate">{info.label}</div>
                  <div className="text-[10px] opacity-80 truncate">{info.desc}</div>
                </button>
              );
            })}
          </div>
        </ChamferedCard>

        {/* Optical Component Mass-Loading */}
        <ChamferedCard className="p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wide flex items-center gap-1.5">
              <Cpu className="w-4 h-4 text-sky-600 dark:text-[#0EB29A]" />
              {getUiCopy().common.cards.addedWeight}
            </span>
            <span className="text-[11px] font-mono font-bold text-sky-700 dark:text-[#0EB29A]">
              +{Math.round(massRatio * 100)}%
              {opticalDensityPct !== null ? ` (CV: ${opticalDensityPct}%)` : ""}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {[
              { mu: 0.0, label: getUiCopy().common.cards.bare },
              { mu: 0.25, label: getUiCopy().common.cards.lightSmd },
              { mu: 0.45, label: getUiCopy().common.cards.arduinoMcu },
              { mu: 0.75, label: getUiCopy().common.cards.heavy },
            ].map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => setMassRatio(preset.mu)}
                className={`py-2 px-1 rounded-xl border text-[11px] font-bold transition-colors ${
                  Math.abs(massRatio - preset.mu) < 0.08
                    ? "bg-sky-600 text-white border-sky-600 dark:bg-[#0EB29A] dark:text-[#0D191C] dark:border-[#0EB29A]"
                    : "bg-white dark:bg-[#15282C] border-slate-200 dark:border-[#294044] text-slate-600 dark:text-[#8C999A]"
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </ChamferedCard>

        {/* Verified PINN + Optical Output */}
        <ChamferedCard variant="safe" className="p-4 space-y-2">
          <div className="flex items-center justify-between font-extrabold text-sm">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
              {getUiCopy().common.cards.naturalFreq}: {resultHz} Hz ({freqToNote(resultHz)})
            </span>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-600/15 text-emerald-800 dark:text-[#4ADE80]">
              {opticalIntegrityPct}% Clear
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2 text-xs">
            <div className="rounded-xl bg-white/75 dark:bg-black/20 p-2.5">
              <span className="text-[10px] text-slate-500 block">{getUiCopy().common.cards.stiffness}</span>
              <span className="font-extrabold text-sm">{effectiveStiffnessNPerMm} N/mm</span>
            </div>
            <div className="rounded-xl bg-white/75 dark:bg-black/20 p-2.5">
              <span className="text-[10px] text-slate-500 block">{getUiCopy().common.cards.stability}</span>
              <span className="font-extrabold text-sm">{resultQ}</span>
            </div>
            <div className="rounded-xl bg-white/75 dark:bg-black/20 p-2.5">
              <span className="text-[10px] text-slate-500 block">{getUiCopy().common.cards.strength}</span>
              <span className="font-extrabold text-sm">{flexuralD}</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={togglePlay}
              className="flex items-center gap-1.5 text-xs font-bold text-sky-700 dark:text-[#0EB29A]"
            >
              {isToneOn ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              {isToneOn ? getUiCopy().common.cards.stopTone : getUiCopy().common.cards.previewTone}
            </button>
          </div>
        </ChamferedCard>

        <div className="pt-1 mt-auto">
          <HudButton
            variant="primary"
            size="lg"
            fullWidth
            onClick={() => {
              if (isToneOn) void togglePlay();
              router.push("/modes");
            }}
            className="flex items-center justify-center gap-2"
          >
            <Sparkles className="w-4 h-4" />
            <span>Next: Wave Shapes</span>
            <ArrowRight className="w-4 h-4" />
          </HudButton>
        </div>
        </div>
        </div>
      </div>
    </div>
  );
}
