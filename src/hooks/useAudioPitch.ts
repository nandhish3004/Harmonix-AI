"use client";

import { useState, useEffect, useRef, useCallback } from "react";

export interface AudioPitchState {
  frequency: number;
  isResonant: boolean;
  note: string;
  volume: number;
  isListening: boolean;
  error: string | null;
  waveform: number[];
  startListening: () => Promise<void>;
  stopListening: () => void;
  setTargetResonance: (freq: number, tolerance?: number) => void;
}

const NOTE_STRINGS = [
  "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"
];

function frequencyToNote(freq: number): string {
  if (freq <= 0) return "--";
  const noteNum = 12 * (Math.log(freq / 440) / Math.log(2));
  const rounded = Math.round(noteNum) + 69;
  const noteName = NOTE_STRINGS[rounded % 12];
  const octave = Math.floor(rounded / 12) - 1;
  return `${noteName}${octave}`;
}

export function useAudioPitch(initialTargetFrequency: number = 440): AudioPitchState {
  const [frequency, setFrequency] = useState<number>(initialTargetFrequency);
  const [isResonant, setIsResonant] = useState<boolean>(false);
  const [note, setNote] = useState<string>("A4");
  const [volume, setVolume] = useState<number>(0);
  const [isListening, setIsListening] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [waveform, setWaveform] = useState<number[]>(() => new Array(32).fill(0));

  const targetFreqRef = useRef<number>(initialTargetFrequency);
  const toleranceRef = useRef<number>(15);
  const freqRef = useRef<number>(initialTargetFrequency);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const animFrameRef = useRef<number | null>(null);

  const setTargetResonance = useCallback((freq: number, tolerance: number = 15) => {
    targetFreqRef.current = freq;
    toleranceRef.current = tolerance;
    setIsResonant(Math.abs(freqRef.current - freq) <= tolerance);
  }, []);

  const stopListening = useCallback(() => {
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setIsListening(false);
  }, []);

  const detectPitch = useCallback(() => {
    if (!analyserRef.current) return;

    const analyser = analyserRef.current;
    const bufferLength = analyser.fftSize;
    const buffer = new Float32Array(bufferLength);
    analyser.getFloatTimeDomainData(buffer);

    // Calculate RMS volume
    let sum = 0;
    for (let i = 0; i < bufferLength; i++) {
      sum += buffer[i] * buffer[i];
    }
    const rms = Math.sqrt(sum / bufferLength);
    setVolume(Math.min(1, rms * 16));

    // Downsample 32-bar live waveform for visual feedback
    const bars: number[] = [];
    const stride = Math.floor(bufferLength / 32);
    for (let b = 0; b < 32; b++) {
      let peak = 0;
      for (let k = 0; k < stride; k++) {
        const v = Math.abs(buffer[b * stride + k]);
        if (v > peak) peak = v;
      }
      bars.push(Math.min(1, peak * 6));
    }
    setWaveform(bars);

    // Windowed FFT magnitude peak-picking + parabolic interpolation (60 Hz - 8000 Hz)
    if (rms > 0.0025 && audioCtxRef.current) {
      const sampleRate = audioCtxRef.current.sampleRate;
      const fftSize = analyser.fftSize;
      const freqBins = new Float32Array(analyser.frequencyBinCount);
      analyser.getFloatFrequencyData(freqBins);

      const minBin = Math.max(1, Math.floor((60 * fftSize) / sampleRate));
      const maxBin = Math.min(freqBins.length - 2, Math.ceil((8000 * fftSize) / sampleRate));

      let sumDb = 0;
      let count = 0;
      let peakDb = -Infinity;
      let peakBin = -1;
      for (let k = minBin; k <= maxBin; k++) {
        const db = freqBins[k];
        if (Number.isFinite(db)) {
          sumDb += db;
          count++;
          if (db > peakDb) {
            peakDb = db;
            peakBin = k;
          }
        }
      }

      const avgDb = count > 0 ? sumDb / count : -100;
      // Require peak to be clearly above noise floor (-72 dBFS) and >= 9 dB above band average
      if (peakBin > 0 && peakDb > -72 && peakDb - avgDb >= 9) {
        const y1 = freqBins[peakBin - 1];
        const y2 = freqBins[peakBin];
        const y3 = freqBins[peakBin + 1];
        const denom = y1 - 2 * y2 + y3;
        let refinedBin = peakBin;
        if (Number.isFinite(y1) && Number.isFinite(y3) && Math.abs(denom) > 1e-6) {
          const delta = (0.5 * (y1 - y3)) / denom;
          if (Math.abs(delta) <= 0.5) {
            refinedBin = peakBin + delta;
          }
        }
        const detectedFreq = Math.round(((refinedBin * sampleRate) / fftSize) * 10) / 10;
        if (detectedFreq >= 60 && detectedFreq <= 8000) {
          freqRef.current = detectedFreq;
          setFrequency(detectedFreq);
          setNote(frequencyToNote(detectedFreq));
          const diff = Math.abs(detectedFreq - targetFreqRef.current);
          setIsResonant(diff <= toleranceRef.current);
        }
      }
    }

    animFrameRef.current = requestAnimationFrame(detectPitch);
  }, []);

  const startListening = useCallback(async () => {
    setError(null);
    try {
      if (typeof window === "undefined" || !navigator.mediaDevices) {
        setError("Microphone API unavailable in this browser.");
        return;
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });

      streamRef.current = stream;
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioCtx = new AudioCtx();
      if (audioCtx.state === "suspended") {
        await audioCtx.resume();
      }
      audioCtxRef.current = audioCtx;

      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 4096;
      analyser.smoothingTimeConstant = 0.25;
      source.connect(analyser);
      analyserRef.current = analyser;

      setIsListening(true);
      detectPitch();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Microphone permission denied or unavailable.";
      setError(msg);
      setIsListening(false);
    }
  }, [detectPitch]);

  useEffect(() => {
    return () => {
      stopListening();
    };
  }, [stopListening]);

  return {
    frequency,
    isResonant,
    note,
    volume,
    isListening,
    error,
    waveform,
    startListening,
    stopListening,
    setTargetResonance,
  };
}

