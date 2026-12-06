"use client";

import React, { useEffect } from "react";
import { useRouter } from "next/navigation";
import { HarmonixLogo } from "@/components/ui/HarmonixLogo";

export default function IntroSplashPage() {
  const router = useRouter();

  useEffect(() => {
    if (typeof window !== "undefined" && localStorage.getItem("harmonix_skip_intro") === "1") {
      router.replace("/setup");
      return;
    }
    const t = setTimeout(() => {
      router.replace("/language");
    }, 2200);
    return () => clearTimeout(t);
  }, [router]);

  return (
    <div className="min-h-screen flex flex-col items-center justify-between p-8 bg-gradient-to-b from-white via-[#F9FBF7] to-[#EFF5EA] text-slate-900 select-none">
      <div className="w-full max-w-[420px] flex items-center justify-between text-[11px] font-mono tracking-[0.22em] text-slate-500 font-semibold">
        <span>HARMONIX // ENTERPRISE</span>
        <button
          type="button"
          onClick={() => router.replace("/language")}
          className="px-3 py-1.5 rounded-full bg-white border border-slate-200 text-slate-700 text-[11px] font-bold tracking-normal hover:bg-slate-50"
        >
          Skip →
        </button>
      </div>

      <div className="flex flex-col items-center gap-6 my-auto">
        <div className="relative flex items-center justify-center">
          <div
            className="absolute w-56 h-56 rounded-full blur-3xl pointer-events-none"
            style={{
              background: "radial-gradient(circle, rgba(118,185,0,0.22) 0%, transparent 70%)",
            }}
          />
          <HarmonixLogo size="xl" animated className="relative z-10 drop-shadow-xl" />
        </div>

        <div className="text-center space-y-2">
          <div className="flex items-center justify-center gap-2">
            <span className="text-3xl font-black tracking-[0.22em] text-slate-900">HARMONIX</span>
            <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-[#68A800] text-white">
              AR
            </span>
          </div>
          <p className="text-[10px] font-mono font-semibold tracking-[0.24em] text-slate-500 uppercase">
            Visual Metrology &amp; Surface Inspection
          </p>
        </div>
      </div>

      <div className="w-48 h-1 rounded-full bg-slate-200 overflow-hidden">
        <div
          className="h-full bg-gradient-to-r from-slate-900 via-[#68A800] to-[#7CC200]"
          style={{ animation: "harmonixLoad 2.1s ease-out forwards" }}
        />
      </div>
      <style>{`
        @keyframes harmonixLoad {
          0% { width: 0%; }
          100% { width: 100%; }
        }
      `}</style>
    </div>
  );
}
