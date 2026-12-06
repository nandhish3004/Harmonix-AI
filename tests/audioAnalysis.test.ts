import test from "node:test";
import assert from "node:assert/strict";
import { isSharpTapImpulse, analyzeTapSignal } from "../src/utils/audioAnalysis.ts";

test("isSharpTapImpulse accepts decaying tap and rejects steady sine hum", () => {
  const sr = 48000;
  const n = 4096;
  const tap = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const env = i < 200 ? 0 : Math.exp(-(i - 200) / 500);
    tap[i] = 0.6 * env * Math.sin(2 * Math.PI * 880 * t);
  }
  assert.equal(isSharpTapImpulse(tap, 0.002), true);

  const hum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    hum[i] = 0.05 * Math.sin(2 * Math.PI * 60 * (i / sr));
  }
  assert.equal(isSharpTapImpulse(hum, 0.04), false);
});

test("analyzeTapSignal recovers 880 Hz damped plate ringdown within 2 Hz", () => {
  const sr = 48000;
  const total = 16384;
  const sig = new Float32Array(total);
  const impactAt = 1200;
  for (let i = impactAt; i < total; i++) {
    const dt = (i - impactAt) / sr;
    sig[i] = 0.75 * Math.exp(-dt * 28) * Math.sin(2 * Math.PI * 880 * dt);
  }
  const result = analyzeTapSignal(sig, sr, 100, 4000);
  assert.ok(result !== null, "expected valid tap analysis");
  assert.ok(Math.abs(result.peakHz - 880) <= 2.0, `expected ~880 Hz, got ${result.peakHz}`);
  assert.ok(result.qFactor > 10);
});

test("analyzeTapSignal rejects flat steady-state signal without decay", () => {
  const sr = 48000;
  const total = 16384;
  const steady = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    steady[i] = 0.2 * Math.sin(2 * Math.PI * 440 * (i / sr));
  }
  const result = analyzeTapSignal(steady, sr, 100, 4000);
  assert.equal(result, null);
});
