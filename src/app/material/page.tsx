"use client";

import React, { useState, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { Check, ArrowRight, Cpu, Box, Shield, Layers, Sparkles } from "lucide-react";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { SelectableCard } from "@astryxdesign/core/SelectableCard";
import { HudHeader } from "@/components/ui/HudHeader";
import { HudButton } from "@/components/ui/HudButton";
import { HudBadge } from "@/components/ui/HudBadge";
import { classifyMaterialVision } from "@/utils/aiClient";
import { classifyPcbSignatureFromPixels } from "@/utils/browserHf";
import {
  SURFACE_PROFILES,
  SurfaceProfile,
  computeQuadGeometry,
  getStoredBoundary,
  getStoredCalibration,
  getStoredSurfaceProfile,
} from "@/utils/visualInspection";
import { MATERIAL_CONSTANTS, MaterialData } from "@/utils/physics";
import { useAutoAdvance } from "@/context/autopilot";

const MATERIAL_MAP: Record<"fr4" | "al6061" | "steel" | "acrylic", MaterialData> = {
  fr4: {
    id: "fr4",
    name: "FR-4 Circuit Board",
    code: "PCB-FR4",
    category: "CIRCUIT SUBSTRATE",
    youngsModulusGpa: 24.0,
    densityKgM3: 1850,
    poissonRatio: 0.12,
    acousticSpeedMs: 3600,
    ...MATERIAL_CONSTANTS.fr4,
  },
  al6061: {
    id: "al6061",
    name: "Al 6061-T6 Alloy",
    code: "AL-6061",
    category: "AEROSPACE ALLOY",
    youngsModulusGpa: 68.9,
    densityKgM3: 2700,
    poissonRatio: 0.33,
    acousticSpeedMs: 5050,
    ...MATERIAL_CONSTANTS.al6061,
  },
  steel: {
    id: "steel",
    name: "Steel AISI 1018",
    code: "AISI-1018",
    category: "FERROUS ALLOY",
    youngsModulusGpa: 200.0,
    densityKgM3: 7850,
    poissonRatio: 0.29,
    acousticSpeedMs: 5120,
    ...MATERIAL_CONSTANTS.steel,
  },
  acrylic: {
    id: "acrylic",
    name: "Polymer / Phone Case",
    code: "PMMA-PC",
    category: "POLYMER",
    youngsModulusGpa: 3.2,
    densityKgM3: 1180,
    poissonRatio: 0.37,
    acousticSpeedMs: 2730,
    ...MATERIAL_CONSTANTS.acrylic,
  },
};

interface ProfileOption {
  id: "fr4" | "al6061" | "steel" | "acrylic";
  Icon: React.ElementType;
  profile: SurfaceProfile;
}

const PROFILE_OPTIONS: ProfileOption[] = [
  { id: "fr4", Icon: Cpu, profile: SURFACE_PROFILES.fr4 },
  { id: "al6061", Icon: Box, profile: SURFACE_PROFILES.al6061 },
  { id: "steel", Icon: Shield, profile: SURFACE_PROFILES.steel },
  { id: "acrylic", Icon: Layers, profile: SURFACE_PROFILES.acrylic },
];

function extract12OpticalFeatures(ctx: CanvasRenderingContext2D, S: number): number[] {
  const d = ctx.getImageData(0, 0, S, S).data;
  const n = S * S;
  let sr = 0, sg = 0, sb = 0, sL = 0, sSat = 0, specCnt = 0, gradSum = 0, centerEdge = 0, centerCnt = 0;
  const grads: number[] = [];
  const lumArr = new Float32Array(n);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = y * S + x;
      const i = idx * 4;
      const r = d[i] / 255;
      const g = d[i + 1] / 255;
      const b = d[i + 2] / 255;
      const L = 0.299 * r + 0.587 * g + 0.114 * b;
      lumArr[idx] = L;
      sr += r; sg += g; sb += b; sL += L;
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      sSat += mx === 0 ? 0 : (mx - mn) / mx;
      if (L > 0.84) specCnt++;
    }
  }

  const mR = sr / n, mG = sg / n, mB = sb / n, mL = sL / n;
  let varL = 0;
  for (let y = 0; y < S - 1; y++) {
    for (let x = 0; x < S - 1; x++) {
      const idx = y * S + x;
      varL += (lumArr[idx] - mL) ** 2;
      const g = Math.abs(lumArr[idx] - lumArr[idx + 1]) + Math.abs(lumArr[idx] - lumArr[idx + S]);
      gradSum += g;
      grads.push(g);
      if (x >= S * 0.25 && x <= S * 0.75 && y >= S * 0.25 && y <= S * 0.75) {
        centerEdge += g;
        centerCnt++;
      }
    }
  }

  grads.sort((a, b) => a - b);
  const gradP90 = grads[Math.floor(grads.length * 0.9)] ?? 0;
  const colorStd = Math.sqrt(varL / Math.max(1, n));
  return [
    mR,
    mG,
    mB,
    mL,
    (mR - mG) * 0.8,
    (0.5 * (mR + mG) - mB) * 0.8,
    sSat / n,
    specCnt / n,
    gradSum / Math.max(1, grads.length),
    gradP90,
    colorStd,
    centerCnt > 0 ? centerEdge / centerCnt : 0,
  ];
}

