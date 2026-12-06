"use client";

import React, { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import {
  Check,
  Eye,
  Mic,
  Play,
  RotateCcw,
  ScanLine,
  ShieldCheck,
  SkipForward,
  Sliders,
  Stethoscope,
  Volume2,
  X,
} from "lucide-react";
import { speak, cancelSpeech, sleep, isVoiceOn } from "@/utils/voice";
import { useAutopilot } from "@/context/autopilot";
import { VoiceToggle } from "@/components/ui/VoiceToggle";
import { getUiCopy } from "@/utils/i18n";

export type GuideKind =
  | "setup"
  | "scan"
  | "material"
  | "measure"
  | "inspect"
  | "tap"
  | "ar"
  | "twin"
  | "modes"
  | "safety"
  | "stress"
  | "health"
  | "export";

const ROUTE_KIND: Record<string, GuideKind> = {
  "/setup": "setup",
  "/scan": "scan",
  "/material": "material",
  "/viewport": "ar",
  "/measure": "measure",
  "/inspect": "inspect",
  "/tuner": "twin",
  "/modes": "modes",
  "/safety": "safety",
  "/stress": "stress",
  "/defects": "health",
  "/export": "export",
};

const GUIDE_PREF_KEY = "harmonix_guide_pref"; // "yes" | "no"

/** Realistic 3D-projected HTML5 Canvas device & workpiece placement renderer. */
export const Placement3DCanvas: React.FC<{ kind: GuideKind }> = ({ kind }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const W = 360;
    const H = 210;
    canvas.width = W;
    canvas.height = H;

    let raf = 0;
    const start = performance.now();

    const draw = (now: number) => {
      const t = (now - start) / 1000;
      ctx.clearRect(0, 0, W, H);

      // Studio radial backdrop
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, "#0B161A");
      bg.addColorStop(1, "#13262C");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      // Camera parameters with gentle 3D parallax
      const yaw = 0.52 + Math.sin(t * 0.7) * 0.12;
      const pitch = 0.56;
      const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
      const cosP = Math.cos(pitch), sinP = Math.sin(pitch);

      const proj = (x: number, y: number, z: number): [number, number, number] => {
        const rx = x * cosY - z * sinY;
        const rz = x * sinY + z * cosY;
        const ry = y * cosP - rz * sinP;
        const dz = y * sinP + rz * cosP;
        const scale = 340 / (340 + dz);
        return [W * 0.5 + rx * scale, H * 0.62 - ry * scale, dz];
      };

      const fillPoly = (pts: [number, number, number][], fill: string, stroke?: string) => {
        ctx.beginPath();
        pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
        if (stroke) {
          ctx.strokeStyle = stroke;
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      };

      // 3D Desk grid plane (y = 0)
      ctx.strokeStyle = "rgba(56, 189, 248, 0.12)";
      ctx.lineWidth = 1;
      for (let g = -120; g <= 120; g += 30) {
        const [x1, y1] = proj(g, 0, -100);
        const [x2, y2] = proj(g, 0, 100);
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        const [x3, y3] = proj(-120, 0, g * 0.8);
        const [x4, y4] = proj(120, 0, g * 0.8);
        ctx.beginPath(); ctx.moveTo(x3, y3); ctx.lineTo(x4, y4); ctx.stroke();
      }

      // Draw 3D extruded slab helper
      const drawSlab = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, topCol: string, sideCol: string) => {
        const hx = sx / 2, hz = sz / 2;
        const p = [
          proj(cx - hx, cy, cz - hz),
          proj(cx + hx, cy, cz - hz),
          proj(cx + hx, cy, cz + hz),
          proj(cx - hx, cy, cz + hz),
          proj(cx - hx, cy + sy, cz - hz),
          proj(cx + hx, cy + sy, cz - hz),
          proj(cx + hx, cy + sy, cz + hz),
          proj(cx - hx, cy + sy, cz + hz),
        ];
        // Shadow on desk
        fillPoly([proj(cx - hx + 4, 0, cz - hz + 4), proj(cx + hx + 4, 0, cz - hz + 4), proj(cx + hx + 4, 0, cz + hz + 4), proj(cx - hx + 4, 0, cz + hz + 4)], "rgba(0,0,0,0.42)");
        // Front/right sides
        fillPoly([p[3], p[2], p[6], p[7]], sideCol);
        fillPoly([p[1], p[2], p[6], p[5]], sideCol);
        // Top face
        fillPoly([p[4], p[5], p[6], p[7]], topCol, "rgba(255,255,255,0.28)");
        return p;
      };

      // Draw 3D Smartphone hovering above
      const drawPhone3D = (px: number, py: number, pz: number, upright = false) => {
        if (upright) {
          drawSlab(px, py, pz, 46, 86, 8, "#1E293B", "#0F172A");
          const scr = [proj(px - 20, py + 6, pz + 4.5), proj(px + 20, py + 6, pz + 4.5), proj(px + 20, py + 80, pz + 4.5), proj(px - 20, py + 80, pz + 4.5)];
          fillPoly(scr, "#0EA5E9", "#38BDF8");
        } else {
          // Parallel horizontal 3D phone
          drawSlab(px, py, pz, 76, 6, 42, "#1E293B", "#0F172A");
          // Camera lens ring underneath
          const [lx, ly] = proj(px - 18, py - 1, pz - 6);
          ctx.beginPath();
          ctx.arc(lx, ly, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = "#38BDF8";
          ctx.fill();
        }
      };

      if (kind === "setup") {
        drawPhone3D(0, 6, 0, true);
        const [lx, ly] = proj(0, 74, 6);
        const pulse = 8 + Math.sin(t * 4) * 3;
        ctx.beginPath();
        ctx.arc(lx, ly, pulse, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(14, 178, 154, 0.8)";
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (kind === "scan" || kind === "ar") {
        const boardPts = drawSlab(0, 2, 0, 118, 6, 86, "#166534", "#0F3D22");
        const hoverY = 84 + Math.sin(t * 2) * 4;
        // FOV 3D frustum rays
        const [camX, camY] = proj(0, hoverY, 0);
        ctx.strokeStyle = "rgba(56, 189, 248, 0.45)";
        ctx.lineWidth = 1.4;
        [4, 5, 6, 7].forEach((idx, k) => {
          const [bx, by] = boardPts[idx];
          ctx.beginPath(); ctx.moveTo(camX, camY); ctx.lineTo(bx, by); ctx.stroke();
          ctx.beginPath();
          ctx.arc(bx, by, 3.8, 0, Math.PI * 2);
          ctx.fillStyle = kind === "ar" ? "#4ADE80" : "#38BDF8";
          ctx.fill();
          ctx.fillStyle = "#F8FAFC";
          ctx.font = "bold 9px monospace";
          ctx.fillText(`P${k + 1}`, bx + 5, by - 4);
        });
        drawPhone3D(0, hoverY, 0, false);

        // 30 cm vertical callout
        const [d1x, d1y] = proj(74, 4, 0);
        const [d2x, d2y] = proj(74, hoverY, 0);
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = "#38BDF8";
        ctx.beginPath(); ctx.moveTo(d1x, d1y); ctx.lineTo(d2x, d2y); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = "#38BDF8";
        ctx.font = "bold 10px monospace";
        ctx.fillText("30 cm · 0°", d1x + 6, (d1y + d2y) * 0.5);
      } else if (kind === "material") {
        drawSlab(0, 2, 0, 120, 7, 86, "#334155", "#1E293B");
        // Moving specular reflection across 3D surface
        const sx = -45 + ((t * 45) % 90);
        const sPoly = [proj(sx - 10, 9.5, -40), proj(sx + 10, 9.5, -40), proj(sx + 18, 9.5, 40), proj(sx - 2, 9.5, 40)];
        fillPoly(sPoly, "rgba(255,255,255,0.28)");
        const [lx, ly] = proj(0, 96, 0);
        ctx.beginPath();
        ctx.arc(lx, ly, 10 + Math.sin(t * 3) * 2, 0, Math.PI * 2);
        ctx.fillStyle = "#FBBF24";
        ctx.fill();
      } else if (kind === "twin" || kind === "modes" || kind === "safety" || kind === "stress") {
        // 3D Standoff pillars at corners + 3D animated Chladni plate mesh
        for (const [sx, sz] of [[-46, -32], [46, -32], [46, 32], [-46, 32]]) {
          drawSlab(sx, 0, sz, 10, 14, 10, "#818CF8", "#4F46E5");
        }
        const cols = 8, rows = 6;
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const u0 = c / cols, u1 = (c + 1) / cols;
            const v0 = r / rows, v1 = (r + 1) / rows;
            const zAt = (u: number, v: number) =>
              16 + 11 * Math.sin(t * 3.5) * Math.sin(2 * Math.PI * u) * Math.sin(2 * Math.PI * v);
            const p00 = proj((u0 - 0.5) * 120, zAt(u0, v0), (v0 - 0.5) * 86);
            const p10 = proj((u1 - 0.5) * 120, zAt(u1, v0), (v0 - 0.5) * 86);
            const p11 = proj((u1 - 0.5) * 120, zAt(u1, v1), (v1 - 0.5) * 86);
            const p01 = proj((u0 - 0.5) * 120, zAt(u0, v1), (v1 - 0.5) * 86);
            const amp = Math.abs(Math.sin(2 * Math.PI * ((u0 + u1) / 2)) * Math.sin(2 * Math.PI * ((v0 + v1) / 2)));
            const hue = kind === "stress" ? 10 + (1 - amp) * 120 : 175 - amp * 155;
            fillPoly([p00, p10, p11, p01], `hsla(${hue}, 82%, 52%, 0.85)`, "rgba(255,255,255,0.22)");
          }
        }
      } else if (kind === "measure" || kind === "inspect") {
        // metrology & defect scan visual: flat workpiece with laser caliper & inspection scan line
        drawSlab(0, 2, 0, 120, 7, 86, "#1E293B", "#0F172A");
        const scanX = -52 + ((t * 48) % 104);
        const [x0, y0] = proj(scanX, 11, -40);
        const [x1, y1] = proj(scanX, 11, 40);
        ctx.strokeStyle = kind === "inspect" ? "#4ADE80" : "#0EB29A";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      } else {
        // export: dual 3D comparison plates
        drawSlab(-55, 2, 0, 80, 6, 72, "#15803D", "#0F3D22");
        drawSlab(55, 2, 0, 80, 6, 72, "#0284C7", "#1E293B");
        const [rx, ry] = proj(55, 22, 0);
        ctx.fillStyle = "#4ADE80";
        ctx.font = "bold 11px monospace";
        ctx.textAlign = "center";
        ctx.fillText("QC READY ✓", rx, ry);
        ctx.textAlign = "left";
      }

      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [kind]);

  return <canvas ref={canvasRef} className="w-full h-[210px] block bg-[#0B161A]" />;
};

const GUIDES: Record<"setup" | "scan" | "measure" | "inspect" | "tap" | "ar" | "safety" | "health", { Icon: React.ElementType; title: string; cta: string; steps: string[] }> = {
  setup: {
    Icon: Sliders,
    title: "Optical Calibration",
    cta: "Start check",
    steps: [
      "Hold your phone upright and keep the lens clean.",
      "Allow camera access when prompted.",
      "Verify optical readiness to proceed.",
    ],
  },
  scan: {
    Icon: ScanLine,
    title: "Workpiece Scan",
    cta: "Start scanning",
    steps: [
      "Place the workpiece flat on a plain contrasting desk.",
      "Hold your phone 30 cm directly above, parallel to the surface.",
      "Wait for all 4 corners (P1–P4) to lock cleanly.",
    ],
  },
  measure: {
    Icon: ScanLine,
    title: "Scale & Geometry",
    cta: "Calibrate scale",
    steps: [
      "Select a reference preset or enter a known edge length in mm.",
      "Review width, height, corner angles, and squareness error.",
    ],
  },
  inspect: {
    Icon: ShieldCheck,
    title: "Surface Defect Scan",
    cta: "Run scan",
    steps: [
      "OpenCV inspects scratches, cracks, pits, stains, and glare.",
      "Tap any bounding box to inspect defect metrics and verdict.",
    ],
  },
  tap: {
    Icon: Mic,
    title: "Vibration Check",
    cta: "Start",
    steps: ["Place item on foam or corner supports matching your setup."],
  },
  ar: {
    Icon: Eye,
    title: "3D AR Chladni Grains",
    cta: "Open AR",
    steps: [
      "Hold the phone 30 cm above the item.",
      "Switch between AR, 3D orbit mesh, and Chladni sand grains.",
    ],
  },
  safety: {
    Icon: ShieldCheck,
    title: "Part Safety",
    cta: "Check parts",
    steps: [
      "Green spots are calm; red zones shake most.",
      "Place supports at green spots to protect parts.",
    ],
  },
  health: {
    Icon: Stethoscope,
    title: "Health Check",
    cta: "Run check",
    steps: [
      "Keep item steady at room temperature.",
      "AI checks surface and structure for any damage.",
    ],
  },
};

interface TestGuideProps {
  kind: GuideKind;
  open: boolean;
  onDone: () => void;
}

export const TestGuide: React.FC<TestGuideProps> = ({ kind, open, onDone }) => {
  const guide = GUIDES[kind as keyof typeof GUIDES] ?? GUIDES.scan;
  const GuideIcon = guide.Icon;
  const { enabled } = useAutopilot();
  const [active, setActive] = useState<number>(0);
  const [finished, setFinished] = useState<boolean>(false);
  const runId = useRef<number>(0);
  const autopilotRef = useRef<boolean>(enabled);
  autopilotRef.current = enabled;
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  const run = async () => {
    const id = ++runId.current;
    setFinished(false);
    setActive(0);
    for (let i = 0; i < guide.steps.length; i++) {
      if (runId.current !== id) return;
      setActive(i);
      const t0 = Date.now();
      if (isVoiceOn()) {
        await speak(guide.steps[i]);
        await sleep(Math.max(500, 2400 - (Date.now() - t0)));
      } else {
        await sleep(2800);
      }
    }
    if (runId.current !== id) return;
    setFinished(true);
    if (autopilotRef.current) {
      await sleep(500);
      if (runId.current === id) onDoneRef.current();
    }
  };

  useEffect(() => {
    if (!open) {
      runId.current++;
      cancelSpeech();
      return;
    }
    void run();
    return () => {
      runId.current++;
      cancelSpeech();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, kind]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[70] bg-slate-900/75 backdrop-blur-sm flex items-end justify-center">
      <div className="w-full max-w-[440px] bg-white dark:bg-[#0D191C] rounded-t-3xl p-5 pb-6 shadow-2xl max-h-[94vh] overflow-y-auto pop-in">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-sky-50 dark:bg-[#1C332E] border border-sky-200 dark:border-[#0EB29A]/40 text-sky-600 dark:text-[#0EB29A] flex items-center justify-center">
              <GuideIcon className="w-5 h-5" />
            </span>
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-[#F5FDFF]">{guide.title}</h2>
          </div>
          <VoiceToggle />
        </div>

        <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-[#294044] mb-3">
          <Placement3DCanvas kind={kind} />
        </div>

        <ol className="space-y-2 mb-4">
          {guide.steps.map((s, i) => (
            <li
              key={i}
              className={`flex gap-2.5 items-start rounded-xl px-3 py-2 text-[13px] leading-snug ${
                i === active && !finished
                  ? "bg-sky-50 dark:bg-[#1C332E] text-slate-900 dark:text-[#F5FDFF] font-semibold ring-1 ring-sky-300 dark:ring-[#0EB29A]"
                  : "text-slate-500 dark:text-[#8C999A]"
              }`}
            >
              <span className="mt-0.5 w-5 h-5 shrink-0 rounded-full text-[11px] font-bold flex items-center justify-center bg-sky-600 text-white dark:bg-[#0EB29A] dark:text-[#0D191C]">
                {i < active || finished ? <Check className="w-3 h-3" /> : i + 1}
              </span>
              <span>{s}</span>
            </li>
          ))}
        </ol>

        <div className="flex gap-2">
          <button
            onClick={() => void run()}
            className="h-12 px-4 rounded-2xl border-2 border-slate-200 dark:border-[#294044] text-slate-700 dark:text-[#F5FDFF] font-bold text-sm flex items-center gap-1.5"
          >
            <RotateCcw className="w-4 h-4" /> Replay
          </button>
          <button
            onClick={() => {
              runId.current++;
              cancelSpeech();
              onDone();
            }}
            className="flex-1 h-12 rounded-2xl bg-slate-900 text-white dark:bg-[#0EB29A] dark:text-[#0D191C] font-bold text-sm flex items-center justify-center gap-2"
          >
            {finished ? <Play className="w-4 h-4" /> : <SkipForward className="w-4 h-4" />}
            <span>{guide.cta}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

/**
 * Multilingual 3D Placement Guide & Opt-in Prompt:
 * - Before OpenCV capture (/scan), asks if the user wants 3D placement guidance.
 * - If Yes, shows the realistic 3D Canvas + voice guidance before each screen starts.
 */
export const StepPlacementCoach: React.FC = () => {
  const pathname = usePathname();
  const kind = ROUTE_KIND[pathname];
  const copy = getUiCopy();
  const stepCopy = kind ? copy.steps[pathname] : undefined;

  const [pref, setPref] = useState<"ask" | "yes" | "no">("no");
  const [modalOpen, setModalOpen] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === "undefined" || !kind || !stepCopy) return;
    const saved = window.sessionStorage.getItem(GUIDE_PREF_KEY);
    if (pathname === "/scan" && !saved) {
      setPref("ask");
      setModalOpen(false);
      return;
    }
    if (saved === "yes") {
      setPref("yes");
      setModalOpen(true);
      if (isVoiceOn()) void speak(stepCopy.voice, { interrupt: true });
    } else {
      setPref("no");
      setModalOpen(false);
    }
    return () => cancelSpeech();
  }, [pathname, kind, stepCopy]);

  useEffect(() => {
    const onOpen = () => {
      setModalOpen(true);
      if (stepCopy && isVoiceOn()) void speak(stepCopy.voice, { interrupt: true });
    };
    window.addEventListener("harmonix:open-3d-guide", onOpen);
    return () => window.removeEventListener("harmonix:open-3d-guide", onOpen);
  }, [stepCopy]);

  if (!kind || !stepCopy) return null;

  const choosePref = (choice: "yes" | "no") => {
    if (typeof window !== "undefined") {
      window.sessionStorage.setItem(GUIDE_PREF_KEY, choice);
    }
    setPref(choice);
    if (choice === "yes") {
      setModalOpen(true);
      if (isVoiceOn()) void speak(stepCopy.voice, { interrupt: true });
    } else {
      setModalOpen(false);
      cancelSpeech();
    }
  };

  return (
    <>
      {/* Opt-in prompt before OpenCV edge capture */}
      {pref === "ask" && (
        <div className="fixed inset-0 z-[75] bg-slate-900/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-[380px] rounded-2xl bg-white dark:bg-[#0D191C] border border-slate-200 dark:border-[#294044] p-5 space-y-3.5 shadow-2xl">
            <h3 className="text-base font-extrabold text-slate-900 dark:text-[#F5FDFF]">
              {copy.guidePromptTitle}
            </h3>
            <p className="text-xs text-slate-600 dark:text-[#8C999A] leading-relaxed">
              {copy.guidePromptDesc}
            </p>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => choosePref("no")}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 dark:border-[#294044] text-xs font-bold text-slate-700 dark:text-[#8C999A]"
              >
                {copy.guideNo}
              </button>
              <button
                type="button"
                onClick={() => choosePref("yes")}
                className="flex-1 min-h-[44px] rounded-xl bg-sky-600 dark:bg-[#0EB29A] text-white dark:text-[#0D191C] text-xs font-extrabold"
              >
                {copy.guideYes}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pre-screen 3D Placement + Voice Modal when opted in or tapped from header */}
      {modalOpen && (
        <div className="fixed inset-0 z-[75] bg-slate-900/75 backdrop-blur-sm flex items-end justify-center">
          <div className="w-full max-w-[480px] bg-white dark:bg-[#0D191C] rounded-t-2xl p-5 pb-6 shadow-2xl space-y-3 pop-in">
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <div className="text-[11px] font-mono font-bold text-sky-600 dark:text-[#0EB29A] uppercase">
                  {stepCopy.title}
                </div>
                <div className="text-sm font-extrabold text-slate-900 dark:text-[#F5FDFF] truncate">
                  {stepCopy.hint}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  cancelSpeech();
                  setModalOpen(false);
                }}
                aria-label="Close guide"
                className="w-11 h-11 rounded-full bg-slate-100 dark:bg-[#15282C] flex items-center justify-center text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-[#294044]">
              <Placement3DCanvas kind={kind} />
            </div>

            <p className="text-xs text-slate-600 dark:text-[#DDF0C2] leading-relaxed">
              {stepCopy.voice}
            </p>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void speak(stepCopy.voice, { interrupt: true })}
                className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-[#294044] text-xs font-bold text-slate-700 dark:text-[#F5FDFF] flex items-center gap-1.5"
              >
                <Volume2 className="w-4 h-4" />
                <span>{copy.guideReplay}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  cancelSpeech();
                  setModalOpen(false);
                }}
                className="flex-1 min-h-[44px] rounded-xl bg-slate-900 dark:bg-[#0EB29A] text-white dark:text-[#0D191C] text-xs font-extrabold flex items-center justify-center gap-1.5"
              >
                <Play className="w-4 h-4" />
                <span>{copy.guideContinue}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
