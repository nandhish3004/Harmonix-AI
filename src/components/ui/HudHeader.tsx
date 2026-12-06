"use client";

import React from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  ArrowLeft,
  Eye,
  FileText,
  Flame,
  Grid3X3,
  Layers,
  ScanLine,
  ShieldCheck,
  Sliders,
  Stethoscope,
} from "lucide-react";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { VoiceToggle } from "@/components/ui/VoiceToggle";
import { HarmonixLogo, triggerHarmonixSplash } from "@/components/ui/HarmonixLogo";
import { Button } from "@astryxdesign/core/Button";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { StepPlacementCoach } from "@/components/guide/TestGuide";
import { getUiCopy } from "@/utils/i18n";
import { usePathname } from "next/navigation";

interface HudHeaderProps {
  title: string;
  subtitle?: string;
  step?: string;
  backHref?: string;
  onBack?: () => void;
  rightAction?: React.ReactNode;
}

/** Plain-English titles + crisp Lucide icons for every screen (no emojis). */
const FRIENDLY: Record<number, { Icon: React.ElementType; title: string; tip: string }> = {
  1: { Icon: Sliders, title: "Sensor Ready", tip: "Camera & AI check" },
  2: { Icon: ScanLine, title: "Board Scan", tip: "Auto-lock edges" },
  3: { Icon: Layers, title: "Material Check", tip: "AI material match" },
  4: { Icon: Eye, title: "Live AR View", tip: "Surface overlay" },
  5: { Icon: Activity, title: "Vibration Check", tip: "Support & load" },
  6: { Icon: Grid3X3, title: "Wave Shapes", tip: "Auto-selected" },
  7: { Icon: ShieldCheck, title: "Part Safety", tip: "Safe placement" },
  8: { Icon: Flame, title: "Stress Map", tip: "Peak load" },
  9: { Icon: Stethoscope, title: "Health Check", tip: "AI damage scan" },
  10: { Icon: FileText, title: "Final Report", tip: "Save & share" },
};

function parseStep(step?: string): number | null {
  if (!step) return null;
  const m = step.match(/(\d{1,2})/);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  return n >= 1 && n <= 10 ? n : null;
}

export const HudHeader: React.FC<HudHeaderProps> = ({
  title,
  subtitle,
  step,
  backHref,
  onBack,
  rightAction,
}) => {
  const router = useRouter();
  const pathname = usePathname();
  const stepNum = parseStep(step);
  const friendly = stepNum ? FRIENDLY[stepNum] : null;
  const HeaderIcon = friendly?.Icon;
  const localized = getUiCopy().steps[pathname];

  const handleBack = () => {
    if (onBack) onBack();
    else if (backHref) router.push(backHref);
    else router.back();
  };

  const shownTitle = localized?.title ?? (friendly ? friendly.title : title);
  const shownTip = localized?.tip ?? (friendly ? friendly.tip : subtitle);

  return (
    <>
    <header className="w-full sticky top-0 z-50 bg-white dark:bg-[#0D191C] border-b border-slate-200 dark:border-[#294044] px-3 sm:px-4 pt-2.5 pb-2.5 transition-colors duration-200">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {!stepNum && (backHref || onBack) && (
            <Button
              variant="secondary"
              size="sm"
              isIconOnly
              label="Back"
              icon={<ArrowLeft className="w-4 h-4" />}
              onClick={handleBack}
              className="w-10 h-10 shrink-0 rounded-full bg-slate-100 dark:bg-[#15282C] border border-slate-200 dark:border-[#294044] text-slate-600 dark:text-[#8C999A]"
            />
          )}

          <button
            type="button"
            onClick={triggerHarmonixSplash}
            title="Replay Harmonix Intro Animation"
            className="shrink-0 rounded-xl hover:scale-105 active:scale-95 transition-transform"
          >
            <HarmonixLogo size="sm" />
          </button>

          <div className="min-w-0 flex-1">
            {stepNum && (
              <span className="block text-[10px] tracking-wide text-sky-600 dark:text-[#0EB29A] font-semibold leading-tight">
                Step {stepNum} of 10
              </span>
            )}
            <h1 className="text-base sm:text-lg font-extrabold leading-tight text-slate-900 dark:text-[#F5FDFF] flex items-center gap-1.5 min-w-0">
              {HeaderIcon && (
                <span className="w-5 h-5 shrink-0 rounded-md bg-sky-50 dark:bg-[#1C332E] text-sky-600 dark:text-[#0EB29A] flex items-center justify-center">
                  <HeaderIcon className="w-3 h-3" />
                </span>
              )}
              <span className="truncate">{shownTitle}</span>
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {stepNum && (
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent("harmonix:open-3d-guide"))}
              title="Open 3D Placement Guide"
              className="h-10 px-2.5 rounded-full bg-sky-50 dark:bg-[#1C332E] border border-sky-200 dark:border-[#0EB29A]/40 text-sky-700 dark:text-[#0EB29A] text-xs font-bold"
            >
              3D
            </button>
          )}
          <VoiceToggle />
          <ThemeToggle />
          {rightAction}
        </div>
      </div>

      {shownTip && (
        <p className="mt-1.5 text-[12px] text-slate-500 dark:text-[#8C999A] font-medium leading-snug">{shownTip}</p>
      )}

      {stepNum && (
        <div className="mt-2.5">
          <ProgressBar
            label={`Inspection progress: step ${stepNum} of 10`}
            isLabelHidden
            value={stepNum}
            max={10}
            variant="accent"
          />
        </div>
      )}
    </header>
    {stepNum && <StepPlacementCoach />}
    </>
  );
};