export default function SurfaceProfilePage() {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<"fr4" | "al6061" | "steel" | "acrylic">(() => {
    const stored = getStoredSurfaceProfile().id;
    return stored === "fr4" || stored === "al6061" || stored === "steel" || stored === "acrylic"
      ? stored
      : "fr4";
  });
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [aiTag, setAiTag] = useState<string>("IDENTIFYING");
  const [aiConf, setAiConf] = useState<number>(92);
  const [aiReady, setAiReady] = useState<boolean>(false);
  const [userOverrode, setUserOverrode] = useState<boolean>(false);
  const [dimSummary, setDimSummary] = useState<string>("Aspect 1.00:1");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const quad = getStoredBoundary();
    const cal = getStoredCalibration();
    const geom = computeQuadGeometry(quad, cal.calibrated ? cal.mmPerPx : null);
    setDimSummary(
      geom.calibrated && geom.width_mm && geom.height_mm
        ? `${geom.width_mm.toFixed(1)} × ${geom.height_mm.toFixed(1)} mm (${Math.round(geom.area_mm2 ?? 0)} mm²)`
        : `${Math.round(geom.width_px)} × ${Math.round(geom.height_px)} px · Aspect ${geom.aspect_ratio.toFixed(2)}:1`
    );

    const hf = localStorage.getItem("harmonix_hf_material");
    const hfLabel = localStorage.getItem("harmonix_hf_material_label");
    const thumb =
      localStorage.getItem("harmonix_scan_warped") ||
      localStorage.getItem("harmonix_scan_thumb");
    if (thumb) setThumbUrl(thumb);

    const applyGuess = (id: "fr4" | "al6061" | "steel" | "acrylic", tag: string, conf: number) => {
      setSelectedId(id);
      setAiTag(tag);
      setAiConf(conf);
      setAiReady(true);
    };

    if (hfLabel && /esp32|arduino|uno|pcb|fr-4/i.test(hfLabel)) {
      applyGuess("fr4", `Detected: ${hfLabel}`, 95);
      return;
    }

    if (!thumb) {
      if (hfLabel && /smartphone|cell phone|phone|polymer|acrylic/i.test(hfLabel)) {
        applyGuess("acrylic", `Detected: ${hfLabel}`, 94);
        return;
      }
      if (hf && (hf === "fr4" || hf === "al6061" || hf === "steel" || hf === "acrylic")) {
        applyGuess(hf, `Detected: ${hfLabel ?? hf}`, 90);
      } else {
        applyGuess("fr4", "Standard PCB", 84);
      }
      return;
    }

    const img = new Image();
    img.onload = async () => {
      const S = 64;
      const c = document.createElement("canvas");
      c.width = S;
      c.height = S;
      const ctx = c.getContext("2d");
      if (!ctx) {
        applyGuess("fr4", "Standard PCB", 84);
        return;
      }
      ctx.drawImage(img, 0, 0, S, S);
      const pxData = ctx.getImageData(0, 0, S, S).data;
      const pcbSig = classifyPcbSignatureFromPixels(pxData, S);
      if (pcbSig && pcbSig.materialId === "fr4") {
        applyGuess("fr4", `Detected: ${pcbSig.label}`, Math.round(pcbSig.score * 100));
        return;
      }
      if (hfLabel && /smartphone|cell phone|phone|polymer|acrylic/i.test(hfLabel)) {
        applyGuess("acrylic", `Detected: ${hfLabel}`, 94);
        return;
      }
      const feats = extract12OpticalFeatures(ctx, S);
      const res = await classifyMaterialVision(feats);
      applyGuess(res.materialId, "Auto-Matched Profile", Math.round(res.confidence));
    };
    img.onerror = () => applyGuess("fr4", "Standard PCB", 84);
    img.src = thumb;
  }, []);

  const selectedProfile = useMemo(() => SURFACE_PROFILES[selectedId], [selectedId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    localStorage.setItem("harmonix_surface_id", selectedId);
    localStorage.setItem("harmonix_tolerances", JSON.stringify(selectedProfile.defaultTolerances));
    localStorage.setItem("harmonix_material", JSON.stringify(MATERIAL_MAP[selectedId]));
    localStorage.setItem(
      "harmonix_thickness",
      selectedId === "al6061" || selectedId === "steel" ? "3.0" : "1.6"
    );
    // Clear stale cached peak frequency so Chladni modes recompute dynamically for the chosen material
    localStorage.removeItem("harmonix_peak_freq");
    localStorage.removeItem("harmonix_freq_source");
  }, [selectedId, selectedProfile]);

  const handleConfirm = () => {
    router.push("/viewport");
  };

  useAutoAdvance(aiReady && !userOverrode, 1600, () => handleConfirm());
  useEffect(() => {
    if (!aiReady || userOverrode || aiConf < 88) return;
    const t = setTimeout(() => router.push("/viewport"), 1800);
    return () => clearTimeout(t);
  }, [aiReady, userOverrode, aiConf, router]);

  return (
    <div className="min-h-screen flex flex-col pb-24 bg-slate-50 dark:bg-[#0D191C]">
      <HudHeader title="Surface Profile" step="03" backHref="/scan" />

      <div className="p-4 max-w-2xl w-full mx-auto space-y-3.5 flex-1 flex flex-col">
        {/* Compact Optical AI Telemetry Bar */}
        <div className="flex items-center gap-3 p-2.5 rounded-2xl bg-white dark:bg-[#15282C] border border-slate-200 dark:border-[#294044] shadow-xs">
          {thumbUrl ? (
            <img
              src={thumbUrl}
              alt="Scanned surface"
              className="w-11 h-11 rounded-xl object-cover border border-slate-300 dark:border-[#294044] shrink-0"
            />
          ) : (
            <div className="w-11 h-11 rounded-xl bg-sky-50 dark:bg-[#1C332E] flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5 text-sky-600 dark:text-[#0EB29A]" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-mono font-bold text-sky-700 dark:text-[#0EB29A] truncate">
                {aiTag}
              </span>
              <HudBadge variant="safe" dot>
                {aiConf}%
              </HudBadge>
            </div>
            <div className="text-xs font-mono font-bold text-slate-900 dark:text-[#F5FDFF] mt-0.5 truncate">
              {dimSummary}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          {PROFILE_OPTIONS.map((opt) => {
            const isSelected = selectedId === opt.id;
            const MatIcon = opt.Icon;
            const tol = opt.profile.defaultTolerances;
            return (
              <SelectableCard
                key={opt.id}
                label={opt.profile.name}
                isSelected={isSelected}
                onChange={() => {
                  setUserOverrode(true);
                  setSelectedId(opt.id);
                }}
                elevation={isSelected ? "low" : "none"}
                padding={3}
                width="100%"
              >
                <div className="flex flex-col gap-2 w-full h-full">
                  <div className="flex items-center justify-between">
                    <span className="w-8 h-8 rounded-xl bg-sky-50 dark:bg-[#1C332E] border border-sky-200 dark:border-[#0EB29A]/40 text-sky-600 dark:text-[#0EB29A] flex items-center justify-center">
                      <MatIcon className="w-4 h-4" />
                    </span>
                    {isSelected ? (
                      <span className="w-5 h-5 rounded-full brand-gradient flex items-center justify-center text-white">
                        <Check className="w-3 h-3 stroke-[3]" />
                      </span>
                    ) : (
                      <span className="text-[10px] font-mono font-bold text-slate-500 dark:text-[#8C999A]">
                        {opt.profile.finish}
                      </span>
                    )}
                  </div>
                  <div>
                    <h3 className="text-sm font-extrabold leading-tight text-slate-900 dark:text-[#F5FDFF]">
                      {opt.profile.name}
                    </h3>
                    <p className="text-[10px] font-mono text-slate-500 dark:text-[#8C999A] mt-0.5 leading-snug">
                      {opt.profile.expectedReflectance}
                    </p>
                  </div>
                  <div className="space-y-1 mt-auto pt-1">
                    <ProgressBar
                      label={`Min Uniformity (${tol.minUniformityPct}%)`}
                      value={tol.minUniformityPct}
                      max={100}
                      variant="accent"
                    />
                    <ProgressBar
                      label={`Max Glare (${tol.maxGlarePct}%)`}
                      value={Math.min(100, tol.maxGlarePct * 4)}
                      max={100}
                      variant="warning"
                    />
                  </div>
                </div>
              </SelectableCard>
            );
          })}
        </div>

        {/* Tolerance Summary Card */}
        <div className="p-3 rounded-2xl bg-white dark:bg-[#15282C] border border-slate-200 dark:border-[#294044] text-xs font-mono grid grid-cols-3 gap-2 text-center">
          <div>
            <div className="text-[10px] text-slate-500 dark:text-[#8C999A]">Max Defect</div>
            <div className="font-bold">{selectedProfile.defaultTolerances.maxDefectMm2} mm²</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500 dark:text-[#8C999A]">Min Uniform</div>
            <div className="font-bold">{selectedProfile.defaultTolerances.minUniformityPct}%</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500 dark:text-[#8C999A]">Max Skew</div>
            <div className="font-bold">±{selectedProfile.defaultTolerances.maxSquarenessDeg}°</div>
          </div>
        </div>

        {aiReady && !userOverrode && aiConf >= 88 && (
          <div className="px-3 py-1.5 rounded-xl bg-sky-50 dark:bg-[#15282C] border border-sky-200 dark:border-[#0EB29A]/40 text-[11px] font-medium text-sky-800 dark:text-[#0EB29A] text-center">
            Auto-matched profile · Opening 3D AR… (tap any card to change)
          </div>
        )}

        <div className="pt-1 mt-auto grid grid-cols-2 gap-2.5">
          <HudButton
            variant="secondary"
            size="lg"
            fullWidth
            onClick={() => router.push("/measure")}
            className="flex items-center justify-center gap-1.5 text-xs"
          >
            <span>Measure &amp; Defect CV</span>
          </HudButton>
          <HudButton
            variant="primary"
            size="lg"
            fullWidth
            onClick={handleConfirm}
            className="flex items-center justify-center gap-2"
          >
            <span>3D AR Grains</span>
            <ArrowRight className="w-4 h-4" />
          </HudButton>
        </div>
      </div>
    </div>
  );
}
