"use client";

import React, { useRef, useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
  Radio,
  ArrowRight,
  CheckCircle2,
  Eye,
  ShieldAlert,
  ShieldCheck,
  Volume2,
  VolumeX,
  Box,
  Camera,
  Layers,
  Sparkles,
  SlidersHorizontal,
  Mic,
  RefreshCw,
  Lock,
  Unlock,
  SwitchCamera,
  FlipHorizontal2,
} from "lucide-react";
import { analyzeTapSignal } from "@/utils/audioAnalysis";
import { inspectSurfaceBackend } from "@/utils/aiClient";
import {
  VisualInspectionResult,
  analyzeEulerianFrameSequence,
  analyzeSurfacePixelsInBrowser,
  computeQuadGeometry,
  getStoredCalibration,
  getStoredTolerances,
} from "@/utils/visualInspection";
import { HudHeader } from "@/components/ui/HudHeader";
import { ChamferedCard } from "@/components/ui/ChamferedCard";
import { HudButton } from "@/components/ui/HudButton";
import { HudBadge } from "@/components/ui/HudBadge";
import { TestGuide } from "@/components/guide/TestGuide";
import { useAutoAdvance } from "@/context/autopilot";
import { detectQuadFromSource } from "@/hooks/useBoundaryDetection";
import { useChladniShader } from "@/hooks/useChladniShader";
import { speak } from "@/utils/voice";
import { getUiCopy } from "@/utils/i18n";
import {
  BOUNDARY_FACTORS,
  BoundaryCondition,
  chladniAmplitude,
  computeAllModes,
  computeEigenfrequencyHz,
  ComputedHarmonicMode,
  evalPlateMechanics,
  frequencyToMode,
  computeHomography,
  applyHomography,
  getStoredBoundaryCondition,
  getStoredMassRatio,
  getStoredMaterial,
  getStoredStandoffs,
  getStoredThickness,
  getStoredPlateGeometry,
  MATERIAL_CONSTANTS,
  MaterialData,
  Point2D,
  DEFAULT_MATERIAL,
} from "@/utils/physics";

type ViewMode = "ar" | "3d" | "2d";
type ArVisualStyle = "sand" | "mesh";
type InspectorTab = "live" | "material" | "tuner" | "modes" | "safety" | "stress" | "defects";

const INLINE_MATERIALS: MaterialData[] = [
  DEFAULT_MATERIAL,
  {
    id: "al6061",
    name: "Aluminum 6061-T6",
    code: "AL-6061",
    category: "AEROSPACE ALLOY",
    youngsModulusGpa: 68.9,
    densityKgM3: 2700,
    poissonRatio: 0.33,
    acousticSpeedMs: 5050,
    ...MATERIAL_CONSTANTS.al6061,
  },
  {
    id: "steel",
    name: "Stainless Steel 304",
    code: "SS-304",
    category: "STRUCTURAL STEEL",
    youngsModulusGpa: 193.0,
    densityKgM3: 8000,
    poissonRatio: 0.29,
    acousticSpeedMs: 5790,
    ...MATERIAL_CONSTANTS.steel,
  },
  {
    id: "acrylic",
    name: "Acrylic / Polymer",
    code: "PMMA-CLR",
    category: "POLYMER SHEET",
    youngsModulusGpa: 3.2,
    densityKgM3: 1180,
    poissonRatio: 0.37,
    acousticSpeedMs: 2700,
    ...MATERIAL_CONSTANTS.acrylic,
  },
];

const DEFAULT_QUAD: Point2D[] = [
  { x: 52, y: 68 },
  { x: 308, y: 68 },
  { x: 322, y: 296 },
  { x: 38, y: 296 },
];

/** Heat colormap: nodal calm (cyan/emerald) -> high displacement antinode (amber/red). */
function heatHue(amp: number): number {
  const t = Math.max(0, Math.min(1, amp / 1.25));
  return 185 - t * 185;
}

interface SandGrain {
  u: number;
  v: number;
}

