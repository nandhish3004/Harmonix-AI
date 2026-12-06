"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
  Camera,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  ArrowRight,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { HudHeader } from "@/components/ui/HudHeader";
import { ChamferedCard } from "@/components/ui/ChamferedCard";
import { HudButton } from "@/components/ui/HudButton";
import { HudBadge } from "@/components/ui/HudBadge";
import { Banner } from "@astryxdesign/core/Banner";
import { checkAiHealth, AiHealth } from "@/utils/aiClient";
import { useAutoAdvance, useAutopilot } from "@/context/autopilot";
import { getUiCopy } from "@/utils/i18n";

export default function SetupCalibrationPage() {
  const router = useRouter();
  const [cameraStatus, setCameraStatus] = useState<"testing" | "passed" | "error">("testing");
  const [cameraResolution, setCameraResolution] = useState<string>("Checking camera...");
  const [luxLevel, setLuxLevel] = useState<number>(0);
  const [isCalibrating, setIsCalibrating] = useState<boolean>(true);
  const [aiHealth, setAiHealth] = useState<AiHealth>({ status: "offline", hfConfigured: false });
  const { start: startAutopilot } = useAutopilot();

  // Auto-advance smoothly once camera optics are verified (no extra tap needed)
  useAutoAdvance(!isCalibrating && cameraStatus === "passed", 1200);
  useEffect(() => {
    if (isCalibrating || cameraStatus !== "passed") return;
    const t = setTimeout(() => router.push("/scan"), 1400);
    return () => clearTimeout(t);
  }, [isCalibrating, cameraStatus, router]);

  const camStreamRef = useRef<MediaStream | null>(null);

  const cleanupStreams = useCallback(() => {
    camStreamRef.current?.getTracks().forEach((t) => t.stop());
    camStreamRef.current = null;
  }, []);

  const runDiagnostics = useCallback(async () => {
    cleanupStreams();
    setIsCalibrating(true);
    setCameraStatus("testing");

    try {
      if (navigator.mediaDevices?.getUserMedia) {
        const camStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
        });
        camStreamRef.current = camStream;
        const track = camStream.getVideoTracks()[0];
        const settings = track.getSettings();
        setCameraResolution(
          `${settings.width || 1280}x${settings.height || 720} @ ${Math.round(settings.frameRate || 30)} FPS`
        );
        setCameraStatus("passed");

        const video = document.createElement("video");
        video.srcObject = camStream;
        video.muted = true;
        await video.play().catch(() => {});
        const c = document.createElement("canvas");
        c.width = 64;
        c.height = 48;
        const ctx = c.getContext("2d");
        setTimeout(() => {
          if (ctx && video.readyState >= 2) {
            ctx.drawImage(video, 0, 0, 64, 48);
            const pixels = ctx.getImageData(0, 0, 64, 48).data;
            let lumSum = 0;
            for (let i = 0; i < pixels.length; i += 4) {
              lumSum += 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
            }
            setLuxLevel(Math.round((lumSum / (pixels.length / 4)) * 3.2));
          }
          video.pause();
          video.srcObject = null;
        }, 500);
      } else {
        setCameraStatus("error");
        setCameraResolution("NO MEDIA API");
      }
    } catch {
      setCameraStatus("error");
      setCameraResolution("PERMISSION DENIED / NO CAM");
      setLuxLevel(0);
    }

    setIsCalibrating(false);
  }, [cleanupStreams]);

  useEffect(() => {
    runDiagnostics();
    checkAiHealth().then(setAiHealth);
    return () => cleanupStreams();
  }, [runDiagnostics, cleanupStreams]);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0D191C] flex flex-col transition-colors duration-200">
      <HudHeader
        title="Sensor Ready"
        step="PHASE 1 // CAPTURE"
        backHref="/auth"
        rightAction={
          <button
            onClick={runDiagnostics}
            className="w-8 h-8 flex items-center justify-center rounded-[8px] bg-slate-100 dark:bg-[#15282C] border border-slate-200 dark:border-[#294044] text-slate-600 dark:text-[#8C999A]"
            title="Re-run Camera Check"
          >
            <RefreshCw className={`w-4 h-4 ${isCalibrating ? "animate-spin" : ""}`} />
          </button>
        }
      />

      <div className="p-4 space-y-4 flex-1 flex flex-col">
        {/* Clean Optical & AI Readiness Card */}
        <ChamferedCard className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-mono text-slate-600 dark:text-[#8C999A] uppercase tracking-wider font-semibold">
              HARDWARE &amp; AI STATUS
            </span>
            <HudBadge
              variant={isCalibrating ? "warning" : cameraStatus === "passed" ? "safe" : "warning"}
              dot
            >
              {isCalibrating ? "Checking..." : cameraStatus === "passed" ? "Ready" : "Photo Mode"}
            </HudBadge>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="p-3 bg-slate-50 dark:bg-[#101F23] rounded-xl border border-slate-200 dark:border-[#233A3D]">
              <div className="flex items-center justify-between mb-1.5">
                <Camera className="w-4 h-4 text-sky-600 dark:text-[#0EB29A]" />
                {cameraStatus === "passed" ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-[#4ADE80]" />
                ) : cameraStatus === "error" ? (
                  <AlertTriangle className="w-4 h-4 text-amber-500" />
                ) : (
                  <RefreshCw className="w-4 h-4 text-amber-500 animate-spin" />
                )}
              </div>
              <div className="text-xs font-mono font-bold text-slate-900 dark:text-[#F5FDFF]">CAMERA</div>
              <div className="text-[10px] font-mono text-slate-500 dark:text-[#8C999A] mt-0.5 truncate">
                {cameraResolution}
              </div>
              {cameraStatus === "passed" && luxLevel > 0 && (
                <div className="text-[10px] font-mono text-emerald-600 dark:text-[#4ADE80] mt-0.5">
                  Light: {luxLevel} LUX
                </div>
              )}
            </div>

            <div className="p-3 bg-slate-50 dark:bg-[#101F23] rounded-xl border border-slate-200 dark:border-[#233A3D]">
              <div className="flex items-center justify-between mb-1.5">
                <Sparkles className="w-4 h-4 text-sky-600 dark:text-[#0EB29A]" />
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-[#4ADE80]" />
              </div>
              <div className="text-xs font-mono font-bold text-slate-900 dark:text-[#F5FDFF]">AI ENGINE</div>
              <div className="text-[10px] font-mono text-slate-500 dark:text-[#8C999A] mt-0.5 truncate">
                {aiHealth.mode === "cloud" ? "Cloud AI Ready" : "On-Device AI Ready"}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs font-mono text-emerald-700 dark:text-[#4ADE80] pt-1">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>Edge Lock · Material AI · Quality Check Ready</span>
          </div>
        </ChamferedCard>

        {!isCalibrating && cameraStatus === "error" && (
          <Banner
            status="info"
            title="Photo Upload Mode"
            description="No camera detected — you can upload any workpiece image on the next screen."
          />
        )}

        <div className="pt-2 mt-auto space-y-2">
          <HudButton
            variant="primary"
            size="lg"
            fullWidth
            onClick={() => {
              startAutopilot();
              router.push("/scan");
            }}
            className="flex items-center justify-center gap-2"
          >
            <span>{getUiCopy().common.startScan}</span>
            <ArrowRight className="w-4 h-4" />
          </HudButton>
          <button
            type="button"
            onClick={() => {
              if (typeof window !== "undefined") {
                localStorage.removeItem("harmonix_skip_intro");
              }
              router.push("/language");
            }}
            className="w-full py-2 text-xs font-mono font-semibold text-slate-500 dark:text-[#8C999A] hover:text-sky-600 dark:hover:text-[#0EB29A] transition-colors"
          >
            Change Language / Reset Intro Skip
          </button>
        </div>
      </div>
    </div>
  );
}
