"use client";

import React, { useState, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { Check, ArrowRight, Cpu, Box, Shield, Layers, Sparkles } from "lucide-react";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { SelectableCard } from "@astryxdesign/core/SelectableCard";
import { HudHeader } from "@/components/ui/HudHeader";
import { HudButton } from "@/components/ui/HudButton";
import { HudBadge } from "@/components/ui/HudBadge";
import { classifyMaterialVision } from "@/utils/aiClient";
import {
  computeEigenfrequencyHz,
  computeFlexuralRigidity,
  getStoredBoundaryCondition,
  getStoredMassRatio,
  getStoredPlateGeometry,
  MATERIAL_CONSTANTS,
  MaterialData,
} from "@/utils/physics";
import { useAutoAdvance } from "@/context/autopilot";
import { getUiCopy } from "@/utils/i18n";

interface MaterialConfig extends MaterialData {
  Icon: React.ElementType;
  spec: string;
}

const MATERIALS: MaterialConfig[] = [
  {
    id: "fr4",
    Icon: Cpu,
    name: "FR-4 Circuit Board",
    code: "PCB-FR4",
    category: "CIRCUIT SUBSTRATE",
    youngsModulusGpa: 24.0,
    densityKgM3: 1850,
    poissonRatio: 0.12,
    acousticSpeedMs: 3600,
    spec: "Medium stiffness · Light",
    ...MATERIAL_CONSTANTS.fr4,
  },
  {
    id: "al6061",
    Icon: Box,
    name: "Al 6061-T6 Alloy",
    code: "AL-6061",
    category: "AEROSPACE ALLOY",
    youngsModulusGpa: 68.9,
    densityKgM3: 2700,
    poissonRatio: 0.33,
    acousticSpeedMs: 5050,
    spec: "High stiffness · Medium weight",
    ...MATERIAL_CONSTANTS.al6061,
  },
  {
    id: "steel",
    Icon: Shield,
    name: "Steel AISI 1018",
    code: "AISI-1018",
    category: "FERROUS ALLOY",
    youngsModulusGpa: 200.0,
    densityKgM3: 7850,
    poissonRatio: 0.29,
    acousticSpeedMs: 5120,
    spec: "Very stiff · Heavy",
    ...MATERIAL_CONSTANTS.steel,
  },
  {
    id: "acrylic",
    Icon: Layers,
    name: "Polymer / Phone Case",
    code: "PMMA-PC",
    category: "POLYMER",
    youngsModulusGpa: 3.2,
    densityKgM3: 1180,
    poissonRatio: 0.37,
    acousticSpeedMs: 2730,
    spec: "Flexible · Very light",
    ...MATERIAL_CONSTANTS.acrylic,
  },
];

const THICKNESS_PRESETS = [
  { mm: 0.8, sub: "0.8 mm" },
  { mm: 1.6, sub: "1.6 mm" },
  { mm: 3.0, sub: "3.0 mm" },
  { mm: 5.0, sub: "5.0 mm" },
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

export default function MaterialSelectionPage() {
  const router = useRouter();
  const [selectedMaterialId, setSelectedMaterialId] = useState<string>("fr4");
  const [thicknessMm, setThicknessMm] = useState<number>(1.6);
  const [geo, setGeo] = useState<{ areaMm2: number; aspectRatio: number }>({ areaMm2: 14250, aspectRatio: 1.2 });
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [aiTag, setAiTag] = useState<string>("ANALYSING");
  const [aiConf, setAiConf] = useState<number>(92);
  const [aiReady, setAiReady] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setGeo(getStoredPlateGeometry());

    const hf = localStorage.getItem("harmonix_hf_material");
    const hfLabel = localStorage.getItem("harmonix_hf_material_label");
    const thumb = localStorage.getItem("harmonix_scan_thumb");
    if (thumb) setThumbUrl(thumb);

    const applyGuess = (id: "fr4" | "al6061" | "steel" | "acrylic", tag: string, conf: number) => {
      setSelectedMaterialId(id);
      setThicknessMm(id === "fr4" || id === "acrylic" ? 1.6 : 3.0);
      setAiTag(tag);
      setAiConf(conf);
      setAiReady(true);
    };

    if (hfLabel && /smartphone|cell phone|phone|polymer|acrylic/i.test(hfLabel)) {
      applyGuess("acrylic", `VISION: ${hfLabel.toUpperCase()}`, 96);
      return;
    }

    if (!thumb) {
      if (hf && (hf === "fr4" || hf === "al6061" || hf === "steel" || hf === "acrylic")) {
        applyGuess(hf, `VISION: ${(hfLabel ?? hf).toUpperCase()}`, 90);
      } else {
        applyGuess("fr4", "DEFAULT: FR4", 84);
      }
      return;
    }

    const img = new Image();
    img.onload = async () => {
      const S = 48;
      const c = document.createElement("canvas");
      c.width = S;
      c.height = S;
      const ctx = c.getContext("2d");
      if (!ctx) {
        applyGuess("fr4", "DEFAULT: FR4", 84);
        return;
      }
      ctx.drawImage(img, 0, 0, S, S);
      const feats = extract12OpticalFeatures(ctx, S);
      const res = await classifyMaterialVision(feats);
      applyGuess(res.materialId, "AI Material Match", Math.round(res.confidence));
    };
    img.onerror = () => applyGuess("fr4", "DEFAULT: FR4", 84);
    img.src = thumb;
  }, []);

  const selected = MATERIALS.find((m) => m.id === selectedMaterialId) || MATERIALS[0];

  useEffect(() => {
    if (typeof window === "undefined") return;
    localStorage.setItem("harmonix_material", JSON.stringify(selected));
    localStorage.setItem("harmonix_thickness", String(thicknessMm));
  }, [selected, thicknessMm]);

  const liveMetrics = useMemo(() => {
    const bc = getStoredBoundaryCondition();
    const mu = getStoredMassRatio();
    const f11 = computeEigenfrequencyHz(1, 1, selected, thicknessMm, geo.areaMm2, geo.aspectRatio, 0, bc, mu);
    const rigidity = computeFlexuralRigidity(selected.youngsModulusGpa, thicknessMm, selected.poissonRatio);
    return { f11, rigidity: rigidity.toFixed(2) };
  }, [selected, thicknessMm, geo]);

  const handleConfirm = () => {
    router.push("/viewport");
  };

  useAutoAdvance(aiReady, 1800, () => handleConfirm());
  const cardsCopy = getUiCopy().common.cards;

  return (
    <div className="min-h-screen flex flex-col">
      <HudHeader title="Material ID" step="PHASE 1 // CAPTURE" backHref="/scan" />

      <div className="p-4 space-y-3.5 flex-1 flex flex-col">
        {/* Compact Industrial AI Telemetry Bar */}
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
            <div className="text-xs font-mono font-bold text-slate-900 dark:text-[#F5FDFF] mt-0.5">
              {cardsCopy.basePitch} ≈ {liveMetrics.f11} Hz
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          {MATERIALS.map((mat) => {
            const isSelected = selectedMaterialId === mat.id;
            const MatIcon = mat.Icon;
            const fMat = computeEigenfrequencyHz(1, 1, mat, thicknessMm, geo.areaMm2, geo.aspectRatio, 0);
            return (
              <SelectableCard
                key={mat.id}
                label={mat.name}
                isSelected={isSelected}
                onChange={() => setSelectedMaterialId(mat.id)}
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
                        {fMat} Hz
                      </span>
                    )}
                  </div>
                  <div>
                    <h3 className="text-sm font-extrabold leading-tight text-slate-900 dark:text-[#F5FDFF]">{mat.name}</h3>
                    <p className="text-[10px] font-mono text-slate-500 dark:text-[#8C999A] mt-0.5 leading-snug">{mat.spec}</p>
                  </div>
                  <div className="space-y-1 mt-auto pt-1">
                    <ProgressBar
                      label={cardsCopy.stiffness}
                      value={Math.max(6, Math.min(100, Math.round((mat.youngsModulusGpa / 200) * 100)))}
                      max={100}
                      variant="accent"
                    />
                    <ProgressBar
                      label={cardsCopy.weight}
                      value={Math.max(8, Math.min(100, Math.round((mat.densityKgM3 / 7850) * 100)))}
                      max={100}
                      variant="warning"
                    />
                  </div>
                </div>
              </SelectableCard>
            );
          })}
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs font-mono">
            <span className="font-bold text-slate-700 dark:text-[#F5FDFF] uppercase">{cardsCopy.thickness}</span>
            <span className="text-slate-500 dark:text-[#8C999A]">{Math.round(geo.areaMm2)} mm²</span>
          </div>
          <SegmentedControl
            label="Plate thickness"
            value={String(thicknessMm)}
            onChange={(val: string) => setThicknessMm(Number(val))}
            layout="fill"
            size="md"
          >
            {THICKNESS_PRESETS.map((t) => (
              <SegmentedControlItem key={t.mm} value={String(t.mm)} label={t.sub} />
            ))}
          </SegmentedControl>
        </div>

        <div className="pt-1 mt-auto">
          <HudButton
            variant="primary"
            size="lg"
            fullWidth
            onClick={handleConfirm}
            className="flex items-center justify-center gap-2"
          >
            <span>Next: Live AR View</span>
            <ArrowRight className="w-4 h-4" />
          </HudButton>
        </div>
      </div>
    </div>
  );
}
