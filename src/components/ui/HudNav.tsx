"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  Sliders,
  ScanLine,
  Layers,
  Ruler,
  Sparkles,
  Eye,
  Flame,
  Grid3X3,
  ShieldCheck,
  Stethoscope,
  FileText,
  ChevronLeft,
  Bot,
  LayoutGrid,
} from "lucide-react";
import { clsx } from "clsx";
import { useAutopilot } from "@/context/autopilot";
import { getUiCopy } from "@/utils/i18n";

export const PIPELINE_STEPS = [
  { href: "/setup", label: "Ready", icon: Sliders },
  { href: "/scan", label: "Scan", icon: ScanLine },
  { href: "/material", label: "Material", icon: Layers },
  { href: "/viewport", label: "3D AR Grains", icon: Eye },
  { href: "/measure", label: "Measure", icon: Ruler },
  { href: "/inspect", label: "Defects (CV)", icon: Sparkles },
  { href: "/tuner", label: "Vibration", icon: Activity },
  { href: "/modes", label: "Modes", icon: Grid3X3 },
  { href: "/safety", label: "Safety", icon: ShieldCheck },
  { href: "/stress", label: "Stress", icon: Flame },
  { href: "/defects", label: "Health", icon: Stethoscope },
  { href: "/export", label: "Report", icon: FileText },
];

export const HudNav: React.FC = () => {
  const pathname = usePathname();
  const router = useRouter();
  const { enabled: aiAuto, start: startAuto, stop: stopAuto } = useAutopilot();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const copy = getUiCopy();

  if (pathname === "/language" || pathname === "/auth" || pathname === "/" || pathname === "/scan") {
    return null;
  }

  const idx = PIPELINE_STEPS.findIndex((s) => s.href === pathname);
  const current = idx >= 0 ? PIPELINE_STEPS[idx] : PIPELINE_STEPS[0];
  const prevStep = idx > 0 ? PIPELINE_STEPS[idx - 1] : null;
  const localizedTitle = copy.steps[current.href]?.title ?? current.label;
  const phaseLabel =
    idx <= 2
      ? copy.common.phases.capture
      : idx <= 10
      ? copy.common.phases.analyze
      : copy.common.phases.finish;

  return (
    <>
      {drawerOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end justify-center"
          onClick={() => setDrawerOpen(false)}
        >
          <div
            className="w-full max-w-[480px] md:max-w-[760px] bg-white dark:bg-[#0D191C] rounded-t-2xl border-t border-slate-200 dark:border-[#294044] p-4 pb-6 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1.5">
              <div className="text-[11px] font-mono font-bold text-sky-600 dark:text-[#0EB29A] uppercase">
                Express 3-Screen Flow
              </div>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { href: "/scan", label: "1. Scan", icon: ScanLine },
                  { href: "/viewport", label: "2. 3D AR Grains", icon: Eye },
                  { href: "/inspect", label: "3. Defect CV", icon: Sparkles },
                ].map((step) => {
                  const Icon = step.icon;
                  const active = step.href === pathname;
                  return (
                    <Link
                      key={step.href}
                      href={step.href}
                      onClick={() => setDrawerOpen(false)}
                      className={clsx(
                        "flex items-center justify-center gap-1.5 px-2 min-h-[44px] rounded-xl text-xs font-bold border transition-colors",
                        active
                          ? "bg-sky-50 text-sky-700 border-sky-400 dark:bg-[#1C332E] dark:text-[#0EB29A] dark:border-[#0EB29A]"
                          : "bg-slate-50 text-slate-700 border-slate-200 dark:bg-[#15282C] dark:text-[#F5FDFF] dark:border-[#294044]"
                      )}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{step.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5 pt-1 border-t border-slate-200 dark:border-[#294044]">
              <div className="text-[10px] font-mono font-bold text-slate-500 dark:text-[#8C999A] uppercase">
                Detailed Modules
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {PIPELINE_STEPS.filter((s) => !["/scan", "/viewport", "/inspect"].includes(s.href)).map((step) => {
                  const Icon = step.icon;
                  const active = step.href === pathname;
                  const title = copy.steps[step.href]?.title ?? step.label;
                  return (
                    <Link
                      key={step.href}
                      href={step.href}
                      onClick={() => setDrawerOpen(false)}
                      className={clsx(
                        "flex items-center gap-2 px-3 min-h-[40px] rounded-xl text-xs font-bold border transition-colors",
                        active
                          ? "bg-sky-50 text-sky-700 border-sky-400 dark:bg-[#1C332E] dark:text-[#0EB29A] dark:border-[#0EB29A]"
                          : "bg-slate-50 text-slate-700 border-slate-200 dark:bg-[#15282C] dark:text-[#8C999A] dark:border-[#294044]"
                      )}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{title}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      <nav className="fixed bottom-0 left-0 right-0 z-50 bg-white dark:bg-[#0D191C] border-t border-slate-200 dark:border-[#294044] px-3 py-1.5 shadow-[0_-4px_20px_rgba(15,23,42,0.06)]">
        <div className="max-w-[480px] md:max-w-[760px] lg:max-w-[920px] mx-auto flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={!prevStep}
            onClick={() => prevStep && router.push(prevStep.href)}
            aria-label="Previous step"
            className="w-11 h-11 rounded-xl border border-slate-200 dark:border-[#294044] bg-slate-50 dark:bg-[#15282C] flex items-center justify-center text-slate-700 dark:text-[#F5FDFF] disabled:opacity-35"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            className="flex-1 min-h-[44px] px-3 rounded-xl bg-slate-50 dark:bg-[#15282C] border border-slate-200 dark:border-[#294044] flex items-center justify-center gap-2 text-xs font-bold text-slate-900 dark:text-[#F5FDFF]"
          >
            <LayoutGrid className="w-4 h-4 text-sky-600 dark:text-[#0EB29A] shrink-0" />
            <span className="truncate">
              {phaseLabel} · {localizedTitle}
            </span>
          </button>

          <button
            type="button"
            onClick={() => (aiAuto ? stopAuto() : startAuto())}
            title="Toggle AI Auto-Advance"
            className={clsx(
              "h-11 px-3 rounded-xl border text-xs font-bold flex items-center gap-1.5 shrink-0 transition-colors",
              aiAuto
                ? "bg-sky-600 text-white border-sky-600 dark:bg-[#0EB29A] dark:text-[#0D191C] dark:border-[#0EB29A]"
                : "bg-slate-50 text-slate-600 border-slate-200 dark:bg-[#15282C] dark:text-[#8C999A] dark:border-[#294044]"
            )}
          >
            <Bot className="w-4 h-4" />
            <span className="hidden sm:inline">{aiAuto ? "Auto On" : "Auto"}</span>
          </button>
        </div>
      </nav>
    </>
  );
};