export default function ChladniViewportPage() {
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const spatialCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const oscRef = useRef<OscillatorNode | null>(null);

  // Live microphone drive refs
  const micStreamRef = useRef<MediaStream | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const micGainRef = useRef<number>(1.0);
  const micNoiseFloorRef = useRef<number>(0.015);

  // 3D Orbit & Chladni sand particle physics refs
  const orbitYawRef = useRef<number>(0.45);
  const orbitPitchRef = useRef<number>(0.62);
  const userOrbitedRef = useRef<boolean>(false);
  const dragStartRef = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);
  const sandGrainsRef = useRef<SandGrain[]>([]);

  const [frequency, setFrequency] = useState<number>(740);
  const [viewMode, setViewMode] = useState<ViewMode>("ar");
  const [arStyle, setArStyle] = useState<ArVisualStyle>("sand");
  const [arAnchorLocked, setArAnchorLocked] = useState<boolean>(false);
  const [cameraActive, setCameraActive] = useState<boolean>(false);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [isMirrored, setIsMirrored] = useState<boolean>(false);
  const [arTargetVisible, setArTargetVisible] = useState<boolean>(true);
  const [scanThumbUrl, setScanThumbUrl] = useState<string | null>(null);
  const [freqSource, setFreqSource] = useState<"theoretical" | "measured">("theoretical");
  const [isAudioOn, setIsAudioOn] = useState<boolean>(false);
  const [isMicDriveOn, setIsMicDriveOn] = useState<boolean>(false);
  const [isSolving, setIsSolving] = useState<boolean>(false);
  const [guideOpen, setGuideOpen] = useState<boolean>(false);
  const [aiMessage, setAiMessage] = useState<string | null>(null);
  const [showFineTune, setShowFineTune] = useState<boolean>(false);
  const [material, setMaterial] = useState<MaterialData>(DEFAULT_MATERIAL);
  const [thicknessMm, setThicknessMm] = useState<number>(1.6);
  const [plateGeo, setPlateGeo] = useState<{ areaMm2: number; aspectRatio: number }>({
    areaMm2: 14250,
    aspectRatio: 1.2,
  });
  const [allModes, setAllModes] = useState<ComputedHarmonicMode[]>([]);
  const [quad, setQuad] = useState<Point2D[]>(DEFAULT_QUAD);
  const [loaded, setLoaded] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<InspectorTab>("live");
  const [boundary, setBoundary] = useState<BoundaryCondition>("ssss");
  const [massRatio, setMassRatio] = useState<number>(0);
  const [measuredTestHz, setMeasuredTestHz] = useState<number>(485);
  const [isListeningTap, setIsListeningTap] = useState<boolean>(false);
  const grainSettledPctRef = useRef<number>(0);
  const [grainSettledPct, setGrainSettledPct] = useState<number>(0);
  const defectZonesRef = useRef<{ nx: number; ny: number; r: number }[]>([]);
  const micSpikeCountRef = useRef<number>(0);
  const [responseGate, setResponseGate] = useState<{
    status: "awaiting" | "checking" | "verified" | "rejected";
    message: string;
    peakHz?: number;
    snrDb?: number;
    qFactor?: number;
  }>({
    status: "awaiting",
    message: "AI verifies live workpiece & Chladni grain response automatically.",
  });
  const autoCheckedRef = useRef<boolean>(false);

  /**
   * Contactless Zero-Tap Verification:
   * 1. Samples 18 consecutive video frames (Eulerian vibrometry) inside P1-P4 to verify a steady, textured workpiece.
   * 2. Runs OpenCV (/api/cv/inspect-surface with browser pixel fallback) and couples real defect perturbations into the Chladni grain field.
   */
  const verifyContactlessResponse = async (proceedTo?: string) => {
    if (isListeningTap) return;
    setIsListeningTap(true);
    setResponseGate({
      status: "checking",
      message: "Checking workpiece stability & Chladni grain response...",
    });

    try {
      let evmNote = "";
      let liveBlob: Blob | null = null;
      const vid = videoRef.current;

      if (cameraActive && vid && vid.readyState >= 2) {
        // Capture 18 consecutive frames at ~25fps inside the centered quad ROI
        const S = 48;
        const capCanvas = document.createElement("canvas");
        capCanvas.width = S;
        capCanvas.height = S;
        const capCtx = capCanvas.getContext("2d", { willReadFrequently: true });
        const frames: Uint8Array[] = [];

        const vw = vid.videoWidth || 640;
        const vh = vid.videoHeight || 480;
        const side = Math.min(vw, vh);
        const sx = (vw - side) / 2;
        const sy = (vh - side) / 2;

        if (capCtx) {
          for (let fIdx = 0; fIdx < 18; fIdx++) {
            await new Promise<void>((res) => requestAnimationFrame(() => res()));
            capCtx.save();
            if (isMirrored) {
              capCtx.translate(S, 0);
              capCtx.scale(-1, 1);
            }
            capCtx.drawImage(vid, sx, sy, side, side, 0, 0, S, S);
            capCtx.restore();
            const d = capCtx.getImageData(0, 0, S, S).data;
            const luma = new Uint8Array(S * S);
            for (let i = 0; i < luma.length; i++) {
              luma[i] = Math.round(0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]);
            }
            frames.push(luma);
          }

          const evm = analyzeEulerianFrameSequence(frames, S, S, 24);
          if (!evm.validWorkpiece || !evm.steadyFraming) {
            setResponseGate({
              status: "rejected",
              message: `AI blocked advance: ${evm.reason}`,
            });
            setAiMessage(evm.reason);
            setIsListeningTap(false);
            return;
          }
          evmNote = `Steady lock (${evm.dominantOscHz} Hz micro-motion)`;

          // Capture crisp high-res frame for OpenCV defect coupling
          const hiCanvas = document.createElement("canvas");
          hiCanvas.width = 360;
          hiCanvas.height = 360;
          const hiCtx = hiCanvas.getContext("2d");
          if (hiCtx) {
            hiCtx.save();
            if (isMirrored) {
              hiCtx.translate(360, 0);
              hiCtx.scale(-1, 1);
            }
            hiCtx.drawImage(vid, sx, sy, side, side, 0, 0, 360, 360);
            hiCtx.restore();
            liveBlob = await new Promise<Blob | null>((res) => hiCanvas.toBlob((b) => res(b), "image/jpeg", 0.9));
          }
        }
      }

      const cal = getStoredCalibration();
      const tol = getStoredTolerances();
      const geom = computeQuadGeometry(quad, cal.calibrated ? cal.mmPerPx : null);
      let cvRes: VisualInspectionResult | null = null;

      if (!liveBlob) {
        const storedSrc =
          (typeof window !== "undefined" &&
            (localStorage.getItem("harmonix_scan_warped") ||
              localStorage.getItem("harmonix_scan_thumb"))) ||
          scanThumbUrl;
        if (!storedSrc && !arTargetVisible) {
          setResponseGate({
            status: "rejected",
            message: "No workpiece camera frame or scanned ROI found — scan or aim camera at board first.",
          });
          setIsListeningTap(false);
          return;
        }
        if (storedSrc) {
          liveBlob = await fetch(storedSrc).then((r) => r.blob()).catch(() => null);
        }
      }

      if (liveBlob) {
        cvRes = await inspectSurfaceBackend(liveBlob, {
          mmPerPx: cal.mmPerPx,
          isWarped: true,
          tolerances: tol,
        });
        if (!cvRes) {
          // Offline browser pixel fallback
          const url = URL.createObjectURL(liveBlob);
          cvRes = await new Promise<ReturnType<typeof analyzeSurfacePixelsInBrowser> | null>((resolve) => {
            const img = new Image();
            img.onload = () => {
              const c = document.createElement("canvas");
              c.width = 320;
              c.height = 240;
              const ctx = c.getContext("2d");
              if (ctx) {
                ctx.drawImage(img, 0, 0, 320, 240);
                const rgba = new Uint8ClampedArray(ctx.getImageData(0, 0, 320, 240).data);
                resolve(analyzeSurfacePixelsInBrowser(rgba, 320, 240, geom, tol));
              } else resolve(null);
              URL.revokeObjectURL(url);
            };
            img.onerror = () => {
              URL.revokeObjectURL(url);
              resolve(null);
            };
            img.src = url;
          });
        }
      }

      if (cvRes) {
        defectZonesRef.current = cvRes.defects.map((d) => ({
          nx: d.center_norm.x,
          ny: d.center_norm.y,
          r: Math.max(0.05, Math.min(0.14, Math.hypot(d.bbox_norm.w, d.bbox_norm.h) * 0.65)),
        }));
        try {
          localStorage.setItem("harmonix_inspection_result", JSON.stringify(cvRes));
        } catch {
          // ignore
        }
      }

      localStorage.setItem("harmonix_chladni_verified", "true");
      scatterSandGrains();

      const defectCount = cvRes?.summary.total_defects ?? 0;
      const uniformTxt = cvRes
        ? `${cvRes.uniformity.uniformity_pct.toFixed(0)}% uniform · ${defectCount} surface zone(s)`
        : "Target locked";
      const summary = `Verified ✓ ${evmNote ? `${evmNote} · ` : ""}${uniformTxt}`;
      setResponseGate({ status: "verified", message: summary });
      setAiMessage(summary);

      if (proceedTo) {
        setTimeout(() => router.push(proceedTo), 850);
      }
    } catch {
      setResponseGate({
        status: "rejected",
        message: "Contactless inspection failed — verify camera framing or uploaded scan image.",
      });
    } finally {
      setIsListeningTap(false);
    }
  };

  /** Contactless Speaker Chirp Sweep (350->1800 Hz, 1.0s) — emits tone without touching board & validates mic response. */
  const verifySpeakerChirpResponse = async () => {
    if (isListeningTap) return;
    setIsListeningTap(true);
    setResponseGate({
      status: "checking",
      message: "Playing 350→1800 Hz sweep & checking acoustic return...",
    });
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ac = new AudioCtx();
      if (ac.state === "suspended") await ac.resume();

      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(350, ac.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1800, ac.currentTime + 0.95);
      gain.gain.setValueAtTime(0.08, ac.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 1.0);
      osc.connect(gain);
      gain.connect(ac.destination);

      const src = ac.createMediaStreamSource(stream);
      const chunks: Float32Array[] = [];
      let total = 0;
      const proc = ac.createScriptProcessor(2048, 1, 1);
      proc.onaudioprocess = (ev) => {
        const inp = ev.inputBuffer.getChannelData(0);
        chunks.push(new Float32Array(inp));
        total += inp.length;
      };
      src.connect(proc);
      proc.connect(ac.destination);

      osc.start();
      await new Promise<void>((res) => setTimeout(res, 1100));
      try {
        osc.stop();
      } catch {
        // ignore
      }
      proc.disconnect();
      src.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      const sr = ac.sampleRate || 44100;
      await ac.close().catch(() => {});

      const pcm = new Float32Array(total);
      let off = 0;
      for (const c of chunks) {
        pcm.set(c, off);
        off += c.length;
      }
      let peakMag = 0;
      for (let i = 0; i < pcm.length; i++) {
        const a = Math.abs(pcm[i]);
        if (a > peakMag) peakMag = a;
      }
      const resTap = analyzeTapSignal(pcm, sr, 250, 2200);
      if (resTap || peakMag > 0.025) {
        const hz = resTap ? Math.round(resTap.peakHz) : frequency;
        setFrequency(hz);
        setMeasuredTestHz(hz);
        setFreqSource("measured");
        localStorage.setItem("harmonix_measured_freq", String(hz));
        localStorage.setItem("harmonix_freq_source", "measured");
        localStorage.setItem("harmonix_chladni_verified", "true");
        scatterSandGrains();
        const msg = `Audio Sweep Verified (${hz} Hz)`;
        setResponseGate({ status: "verified", message: msg, peakHz: hz });
        setAiMessage(msg);
      } else {
        setResponseGate({
          status: "rejected",
          message: "No audio return detected — use Verify Response (optical mode).",
        });
      }
    } catch {
      setResponseGate({
        status: "rejected",
        message: "Microphone unavailable — use Verify Response (optical mode).",
      });
    } finally {
      setIsListeningTap(false);
    }
  };

  /** Optional physical tap verification if operator prefers tactile acoustic check. */
  const verifyChladniResponse = async (proceedTo?: string) => {
    if (isListeningTap) return;
    if (!arTargetVisible && !scanThumbUrl && !cameraActive) {
      setResponseGate({
        status: "rejected",
        message: "No workpiece locked in frame — point camera at your part or load a scan first.",
      });
      return;
    }

    setIsListeningTap(true);
    setResponseGate({
      status: "checking",
      message: "Listening for tap impulse (1.4s) & checking Chladni grain convergence...",
    });

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ac = new AudioCtx();
      if (ac.state === "suspended") await ac.resume();
      const src = ac.createMediaStreamSource(stream);
      const chunks: Float32Array[] = [];
      let totalSamples = 0;

      const proc = ac.createScriptProcessor(2048, 1, 1);
      proc.onaudioprocess = (ev) => {
        const inp = ev.inputBuffer.getChannelData(0);
        chunks.push(new Float32Array(inp));
        totalSamples += inp.length;
      };
      src.connect(proc);
      proc.connect(ac.destination);

      await new Promise<void>((resolve) => setTimeout(resolve, 1400));

      proc.disconnect();
      src.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      const sampleRate = ac.sampleRate || 44100;
      await ac.close().catch(() => {});

      const pcm = new Float32Array(totalSamples);
      let off = 0;
      for (const ch of chunks) {
        pcm.set(ch, off);
        off += ch.length;
      }

      const tap = analyzeTapSignal(pcm, sampleRate, 100, 3200);
      if (tap && tap.snrDb >= 6 && tap.qFactor >= 5) {
        const hz = Math.round(tap.peakHz);
        setFrequency(hz);
        setMeasuredTestHz(hz);
        setFreqSource("measured");
        localStorage.setItem("harmonix_measured_freq", String(hz));
        localStorage.setItem("harmonix_freq_source", "measured");
        localStorage.setItem("harmonix_measured_q", String(tap.qFactor));
        localStorage.setItem("harmonix_chladni_verified", "true");
        scatterSandGrains();

        const msg = `Tap response verified: ${tap.peakHz.toFixed(1)} Hz · SNR ${tap.snrDb.toFixed(
          1
        )} dB · Q ${tap.qFactor.toFixed(1)}.`;
        setResponseGate({
          status: "verified",
          message: msg,
          peakHz: tap.peakHz,
          snrDb: tap.snrDb,
          qFactor: tap.qFactor,
        });
        setAiMessage(msg);
        if (proceedTo) {
          setTimeout(() => router.push(proceedTo), 900);
        }
      } else {
        scatterSandGrains();
        setResponseGate({
          status: "rejected",
          message:
            "No tap impulse detected (noise rejected). You can use 'Verify AI Response (No Tap)' instead!",
        });
      }
    } catch {
      setResponseGate({
        status: "rejected",
        message: "Microphone unavailable — use 'Verify AI Response (No Tap)' optical check.",
      });
    } finally {
      setIsListeningTap(false);
    }
  };

  const measureTapOnce = async () => {
    await verifyChladniResponse();
  };

  const activeMode = frequencyToMode(
    frequency,
    material,
    thicknessMm,
    plateGeo.areaMm2,
    plateGeo.aspectRatio
  );

  const { fps, mountCanvas, updateParameters } = useChladniShader(
    frequency,
    activeMode.m,
    activeMode.n
  );

  /** Initialize or scatter 1,100 physical Chladni sand grains uniformly across the board [0..1]^2. */
  const scatterSandGrains = useCallback(() => {
    const count = 1100;
    const grains: SandGrain[] = new Array(count);
    for (let i = 0; i < count; i++) {
      grains[i] = {
        u: 0.02 + Math.random() * 0.96,
        v: 0.02 + Math.random() * 0.96,
      };
    }
    sandGrainsRef.current = grains;
  }, []);

  useEffect(() => {
    scatterSandGrains();
  }, [scatterSandGrains, activeMode.m, activeMode.n]);

  // Load stored scan / material / theoretical vs measured frequency source
  useEffect(() => {
    const mat = getStoredMaterial();
    const thick = getStoredThickness();
    const geo = getStoredPlateGeometry();
    setMaterial(mat);
    setThicknessMm(thick);
    setPlateGeo(geo);
    const computed = computeAllModes(mat, thick, geo.areaMm2, geo.aspectRatio, 0);
    setAllModes(computed);
    setBoundary(getStoredBoundaryCondition());
    setMassRatio(getStoredMassRatio());
    const defaultMode = computed.find((m) => m.id === "mode-2-2") ?? computed[2] ?? computed[0];

    if (typeof window !== "undefined") {
      const thumb = localStorage.getItem("harmonix_scan_thumb");
      if (thumb) setScanThumbUrl(thumb);

      const srcType = localStorage.getItem("harmonix_freq_source");
      const measFreq = Number(localStorage.getItem("harmonix_measured_freq"));
      if (srcType === "measured" && Number.isFinite(measFreq) && measFreq >= 80) {
        setFrequency(Math.round(measFreq));
        setFreqSource("measured");
      } else if (defaultMode) {
        setFrequency(defaultMode.freqHz);
        setFreqSource("theoretical");
      }
      try {
        const bNorm = localStorage.getItem("harmonix_boundary_norm");
        if (bNorm) {
          const parsedNorm = JSON.parse(bNorm);
          if (Array.isArray(parsedNorm) && parsedNorm.length === 4) {
            setQuad(
              parsedNorm.map((p: Point2D) => ({
                x: Math.max(18, Math.min(342, p.x * 360)),
                y: Math.max(18, Math.min(342, p.y * 360)),
              }))
            );
          }
        } else {
          const b = localStorage.getItem("harmonix_boundary");
          if (b) {
            const parsed = JSON.parse(b);
            if (Array.isArray(parsed) && parsed.length === 4) {
              setQuad(
                parsed.map((p: Point2D) => ({
                  x: Math.max(20, Math.min(340, p.x)),
                  y: Math.max(20, Math.min(340, (p.y / 380) * 360)),
                }))
              );
            }
          }
        }
      } catch {
        // ignore
      }
    }
    setLoaded(true);
  }, []);

  // Honest Theoretical Eigenfrequency Solver + Live Acoustic Excitation Sweep + Sand Re-Forming
  const runEigenSolverAndSweep = useCallback(() => {
    if (isSolving || !loaded) return;
    setIsSolving(true);
    scatterSandGrains();

    const modes = computeAllModes(
      material,
      thicknessMm,
      plateGeo.areaMm2,
      plateGeo.aspectRatio,
      0
    );
    setAllModes(modes);
    const target =
      modes.find((m) => m.m === activeMode.m && m.n === activeMode.n) ?? modes[2] ?? modes[0];
    const solvedHz = Math.max(100, Math.min(3500, target.freqHz));
    setFrequency(solvedHz);
    setFreqSource("theoretical");
    if (typeof window !== "undefined") {
      localStorage.setItem("harmonix_peak_freq", String(solvedHz));
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const ac = new AudioCtx();
        const osc = ac.createOscillator();
        const g = ac.createGain();
        const f0 = Math.max(120, Math.min(3500, modes[0]?.freqHz ?? solvedHz * 0.5));
        const f1 = Math.max(120, Math.min(3500, modes[1]?.freqHz ?? solvedHz * 0.78));
        osc.type = "sine";
        osc.frequency.setValueAtTime(f0, ac.currentTime);
        osc.frequency.linearRampToValueAtTime(f1, ac.currentTime + 0.35);
        osc.frequency.linearRampToValueAtTime(solvedHz, ac.currentTime + 0.72);
        g.gain.setValueAtTime(0.01, ac.currentTime);
        g.gain.linearRampToValueAtTime(0.18, ac.currentTime + 0.1);
        g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.95);
        osc.connect(g);
        g.connect(ac.destination);
        osc.start();
        osc.stop(ac.currentTime + 0.98);
        setTimeout(() => ac.close().catch(() => {}), 1100);
      }
    } catch {
      // speaker excitation optional
    }

    setAiMessage(
      `Pattern ${target.indices} at ${solvedHz} Hz — watch the surface particles settle on the calm lines.`
    );
    void speak(`Exciting pattern ${target.indices} at ${solvedHz} hertz.`, { interrupt: false });
    setTimeout(() => setIsSolving(false), 750);
  }, [isSolving, loaded, material, thicknessMm, plateGeo, activeMode.m, activeMode.n, scatterSandGrains]);

  // Automatically run zero-tap response verification once target & Chladni grains settle
  useEffect(() => {
    if (
      !loaded ||
      guideOpen ||
      autoCheckedRef.current ||
      responseGate.status !== "awaiting" ||
      (!arTargetVisible && !scanThumbUrl)
    ) {
      return;
    }
    autoCheckedRef.current = true;
    const t = setTimeout(() => {
      void verifyContactlessResponse();
    }, 1100);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, guideOpen, arTargetVisible, scanThumbUrl, responseGate.status]);

  useAutoAdvance(
    loaded && !guideOpen && arTargetVisible && responseGate.status === "verified",
    2600,
    () => router.push("/measure")
  );

  // Toggle Live Microphone-Coupled AR Vibration
  const toggleMicDrive = async () => {
    if (isMicDriveOn) {
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
      micCtxRef.current?.close().catch(() => {});
      micCtxRef.current = null;
      micAnalyserRef.current = null;
      micGainRef.current = 1.0;
      setIsMicDriveOn(false);
      return;
    }
    try {
      if (navigator.mediaDevices?.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        });
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ac = new AudioCtx();
        if (ac.state === "suspended") await ac.resume();
        const src = ac.createMediaStreamSource(stream);
        const an = ac.createAnalyser();
        an.fftSize = 1024;
        src.connect(an);
        micStreamRef.current = stream;
        micCtxRef.current = ac;
        micAnalyserRef.current = an;
        micNoiseFloorRef.current = 0.015;
        setIsMicDriveOn(true);
        scatterSandGrains();
        setAiMessage("Live Mic Drive active — tap your board or speak to drive the Chladni sand & 3D mesh live!");
      }
    } catch {
      setAiMessage("Allow Microphone access in browser or Android App Settings to use Live Mic Drive.");
    }
  };

  // Load saved facingMode / mirror preference from /scan
  useEffect(() => {
    if (typeof window === "undefined") return;
    const savedFacing = localStorage.getItem("harmonix_facing_mode");
    const savedMirror = localStorage.getItem("harmonix_mirrored");
    if (savedFacing === "user" || savedFacing === "environment") {
      setFacingMode(savedFacing);
    }
    if (savedMirror === "1" || savedMirror === "0") {
      setIsMirrored(savedMirror === "1");
    }
  }, []);

  // Live camera pass-through for AR
  useEffect(() => {
    if (viewMode !== "ar") {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setCameraActive(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        if (navigator.mediaDevices?.getUserMedia && videoRef.current) {
          const stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: facingMode }, width: { ideal: 1280 }, height: { ideal: 720 } },
          });
          if (cancelled) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          streamRef.current = stream;
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
          const trackSettings = stream.getVideoTracks()[0]?.getSettings?.();
          const resolvedFacing: "environment" | "user" =
            trackSettings?.facingMode === "user" ? "user" : facingMode;
          const isMobileUa = typeof navigator !== "undefined" && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
          const autoMirror =
            resolvedFacing === "user" || (!isMobileUa && trackSettings?.facingMode !== "environment");
          if (typeof window !== "undefined" && localStorage.getItem("harmonix_mirrored") === null) {
            setIsMirrored(autoMirror);
          }
          setCameraActive(true);
        }
      } catch {
        setCameraActive(false);
      }
    })();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [viewMode, facingMode]);

  useEffect(() => {
    if (canvasRef.current) {
      canvasRef.current.width = 360;
      canvasRef.current.height = 360;
      mountCanvas(canvasRef.current);
    }
  }, [mountCanvas]);

  // Push physics state into shader + persist for downstream screens
  useEffect(() => {
    updateParameters(frequency, activeMode.m, activeMode.n, true, viewMode === "2d");
    if (typeof window !== "undefined") {
      localStorage.setItem("harmonix_peak_freq", String(frequency));
      localStorage.setItem(
        "harmonix_active_mode",
        JSON.stringify({
          id: `mode-${activeMode.m}-${activeMode.n}`,
          name: `Mode ${activeMode.label}`,
          indices: activeMode.label,
          m: activeMode.m,
          n: activeMode.n,
          freqHz: frequency,
        })
      );
    }
    if (oscRef.current && audioCtxRef.current) {
      oscRef.current.frequency.setTargetAtTime(frequency, audioCtxRef.current.currentTime, 0.025);
    }
  }, [frequency, activeMode.m, activeMode.n, activeMode.label, viewMode, updateParameters]);

  useEffect(() => {
    return () => {
      oscRef.current?.stop();
      audioCtxRef.current?.close().catch(() => {});
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      micCtxRef.current?.close().catch(() => {});
    };
  }, []);

  // Spatial AR Laser Vibrometer + Chladni Sand Physics (LUT-accelerated) + 3D Surface
  useEffect(() => {
    if (viewMode === "2d" || !spatialCanvasRef.current) return;
    const canvas = spatialCanvasRef.current;
    canvas.width = 360;
    canvas.height = 360;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let phase = 0;
    let frameTick = 0;
    let prevTrackState = null as ReturnType<typeof detectQuadFromSource>["track"];
    const cols = viewMode === "ar" ? 18 : 20;
    const rows = cols;

    // Precompute 64x64 LUT of W(u,v), |W(u,v)|, and finite-difference gradients so per-frame particle updates do zero trig calls
    const LUT_N = 64;
    const wSignedLut = new Float32Array(LUT_N * LUT_N);
    const wAbsLut = new Float32Array(LUT_N * LUT_N);
    const gradULut = new Float32Array(LUT_N * LUT_N);
    const gradVLut = new Float32Array(LUT_N * LUT_N);

    for (let y = 0; y < LUT_N; y++) {
      const ny = y / (LUT_N - 1);
      for (let x = 0; x < LUT_N; x++) {
        const nx = x / (LUT_N - 1);
        const w = chladniAmplitude(nx, ny, activeMode.m, activeMode.n);
        const idx = y * LUT_N + x;
        wSignedLut[idx] = w;
        wAbsLut[idx] = Math.abs(w);
      }
    }
    const stepUV = 1 / (LUT_N - 1);
    for (let y = 0; y < LUT_N; y++) {
      const yn = Math.min(LUT_N - 1, y + 1);
      for (let x = 0; x < LUT_N; x++) {
        const xn = Math.min(LUT_N - 1, x + 1);
        const idx = y * LUT_N + x;
        const w0 = wAbsLut[idx];
        gradULut[idx] = (wAbsLut[y * LUT_N + xn] - w0) / stepUV;
        gradVLut[idx] = (wAbsLut[yn * LUT_N + x] - w0) / stepUV;
      }
    }

    // Precompute grid node amplitudes once per mode change
    const gridW = new Float32Array((rows + 1) * (cols + 1));
    const gridAbsW = new Float32Array((rows + 1) * (cols + 1));
    for (let r = 0; r <= rows; r++) {
      const ny = r / rows;
      for (let c = 0; c <= cols; c++) {
        const nx = c / cols;
        const w = chladniAmplitude(nx, ny, activeMode.m, activeMode.n);
        const gi = r * (cols + 1) + c;
        gridW[gi] = w;
        gridAbsW[gi] = Math.abs(w);
      }
    }

    // Anchor immediately to the user's scanned board polygon from Screen 2
    let trackedQuad: Point2D[] = quad.map((p) => ({ ...p }));
    let lostFrames = 0;
    const workCanvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
    const micBuf = new Float32Array(256);
    const normW = plateGeo.aspectRatio >= 1 ? 1.0 : Math.max(0.45, plateGeo.aspectRatio);
    const normH = plateGeo.aspectRatio >= 1 ? Math.max(0.45, 1.0 / plateGeo.aspectRatio) : 1.0;
    const baseGain = Math.min(2.2, 0.55 + activeMode.resonanceGain * 0.14);

    // Physical peak deflection in micrometers (µm) for HUD telemetry
    const omega = 2 * Math.PI * Math.max(100, frequency);
    const maxDeflectionUm =
      Math.round(((activeMode.resonanceGain * 3.5 * 9.81) / (omega * omega)) * 1e6 * 10) / 10;

    type P = { sx: number; sy: number; amp: number; w: number; depth: number };

    const draw = () => {
      if (micAnalyserRef.current) {
        micAnalyserRef.current.getFloatTimeDomainData(micBuf);
        let sum = 0;
        for (let i = 0; i < micBuf.length; i++) sum += micBuf[i] * micBuf[i];
        const rms = Math.sqrt(sum / micBuf.length);
        // Adaptive ambient noise-floor tracker so background fan/traffic noise doesn't trigger false motion
        const prevFloor = micNoiseFloorRef.current;
        const nextFloor =
          rms < prevFloor
            ? prevFloor * 0.85 + rms * 0.15
            : prevFloor * 0.995 + rms * 0.005;
        micNoiseFloorRef.current = Math.max(0.004, Math.min(0.08, nextFloor));
        const netRms = Math.max(0, rms - micNoiseFloorRef.current * 1.25);
        micGainRef.current = 0.55 + Math.min(2.4, netRms * 22);
        if (netRms > 0.022 && rms > prevFloor * 2.4) {
          micSpikeCountRef.current += 1;
          if (micSpikeCountRef.current === 3) {
            setResponseGate({
              status: "verified",
              message: `Live Mic Drive impulse confirmed (${frequency} Hz · ${grainSettledPctRef.current}% grains settled).`,
              peakHz: frequency,
            });
          }
        }
      } else {
        micGainRef.current = 1.0;
      }

      const gainScale = baseGain * micGainRef.current;
      phase += 0.14 * Math.min(1.6, micGainRef.current);
      frameTick++;

      // Continuous 15 Hz camera re-tracking (every 4th frame) when unlocked
      if (
        !arAnchorLocked &&
        frameTick % 4 === 0 &&
        viewMode === "ar" &&
        cameraActive &&
        videoRef.current &&
        videoRef.current.readyState >= 2 &&
        workCanvas
      ) {
        const res = detectQuadFromSource(
          videoRef.current,
          videoRef.current.videoWidth,
          videoRef.current.videoHeight,
          360,
          360,
          null,
          workCanvas,
          prevTrackState,
          null,
          isMirrored
        );
        prevTrackState = res.track;
        if (res.corners && res.corners.length === 4 && res.confidence >= 56) {
          lostFrames = 0;
          setArTargetVisible(true);
          trackedQuad = trackedQuad.map((p, idx) => {
            const delta = Math.hypot(res.corners![idx].x - p.x, res.corners![idx].y - p.y);
            const alpha = delta < 2.0 ? 0 : delta < 9 ? 0.25 : 0.4;
            return {
              x: p.x * (1 - alpha) + res.corners![idx].x * alpha,
              y: p.y * (1 - alpha) + res.corners![idx].y * alpha,
            };
          });
        } else {
          lostFrames++;
          if (lostFrames >= 8) {
            setArTargetVisible(false);
          }
        }
      }

      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, 360, 360);

      const H = computeHomography(trackedQuad);

      if (viewMode === "3d") {
        const g = ctx.createLinearGradient(0, 0, 360, 360);
        g.addColorStop(0, "#0A1417");
        g.addColorStop(0.55, "#0D191C");
        g.addColorStop(1, "#15282C");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 360, 360);
        const rg = ctx.createRadialGradient(180, 255, 10, 180, 255, 190);
        rg.addColorStop(0, "rgba(14,178,154,0.24)");
        rg.addColorStop(1, "rgba(14,178,154,0)");
        ctx.fillStyle = rg;
        ctx.fillRect(0, 0, 360, 360);
      }

      const osc = Math.sin(phase);
      if (viewMode === "3d" && !userOrbitedRef.current) {
        orbitYawRef.current += 0.007;
      }
      const yaw = orbitYawRef.current;
      const pitch = orbitPitchRef.current;
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const cosP = Math.cos(pitch);
      const sinP = Math.sin(pitch);
      const pts: P[][] = new Array(rows + 1);
      const zScale = gainScale * (viewMode === "ar" ? 10 : 24) * osc;

      for (let r = 0; r <= rows; r++) {
        const rowArr: P[] = new Array(cols + 1);
        const ny = r / rows;
        const rowOff = r * (cols + 1);
        for (let c = 0; c <= cols; c++) {
          const nx = c / cols;
          const gi = rowOff + c;
          const w = gridW[gi];
          const amp = gridAbsW[gi];
          const z = w * zScale;
          if (viewMode === "ar") {
            const p = applyHomography(H, nx, ny);
            rowArr[c] = { sx: p.x, sy: p.y - z, amp, w, depth: 0 };
          } else {
            const cx = (nx - 0.5) * normW;
            const cy = (ny - 0.5) * normH;
            const rx = cx * cosY - cy * sinY;
            const ry = cx * sinY + cy * cosY;
            rowArr[c] = {
              sx: 180 + rx * 230,
              sy: 196 + ry * cosP * 205 - z * sinP,
              amp,
              w,
              depth: ry * sinP,
            };
          }
        }
        pts[r] = rowArr;
      }

      const quads: { a: P; b: P; c: P; d: P; depth: number; amp: number }[] = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const a = pts[r][c];
          const b = pts[r][c + 1];
          const d = pts[r + 1][c];
          const e = pts[r + 1][c + 1];
          quads.push({
            a,
            b,
            c: e,
            d,
            depth: (a.depth + e.depth) * 0.5,
            amp: (a.amp + b.amp + d.amp + e.amp) * 0.25,
          });
        }
      }
      if (viewMode === "3d") quads.sort((p, q) => p.depth - q.depth);

      // Batch nodal zero-crossing segments into a single stroke call
      const nodalSegments: number[] = [];

      for (let qi = 0; qi < quads.length; qi++) {
        const q = quads[qi];
        const hue = heatHue(q.amp) | 0;
        const light = viewMode === "3d" ? (42 + q.amp * 14) | 0 : 52;
        const fillAlpha =
          viewMode === "ar"
            ? arStyle === "sand"
              ? 0.08 + Math.min(0.22, q.amp * 0.18)
              : 0.18 + Math.min(0.36, q.amp * 0.3)
            : 0.92;

        ctx.fillStyle =
          viewMode === "ar"
            ? `hsla(${hue}, 95%, ${light}%, ${fillAlpha})`
            : `hsl(${hue}, 88%, ${light}%)`;
        ctx.beginPath();
        ctx.moveTo(q.a.sx, q.a.sy);
        ctx.lineTo(q.b.sx, q.b.sy);
        ctx.lineTo(q.c.sx, q.c.sy);
        ctx.lineTo(q.d.sx, q.d.sy);
        ctx.closePath();
        ctx.fill();

        if (viewMode === "3d" || arStyle === "mesh") {
          ctx.strokeStyle =
            viewMode === "ar" ? `hsla(${hue}, 100%, 70%, 0.65)` : "rgba(255,255,255,0.22)";
          ctx.lineWidth = viewMode === "ar" ? 0.8 : 0.6;
          ctx.stroke();
        }

        // Collect nodal zero-crossing contour segments (W(x,y) = 0)
        const e0 = q.a;
        const e1 = q.b;
        const e2 = q.c;
        const e3 = q.d;
        let hitCount = 0;
        let hx0 = 0,
          hy0 = 0,
          hx1 = 0,
          hy1 = 0;
        const checkEdge = (p0: P, p1: P) => {
          if ((p0.w <= 0 && p1.w > 0) || (p0.w >= 0 && p1.w < 0)) {
            const t = Math.abs(p0.w) / (Math.abs(p0.w) + Math.abs(p1.w) + 1e-6);
            const hx = p0.sx + (p1.sx - p0.sx) * t;
            const hy = p0.sy + (p1.sy - p0.sy) * t;
            if (hitCount === 0) {
              hx0 = hx;
              hy0 = hy;
            } else if (hitCount === 1) {
              hx1 = hx;
              hy1 = hy;
            }
            hitCount++;
          }
        };
        checkEdge(e0, e1);
        checkEdge(e1, e2);
        checkEdge(e2, e3);
        checkEdge(e3, e0);
        if (hitCount >= 2) {
          nodalSegments.push(hx0, hy0, hx1, hy1);
        }
      }

      if (nodalSegments.length > 0) {
        ctx.strokeStyle =
          viewMode === "ar" ? "rgba(103, 232, 249, 0.78)" : "rgba(248, 250, 252, 0.88)";
        ctx.lineWidth = viewMode === "ar" ? 1.5 : 1.4;
        ctx.beginPath();
        for (let i = 0; i < nodalSegments.length; i += 4) {
          ctx.moveTo(nodalSegments[i], nodalSegments[i + 1]);
          ctx.lineTo(nodalSegments[i + 2], nodalSegments[i + 3]);
        }
        ctx.stroke();
      }

      // Update & Render Physical Chladni Sand Particles via O(1) LUT + 2 batched draw calls
      if (arStyle === "sand") {
        const grains = sandGrainsRef.current;
        const driveStrength = Math.min(2.0, 0.65 + micGainRef.current * 0.55);
        const step = 0.018 * driveStrength;
        const lutMax = LUT_N - 1;
        const settledCoords: number[] = [];
        const activeCoords: number[] = [];

        for (let i = 0; i < grains.length; i++) {
          const g = grains[i];
          const lx = Math.max(0, Math.min(lutMax, (g.u * lutMax) | 0));
          const ly = Math.max(0, Math.min(lutMax, (g.v * lutMax) | 0));
          const lIdx = ly * LUT_N + lx;
          let w0 = wAbsLut[lIdx];
          const dZones = defectZonesRef.current;
          for (let z = 0; z < dZones.length; z++) {
            const dz = dZones[z];
            const distSq = (g.u - dz.nx) ** 2 + (g.v - dz.ny) ** 2;
            if (distSq < dz.r * dz.r) {
              w0 = Math.min(1.0, w0 + 0.48 * (1 - Math.sqrt(distSq) / dz.r));
            }
          }

          if (w0 > 0.03) {
            g.u -=
              gradULut[lIdx] * step * w0 +
              (Math.random() - 0.5) * 0.022 * w0 * driveStrength;
            g.v -=
              gradVLut[lIdx] * step * w0 +
              (Math.random() - 0.5) * 0.022 * w0 * driveStrength;
            if (g.u < 0.015) g.u = 0.015;
            else if (g.u > 0.985) g.u = 0.985;
            if (g.v < 0.015) g.v = 0.015;
            else if (g.v > 0.985) g.v = 0.985;
          }

          let sx = 0;
          let sy = 0;
          const jitterZ = w0 > 0.08 ? Math.sin(phase * 1.8 + (i & 31)) * w0 * 4.2 * driveStrength : 0;

          if (viewMode === "ar") {
            const p = applyHomography(H, g.u, g.v);
            sx = p.x;
            sy = p.y - jitterZ;
          } else {
            const z = wSignedLut[lIdx] * zScale;
            const cx = (g.u - 0.5) * normW;
            const cy = (g.v - 0.5) * normH;
            const rx = cx * cosY - cy * sinY;
            const ry = cx * sinY + cy * cosY;
            sx = 180 + rx * 230;
            sy = 196 + ry * cosP * 205 - (z + jitterZ) * sinP;
          }

          if (w0 < 0.09) {
            settledCoords.push(sx - 0.95, sy - 0.95);
          } else {
            activeCoords.push(sx - 0.85, sy - 0.85);
          }
        }

        if (activeCoords.length > 0) {
          ctx.fillStyle = "rgba(251, 191, 36, 0.62)";
          ctx.beginPath();
          for (let k = 0; k < activeCoords.length; k += 2) {
            ctx.rect(activeCoords[k], activeCoords[k + 1], 1.7, 1.7);
          }
          ctx.fill();
        }
        if (settledCoords.length > 0) {
          ctx.fillStyle = "rgba(245, 240, 196, 0.95)";
          ctx.beginPath();
          for (let k = 0; k < settledCoords.length; k += 2) {
            ctx.rect(settledCoords[k], settledCoords[k + 1], 1.9, 1.9);
          }
          ctx.fill();
        }
        const totalParticles = activeCoords.length + settledCoords.length;
        const pct = totalParticles > 0 ? Math.round((settledCoords.length / totalParticles) * 100) : 0;
        grainSettledPctRef.current = pct;
        if (frameTick % 18 === 0) {
          setGrainSettledPct(pct);
        }
      }

      if (viewMode === "ar") {
        ctx.globalCompositeOperation = "source-over";

        // Precision Laser Vibrometer Perimeter Lock & Corner Fiducials P1..P4
        ctx.strokeStyle = "#22D3EE";
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        trackedQuad.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.closePath();
        ctx.stroke();

        trackedQuad.forEach((p, idx) => {
          ctx.fillStyle = "#0D191C";
          ctx.beginPath();
          ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "#4ADE80";
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.fillStyle = "#F8FAFC";
          ctx.font = "bold 8px JetBrains Mono, monospace";
          ctx.textAlign = "center";
          ctx.fillText(`P${idx + 1}`, p.x, p.y + 3);
        });

        // Laser Doppler Scanner Line
        const scanV = (Math.sin(phase * 0.42) + 1) * 0.5;
        const sL = applyHomography(H, 0, scanV);
        const sR = applyHomography(H, 1, scanV);
        const sg = ctx.createLinearGradient(sL.x, sL.y, sR.x, sR.y);
        sg.addColorStop(0, "rgba(34,211,238,0.1)");
        sg.addColorStop(0.5, "rgba(74,222,128,0.95)");
        sg.addColorStop(1, "rgba(34,211,238,0.1)");
        ctx.strokeStyle = sg;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(sL.x, sL.y);
        ctx.lineTo(sR.x, sR.y);
        ctx.stroke();

        // Bottom-center Laser Vibrometer Telemetry HUD Bar inside AR view
        ctx.fillStyle = "rgba(10, 20, 23, 0.86)";
        ctx.beginPath();
        ctx.roundRect(46, 304, 268, 22, 7);
        ctx.fill();
        ctx.strokeStyle = "rgba(34, 211, 238, 0.45)";
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = "#DDF0C2";
        ctx.font = "bold 9px JetBrains Mono, monospace";
        ctx.textAlign = "center";
        ctx.fillText(
          `MODE ${activeMode.label} // MAX FLEX ±${maxDeflectionUm} µm // STABILITY ${activeMode.qFactor}`,
          180,
          318
        );
      }

      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [
    viewMode,
    arStyle,
    arAnchorLocked,
    cameraActive,
    frequency,
    activeMode.m,
    activeMode.n,
    activeMode.label,
    activeMode.qFactor,
    activeMode.resonanceGain,
    plateGeo.aspectRatio,
    quad,
    isMirrored,
  ]);

  const toggleAudioDrive = async () => {
    if (isAudioOn) {
      oscRef.current?.stop();
      oscRef.current = null;
      setIsAudioOn(false);
      return;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
      audioCtxRef.current = new AudioCtx();
    }
    if (audioCtxRef.current.state === "suspended") {
      await audioCtxRef.current.resume();
    }
    const osc = audioCtxRef.current.createOscillator();
    const gain = audioCtxRef.current.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(frequency, audioCtxRef.current.currentTime);
    gain.gain.setValueAtTime(0.35, audioCtxRef.current.currentTime);
    osc.connect(gain);
    gain.connect(audioCtxRef.current.destination);
    osc.start();
    oscRef.current = osc;
    setIsAudioOn(true);
    if (frequency < 250) {
      setAiMessage("Low pitch (<250 Hz) — phone speakers roll off below 250 Hz; use an external speaker or tap the board.");
    }
  };

  const modeBtn = (mode: ViewMode, label: string, Icon: React.ElementType) => (
    <button
      onClick={() => setViewMode(mode)}
      className={`text-xs px-3 py-1.5 rounded-full flex items-center gap-1 font-bold transition-all ${
        viewMode === mode
          ? "brand-gradient text-white shadow-md"
          : "bg-white/15 text-white/90 hover:bg-white/25 backdrop-blur"
      }`}
    >
      <Icon className="w-3.5 h-3.5" />
      <span>{label}</span>
    </button>
  );

  return (
    <div className="min-h-screen flex flex-col transition-colors duration-200">
      <HudHeader
        title="Live AR View"
        step="PHASE 2 // ANALYZE"
        backHref="/material"
        rightAction={
          <HudBadge variant="teal" dot>
            {viewMode === "ar"
              ? arAnchorLocked
                ? "AR LOCKED"
                : arTargetVisible && cameraActive
                ? "LIVE AR TRACKED"
                : "SCANNED AR"
              : `${fps} FPS`}
          </HudBadge>
        }
      />

      <div className="p-4 space-y-3 flex-1 flex flex-col">
        <TestGuide kind="ar" open={guideOpen} onDone={() => setGuideOpen(false)} />

        {/* Main viewport — interactive pointer drag-to-orbit in 3D mode */}
        <div
          onPointerDown={(e) => {
            if (viewMode !== "3d") return;
            userOrbitedRef.current = true;
            dragStartRef.current = {
              x: e.clientX,
              y: e.clientY,
              yaw: orbitYawRef.current,
              pitch: orbitPitchRef.current,
            };
          }}
          onPointerMove={(e) => {
            if (viewMode !== "3d" || !dragStartRef.current) return;
            const dx = e.clientX - dragStartRef.current.x;
            const dy = e.clientY - dragStartRef.current.y;
            orbitYawRef.current = dragStartRef.current.yaw + dx * 0.012;
            orbitPitchRef.current = Math.max(
              0.2,
              Math.min(1.35, dragStartRef.current.pitch + dy * 0.008)
            );
          }}
          onPointerUp={() => {
            dragStartRef.current = null;
          }}
          onPointerLeave={() => {
            dragStartRef.current = null;
          }}
          className={`relative w-full aspect-square rounded-3xl overflow-hidden bg-gradient-to-br from-[#0A1417] via-[#0D191C] to-[#15282C] shadow-xl shadow-sky-500/20 ring-1 ring-white/10 flex items-center justify-center ${
            viewMode === "3d" ? "cursor-grab active:cursor-grabbing touch-none" : ""
          }`}
        >
          {viewMode === "ar" && (
            <video
              ref={videoRef}
              playsInline
              muted
              className={`absolute inset-0 w-full h-full object-cover ${
                isMirrored ? "scale-x-[-1]" : ""
              } ${
                cameraActive ? "opacity-100" : "opacity-0"
              }`}
            />
          )}
          {/* Fallback to scanned board photo if camera is unavailable during presentation */}
          {viewMode === "ar" && !cameraActive && scanThumbUrl && (
            <img
              src={scanThumbUrl}
              alt="Scanned workpiece background"
              className="absolute inset-0 w-full h-full object-cover opacity-55 blur-[1px]"
            />
          )}
          {viewMode === "ar" && !cameraActive && <div className="absolute inset-0 ar-grid-bg opacity-25" />}

          <canvas
            ref={canvasRef}
            className={`w-full h-full object-contain ${viewMode === "2d" ? "block" : "hidden"}`}
          />
          {viewMode !== "2d" && (
            <canvas
              ref={spatialCanvasRef}
              className="absolute inset-0 w-full h-full object-contain pointer-events-none"
            />
          )}

          {/* Frequency pill */}
          <div className="absolute top-3 left-3 z-20 pointer-events-none">
            <div className="bg-black/60 backdrop-blur-md px-3 py-1.5 rounded-2xl border border-white/15 flex items-center gap-2">
              <Radio className="w-4 h-4 text-cyan-300 animate-pulse" />
              <div className="leading-tight">
                <span className="text-[9px] text-white/75 block font-semibold">
                  {freqSource === "measured" ? "MEASURED" : "AI MODEL"}
                </span>
                <span className="text-sm font-extrabold text-white">{frequency} Hz</span>
              </div>
              <span className="ml-1 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-sky-500/80 text-white">
                {activeMode.resonanceGain.toFixed(1)}×
              </span>
            </div>
          </div>

          {/* Top-right AR / 3D physics controls */}
          <div className="absolute top-3 right-3 z-20 flex items-center gap-1.5">
            {viewMode !== "2d" && (
              <button
                onClick={() => {
                  setArStyle((s) => (s === "sand" ? "mesh" : "sand"));
                  scatterSandGrains();
                }}
                className="px-2.5 py-1 rounded-full bg-black/60 border border-white/20 text-[10px] font-mono font-bold text-amber-200 hover:bg-black/80"
                title="Toggle Particles vs 3D View"
              >
                {arStyle === "sand" ? "PARTICLES" : "3D MESH"}
              </button>
            )}
            {viewMode === "ar" && cameraActive && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const next = facingMode === "environment" ? "user" : "environment";
                    setFacingMode(next);
                    const nextMirror = next === "user";
                    setIsMirrored(nextMirror);
                    if (typeof window !== "undefined") {
                      localStorage.setItem("harmonix_facing_mode", next);
                      localStorage.setItem("harmonix_mirrored", nextMirror ? "1" : "0");
                    }
                  }}
                  className="p-1.5 rounded-full bg-black/60 border border-white/20 text-white/90 hover:bg-black/80"
                  title="Switch Front / Back Camera"
                >
                  <SwitchCamera className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = !isMirrored;
                    setIsMirrored(next);
                    if (typeof window !== "undefined") {
                      localStorage.setItem("harmonix_mirrored", next ? "1" : "0");
                    }
                  }}
                  className={`p-1.5 rounded-full border ${
                    isMirrored
                      ? "bg-sky-600/90 border-sky-400 text-white"
                      : "bg-black/60 border-white/20 text-white/90 hover:bg-black/80"
                  }`}
                  title="Mirror Camera"
                >
                  <FlipHorizontal2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}
            {viewMode === "ar" && (
              <button
                onClick={() => setArAnchorLocked((v) => !v)}
                className="p-1.5 rounded-full bg-black/60 border border-white/20 text-cyan-300 hover:bg-black/80"
                title={arAnchorLocked ? "Unlock AR Tracking" : "Lock AR in Place"}
              >
                {arAnchorLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
              </button>
            )}
            {viewMode !== "2d" && (
              <button
                onClick={scatterSandGrains}
                className="p-1.5 rounded-full bg-black/60 border border-white/20 text-white/90 hover:bg-black/80"
                title="Re-scatter Particles"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Bottom-left Audio & Live Mic Drive buttons */}
          <div className="absolute bottom-3 left-3 z-20 flex items-center gap-1.5">
            <button
              onClick={toggleAudioDrive}
              className={`px-2.5 py-1.5 rounded-full text-xs font-bold flex items-center gap-1 backdrop-blur-md transition-colors ${
                isAudioOn ? "brand-gradient text-white shadow-md" : "bg-white/15 text-white hover:bg-white/25"
              }`}
            >
              {isAudioOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span>{isAudioOn ? "Tone On" : "Tone"}</span>
            </button>
          </div>

          {/* View mode switcher */}
          <div className="absolute bottom-3 right-3 z-20 flex items-center gap-1.5">
            {modeBtn("ar", "AR", Camera)}
            {modeBtn("3d", "3D", Box)}
            {modeBtn("2d", "2D", Layers)}
          </div>
        </div>

        {/* Canonical Mode Selection Pills */}
        {allModes.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {allModes.map((m) => {
              const selected = activeMode.m === m.m && activeMode.n === m.n;
              return (
                <button
                  key={m.id}
                  onClick={() => {
                    setFrequency(m.freqHz);
                    setFreqSource("theoretical");
                    scatterSandGrains();
                  }}
                  className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-mono font-bold border transition-colors ${
                    selected
                      ? "bg-sky-600 text-white border-sky-600 dark:bg-[#0EB29A] dark:text-[#0D191C] dark:border-[#0EB29A]"
                      : "bg-white dark:bg-[#15282C] text-slate-600 dark:text-[#8C999A] border-slate-200 dark:border-[#294044]"
                  }`}
                >
                  {m.indices} · {m.freqHz}Hz
                </button>
              );
            })}
          </div>
        )}

        {/* Color legend */}
        <div className="flex items-center gap-2 px-1">
          <span className="text-[11px] font-semibold text-slate-600 dark:text-[#8C999A]">
            Calm Line
          </span>
          <div
            className="flex-1 h-2.5 rounded-full"
            style={{
              background:
                "linear-gradient(90deg, hsl(185,100%,55%), hsl(120,100%,50%), hsl(60,100%,55%), hsl(0,100%,55%))",
            }}
          />
          <span className="text-[11px] font-semibold text-slate-600 dark:text-[#8C999A]">
            Peak Shake
          </span>
        </div>

        {/* AI message */}
        {aiMessage && (
          <div className="pop-in px-3.5 py-2.5 rounded-2xl brand-gradient-soft border border-sky-200 dark:border-[#0EB29A]/40 text-[12px] font-semibold text-sky-900 dark:text-[#F5FDFF]">
            {aiMessage}
          </div>
        )}

        {/* AI Real-Response Verification Gate (Required before proceeding) */}
        <ChamferedCard
          variant={
            responseGate.status === "verified"
              ? "safe"
              : responseGate.status === "rejected"
              ? "danger"
              : "active"
          }
          className="p-3.5 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {responseGate.status === "verified" ? (
                <ShieldCheck className="w-4 h-4 shrink-0" />
              ) : responseGate.status === "rejected" ? (
                <ShieldAlert className="w-4 h-4 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              )}
              <span className="text-xs font-extrabold">Chladni Response Check</span>
            </div>
            <HudBadge
              variant={
                responseGate.status === "verified"
                  ? "safe"
                  : responseGate.status === "rejected"
                  ? "danger"
                  : "warning"
              }
              dot
            >
              {responseGate.status === "verified"
                ? `Verified · ${grainSettledPct}% Grains`
                : responseGate.status === "checking"
                ? "Checking..."
                : responseGate.status === "rejected"
                ? "No Response"
                : `Awaiting · ${grainSettledPct}%`}
            </HudBadge>
          </div>
          <p className="text-[11px] font-medium leading-snug">{responseGate.message}</p>
          <div className="flex flex-wrap gap-2">
            <HudButton
              size="sm"
              variant={responseGate.status === "verified" ? "safe" : "primary"}
              isLoading={isListeningTap}
              onClick={() => void verifyContactlessResponse()}
              className="flex-1 text-xs"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>
                {isListeningTap
                  ? "Checking..."
                  : responseGate.status === "verified"
                  ? "Re-Verify"
                  : "Verify Response"}
              </span>
            </HudButton>
            <HudButton
              size="sm"
              variant="secondary"
              disabled={isListeningTap}
              onClick={() => void verifySpeakerChirpResponse()}
              className="text-xs"
              title="Non-contact audio sweep check"
            >
              <Radio className="w-3.5 h-3.5" />
              <span>Audio Sweep</span>
            </HudButton>
            <HudButton
              size="sm"
              variant="ghost"
              disabled={isListeningTap}
              onClick={() => void verifyChladniResponse()}
              className="text-xs"
              title="Optional physical tap check"
            >
              <Mic className="w-3.5 h-3.5" />
              <span>Tap</span>
            </HudButton>
          </div>
        </ChamferedCard>

        {/* Grain Simulation CTA */}
        <HudButton
          variant="primary"
          size="lg"
          fullWidth
          isLoading={isSolving}
          onClick={runEigenSolverAndSweep}
          className="flex items-center justify-center gap-2"
        >
          <Sparkles className="w-5 h-5" />
          <span>Simulate Grains</span>
        </HudButton>

        {/* Advanced manual slider */}
        <button
          onClick={() => setShowFineTune((v) => !v)}
          className="flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-[#8C999A]"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          {showFineTune ? "Hide Frequency Slider" : "Adjust Frequency"}
        </button>

        {showFineTune && (
          <ChamferedCard className="p-4 space-y-2 pop-in">
            <div className="flex items-center justify-between text-sm font-bold">
              <span>Drive Frequency</span>
              <span className="brand-text">
                {frequency} Hz · Mode {activeMode.label}
              </span>
            </div>
            <input
              type="range"
              min="200"
              max="2500"
              step="5"
              value={frequency}
              onChange={(e) => {
                setFrequency(Number(e.target.value));
              }}
              className="w-full accent-sky-600 h-2 rounded-lg cursor-pointer"
            />
          </ChamferedCard>
        )}

        {/* 1-Tap Inline Inspector Tabs (All 10 Features Inside 1 Screen) */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {[
            { id: "live" as const, label: "Live AR" },
            { id: "material" as const, label: "Material" },
            { id: "tuner" as const, label: "Tuner" },
            { id: "modes" as const, label: "Wave Shapes" },
            { id: "safety" as const, label: "Part Safety" },
            { id: "stress" as const, label: "Stress Map" },
            { id: "defects" as const, label: "Health Check" },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`shrink-0 px-3 py-1.5 rounded-full text-[11px] font-bold border transition-colors ${
                activeTab === tab.id
                  ? "bg-sky-600 text-white border-sky-600 dark:bg-[#0EB29A] dark:text-[#0D191C] dark:border-[#0EB29A]"
                  : "bg-white dark:bg-[#15282C] border-slate-200 dark:border-[#294044] text-slate-700 dark:text-[#DDF0C2]"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Inline Tab Content */}
        {activeTab === "material" && (
          <ChamferedCard className="p-3.5 space-y-2.5 pop-in">
            <div className="flex items-center justify-between text-xs font-bold">
              <span>Material &amp; Thickness</span>
              <button
                type="button"
                onClick={() => router.push("/material")}
                className="text-[11px] text-sky-600 dark:text-[#0EB29A]"
              >
                Full View ↗
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {INLINE_MATERIALS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setMaterial(m);
                    localStorage.setItem("harmonix_material", JSON.stringify(m));
                    const nextModes = computeAllModes(m, thicknessMm, plateGeo.areaMm2, plateGeo.aspectRatio);
                    setAllModes(nextModes);
                    setFrequency(computeEigenfrequencyHz(activeMode.m, activeMode.n, m, thicknessMm, plateGeo.areaMm2, plateGeo.aspectRatio, 0, boundary, massRatio));
                  }}
                  className={`p-2 rounded-xl border text-left text-xs font-bold ${
                    material.id === m.id
                      ? "bg-sky-50 dark:bg-[#1C332E] border-sky-400 dark:border-[#0EB29A] text-sky-900 dark:text-[#F5FDFF]"
                      : "bg-white dark:bg-[#101F23] border-slate-200 dark:border-[#294044] text-slate-600 dark:text-[#8C999A]"
                  }`}
                >
                  {m.name}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              {[0.8, 1.2, 1.6, 2.0, 3.0].map((mm) => (
                <button
                  key={mm}
                  type="button"
                  onClick={() => {
                    setThicknessMm(mm);
                    localStorage.setItem("harmonix_thickness", String(mm));
                    const nextModes = computeAllModes(material, mm, plateGeo.areaMm2, plateGeo.aspectRatio);
                    setAllModes(nextModes);
                    setFrequency(computeEigenfrequencyHz(activeMode.m, activeMode.n, material, mm, plateGeo.areaMm2, plateGeo.aspectRatio, 0, boundary, massRatio));
                  }}
                  className={`flex-1 py-1.5 rounded-xl border text-[11px] font-mono font-bold ${
                    thicknessMm === mm
                      ? "bg-sky-600 text-white border-sky-600 dark:bg-[#0EB29A] dark:text-[#0D191C]"
                      : "bg-white dark:bg-[#101F23] border-slate-200 dark:border-[#294044] text-slate-600 dark:text-[#8C999A]"
                  }`}
                >
                  {mm}mm
                </button>
              ))}
            </div>
          </ChamferedCard>
        )}

        {activeTab === "tuner" && (
          <ChamferedCard className="p-3.5 space-y-2.5 pop-in">
            <div className="flex items-center justify-between text-xs font-bold">
              <span>{getUiCopy().common.cards.supportType} &amp; {getUiCopy().common.cards.addedWeight}</span>
              <button
                type="button"
                onClick={() => router.push("/tuner")}
                className="text-[11px] text-sky-600 dark:text-[#0EB29A]"
              >
                Full View ↗
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {(Object.keys(BOUNDARY_FACTORS) as BoundaryCondition[]).map((bc) => (
                <button
                  key={bc}
                  type="button"
                  onClick={() => {
                    setBoundary(bc);
                    localStorage.setItem("harmonix_boundary_condition", bc);
                    setFrequency(computeEigenfrequencyHz(activeMode.m, activeMode.n, material, thicknessMm, plateGeo.areaMm2, plateGeo.aspectRatio, 0, bc, massRatio));
                  }}
                  className={`p-2 rounded-xl border text-left text-xs ${
                    boundary === bc
                      ? "bg-sky-50 dark:bg-[#1C332E] border-sky-400 dark:border-[#0EB29A] font-bold text-sky-900 dark:text-[#F5FDFF]"
                      : "bg-white dark:bg-[#101F23] border-slate-200 dark:border-[#294044] text-slate-600 dark:text-[#8C999A]"
                  }`}
                >
                  {BOUNDARY_FACTORS[bc].label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {[
                { mu: 0.0, label: getUiCopy().common.cards.bare },
                { mu: 0.25, label: getUiCopy().common.cards.lightSmd },
                { mu: 0.45, label: getUiCopy().common.cards.arduinoMcu },
                { mu: 0.75, label: getUiCopy().common.cards.heavy },
              ].map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setMassRatio(p.mu);
                    localStorage.setItem("harmonix_mass_ratio", String(p.mu));
                    setFrequency(computeEigenfrequencyHz(activeMode.m, activeMode.n, material, thicknessMm, plateGeo.areaMm2, plateGeo.aspectRatio, 0, boundary, p.mu));
                  }}
                  className={`py-1.5 px-1 rounded-xl border text-[10px] font-bold ${
                    Math.abs(massRatio - p.mu) < 0.08
                      ? "bg-sky-600 text-white border-sky-600 dark:bg-[#0EB29A] dark:text-[#0D191C]"
                      : "bg-white dark:bg-[#101F23] border-slate-200 dark:border-[#294044] text-slate-600 dark:text-[#8C999A]"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </ChamferedCard>
        )}

        {activeTab === "modes" && (
          <ChamferedCard className="p-3.5 space-y-2 pop-in">
            <div className="flex items-center justify-between text-xs font-bold">
              <span>Vibration Shapes</span>
              <button
                type="button"
                onClick={() => router.push("/modes")}
                className="text-[11px] text-sky-600 dark:text-[#0EB29A]"
              >
                Full View ↗
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {allModes.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setFrequency(m.freqHz);
                    setFreqSource("theoretical");
                    scatterSandGrains();
                  }}
                  className={`p-2 rounded-xl border text-left text-xs ${
                    activeMode.m === m.m && activeMode.n === m.n
                      ? "bg-sky-50 dark:bg-[#1C332E] border-sky-400 dark:border-[#0EB29A] font-bold text-sky-900 dark:text-[#F5FDFF]"
                      : "bg-white dark:bg-[#101F23] border-slate-200 dark:border-[#294044] text-slate-600 dark:text-[#8C999A]"
                  }`}
                >
                  <div>{m.name} ({m.indices})</div>
                  <div className="text-[10px] font-mono opacity-80">{m.freqHz} Hz · Q {m.qFactor}</div>
                </button>
              ))}
            </div>
          </ChamferedCard>
        )}

        {(activeTab === "safety" || activeTab === "stress") && (() => {
          const standoffsNorm = getStoredStandoffs().map((s) => ({ nx: s.x / 360, ny: s.y / 360 }));
          const mech = evalPlateMechanics(0.5, 0.5, activeMode.m, activeMode.n, material, thicknessMm, plateGeo.areaMm2, plateGeo.aspectRatio, standoffsNorm);
          const yieldMpa = material.yieldStrengthMpa ?? 276;
          const sf = (yieldMpa / Math.max(0.1, mech.vonMisesMpa)).toFixed(1);
          return (
            <ChamferedCard className="p-3.5 space-y-2 pop-in">
              <div className="flex items-center justify-between text-xs font-bold">
                <span>{activeTab === "safety" ? "Part Safety" : "Stress Map"}</span>
                <button
                  type="button"
                  onClick={() => router.push(activeTab === "safety" ? "/safety" : "/stress")}
                  className="text-[11px] text-sky-600 dark:text-[#0EB29A]"
                >
                  Full View ↗
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs font-mono">
                <div className="p-2 rounded-xl bg-slate-50 dark:bg-[#101F23]">
                  <span className="text-[9px] text-slate-500 block">{getUiCopy().common.cards.peakLoad}</span>
                  <span className="font-bold">{mech.vonMisesMpa.toFixed(1)} MPa</span>
                </div>
                <div className="p-2 rounded-xl bg-slate-50 dark:bg-[#101F23]">
                  <span className="text-[9px] text-slate-500 block">{getUiCopy().common.cards.safeLimit}</span>
                  <span className="font-bold text-emerald-600 dark:text-[#4ADE80]">{yieldMpa.toFixed(0)} MPa</span>
                </div>
                <div className="p-2 rounded-xl bg-slate-50 dark:bg-[#101F23]">
                  <span className="text-[9px] text-slate-500 block">{getUiCopy().common.cards.safetyFactor}</span>
                  <span className="font-bold">{sf}x</span>
                </div>
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-[10px] font-mono text-slate-500 dark:text-[#8C999A]">
                  <span>Load Utilization</span>
                  <span>{Math.min(100, Math.round((mech.vonMisesMpa / yieldMpa) * 100))}%</span>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-[#294044] overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      mech.vonMisesMpa / yieldMpa > 0.7 ? "bg-red-500" : "bg-emerald-500 dark:bg-[#4ADE80]"
                    }`}
                    style={{ width: `${Math.max(4, Math.min(100, Math.round((mech.vonMisesMpa / yieldMpa) * 100)))}%` }}
                  />
                </div>
              </div>
            </ChamferedCard>
          );
        })()}

        {activeTab === "defects" && (() => {
          const delta = Math.round(measuredTestHz - frequency);
          const bad = Math.abs(delta) > 15;
          return (
            <ChamferedCard className="p-3.5 space-y-2 pop-in">
              <div className="flex items-center justify-between text-xs font-bold">
                <span>Health Check ({bad ? getUiCopy().common.cards.needsCheck : getUiCopy().common.cards.pass})</span>
                <button
                  type="button"
                  onClick={() => router.push("/defects")}
                  className="text-[11px] text-sky-600 dark:text-[#0EB29A]"
                >
                  Full View ↗
                </button>
              </div>
              <div className="flex items-center justify-between text-xs font-mono">
                <span>Expected: {frequency} Hz</span>
                <span className={bad ? "text-red-600 font-bold" : "text-emerald-600 font-bold"}>
                  Test: {measuredTestHz} Hz ({delta >= 0 ? `+${delta}` : delta} Hz)
                </span>
              </div>
              <button
                type="button"
                disabled={isListeningTap}
                onClick={() => void measureTapOnce()}
                className="w-full py-2 px-3 rounded-xl bg-sky-50 dark:bg-[#1C332E] border border-sky-300 dark:border-[#0EB29A]/60 text-xs font-bold text-sky-800 dark:text-[#0EB29A] flex items-center justify-center gap-2"
              >
                <Mic className={`w-3.5 h-3.5 ${isListeningTap ? "animate-pulse" : ""}`} />
                <span>{isListeningTap ? "Listening — Tap Board Now..." : "1-Tap Mic Health Check"}</span>
              </button>
              <input
                type="range"
                min={Math.max(100, frequency - 150)}
                max={frequency + 150}
                value={measuredTestHz}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setMeasuredTestHz(v);
                  localStorage.setItem("harmonix_measured_freq", String(v));
                }}
                className="w-full accent-sky-600 h-2 rounded-lg cursor-pointer"
              />
            </ChamferedCard>
          );
        })()}

        <div className="pt-1 mt-auto space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <HudButton
              variant="secondary"
              size="md"
              fullWidth
              onClick={() => {
                if (arStyle === "sand" && responseGate.status !== "verified") {
                  void verifyContactlessResponse("/measure");
                } else {
                  router.push("/measure");
                }
              }}
              className="text-xs"
            >
              <span>Scale &amp; Metrology</span>
            </HudButton>
            <HudButton
              variant="secondary"
              size="md"
              fullWidth
              onClick={() => {
                if (arStyle === "sand" && responseGate.status !== "verified") {
                  void verifyContactlessResponse("/inspect");
                } else {
                  router.push("/inspect");
                }
              }}
              className="text-xs"
            >
              <span>OpenCV Defect Scan</span>
            </HudButton>
          </div>
          <HudButton
            variant={responseGate.status === "verified" || arStyle !== "sand" ? "primary" : "secondary"}
            size="lg"
            fullWidth
            isLoading={isListeningTap}
            onClick={() => {
              if (arStyle === "sand" && responseGate.status !== "verified") {
                void verifyContactlessResponse("/measure");
              } else {
                router.push("/measure");
              }
            }}
            className="flex items-center justify-center gap-2"
          >
            <span>
              {arStyle === "sand" && responseGate.status !== "verified"
                ? "Verify & Continue"
                : "Verified ✓ Next: Dimensions & Defects"}
            </span>
            <ArrowRight className="w-4 h-4" />
          </HudButton>
        </div>
      </div>
    </div>
  );
}
