import { performance } from "node:perf_hooks";
import { analyzeTapSignal } from "../src/utils/audioAnalysis.ts";

function autocorrBaseline(samples, sampleRate) {
  let r1 = 0;
  let r2 = samples.length - 1;
  for (let i = 0; i < samples.length / 2; i++) {
    if (Math.abs(samples[i]) < 0.2) { r1 = i; break; }
  }
  for (let i = 1; i < samples.length / 2; i++) {
    if (Math.abs(samples[samples.length - i]) < 0.2) { r2 = samples.length - i; break; }
  }
  const trimmed = samples.slice(r1, r2);
  const c = new Float32Array(trimmed.length);
  for (let i = 0; i < trimmed.length; i++) {
    let s = 0;
    for (let j = 0; j < trimmed.length - i; j++) s += trimmed[j] * trimmed[j + i];
    c[i] = s;
  }
  let d = 0;
  while (d < c.length - 1 && c[d] > c[d + 1]) d++;
  let maxval = -1, maxpos = -1;
  for (let i = d; i < c.length; i++) {
    if (c[i] > maxval) { maxval = c[i]; maxpos = i; }
  }
  return maxpos > 0 ? sampleRate / maxpos : 0;
}

const sr = 48000;
const freqs = [220, 880, 2450];
const snrsDb = [30, 15, 6];

let seed = 1337;
function randn() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  const u1 = Math.max(1e-7, seed / 4294967296);
  seed = (seed * 1664525 + 1013904223) >>> 0;
  const u2 = seed / 4294967296;
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

console.log("=== ACOUSTIC TAP DSP BENCHMARK (9 VIRTUAL DAMPED RINGDOWN CASES) ===");
console.log("Target(Hz) | SNR(dB) | Autocorr Err(Hz) | Harmonix FFT Err(Hz) | Autocorr ms | Harmonix ms");
console.log("-".repeat(95));

let acErrSum = 0, hxErrSum = 0, acMsSum = 0, hxMsSum = 0, count = 0;
let hxPass = 0, acPass = 0;

for (const f0 of freqs) {
  for (const snr of snrsDb) {
    const N = 16384;
    const sig = new Float32Array(N);
    const impact = 1200;
    const amp = 0.7;
    const noiseStd = amp / Math.pow(10, snr / 20);
    for (let i = 0; i < N; i++) {
      let s = noiseStd * randn() * 0.25;
      if (i >= impact) {
        const dt = (i - impact) / sr;
        s += amp * Math.exp(-dt * 26) * Math.sin(2 * Math.PI * f0 * dt);
      }
      sig[i] = s;
    }

    const t0 = performance.now();
    const acHz = autocorrBaseline(sig.subarray(impact, impact + 2048), sr);
    const acMs = performance.now() - t0;

    const t1 = performance.now();
    const res = analyzeTapSignal(sig, sr, 100, 4000);
    const hxMs = performance.now() - t1;
    const hxHz = res ? res.peakHz : 0;

    const acErr = Math.abs(acHz - f0);
    const hxErr = Math.abs(hxHz - f0);
    if (acErr <= 5) acPass++;
    if (hxErr <= 5) hxPass++;
    acErrSum += acErr; hxErrSum += hxErr;
    acMsSum += acMs; hxMsSum += hxMs;
    count++;

    console.log(
      `${String(f0).padStart(10)} | ${String(snr).padStart(7)} | ${acErr.toFixed(2).padStart(16)} | ${hxErr.toFixed(2).padStart(20)} | ${acMs.toFixed(2).padStart(11)} | ${hxMs.toFixed(2).padStart(11)}`
    );
  }
}
console.log("-".repeat(95));
console.log(
  `MEAN / PASS(<=5Hz): Autocorr ${(acErrSum / count).toFixed(2)} Hz (${acPass}/9) in ${(acMsSum / count).toFixed(2)} ms | ` +
  `Harmonix FFT ${(hxErrSum / count).toFixed(2)} Hz (${hxPass}/9) in ${(hxMsSum / count).toFixed(2)} ms`
);
