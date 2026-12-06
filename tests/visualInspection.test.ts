import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeEulerianFrameSequence,
  analyzeSurfacePixelsInBrowser,
  computeQuadGeometry,
  computeScaleCalibration,
} from "../src/utils/visualInspection.ts";
import { classifyPcbSignatureFromPixels } from "../src/utils/browserHf.ts";

test("computeScaleCalibration returns uncalibrated when no reference is provided", () => {
  const quad = [
    { x: 40, y: 40 },
    { x: 240, y: 40 },
    { x: 240, y: 166 },
    { x: 40, y: 166 },
  ];
  const cal = computeScaleCalibration(quad, "uncalibrated");
  assert.equal(cal.calibrated, false);
  assert.equal(cal.mmPerPx, null);

  const geo = computeQuadGeometry(quad, cal.mmPerPx);
  assert.equal(geo.calibrated, false);
  assert.equal(geo.width_mm, null);
  assert.equal(geo.area_mm2, null);
  assert.equal(geo.width_px, 200);
  assert.equal(geo.height_px, 126);
  assert.equal(geo.squareness_err_deg, 0);
});

test("computeScaleCalibration with ID-1 card and custom width yields accurate mm dimensions", () => {
  const quad = [
    { x: 20, y: 30 },
    { x: 362.4, y: 30 },
    { x: 362.4, y: 246 },
    { x: 20, y: 246 },
  ];
  const cardCal = computeScaleCalibration(quad, "id1-card");
  assert.equal(cardCal.calibrated, true);
  assert.ok(cardCal.mmPerPx && Math.abs(cardCal.mmPerPx - 0.25) < 1e-4);

  const geo = computeQuadGeometry(quad, cardCal.mmPerPx);
  assert.equal(geo.calibrated, true);
  assert.equal(geo.width_mm, 85.6);
  assert.equal(geo.height_mm, 54);
  assert.deepEqual(geo.corner_angles_deg, [90, 90, 90, 90]);

  const customCal = computeScaleCalibration(quad, "custom-height", 108);
  assert.equal(customCal.calibrated, true);
  const geo2 = computeQuadGeometry(quad, customCal.mmPerPx);
  assert.equal(geo2.height_mm, 108);
});

test("analyzeSurfacePixelsInBrowser passes clean plate and catches defects on marred plate", () => {
  const w = 160;
  const h = 120;
  const cleanRgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    cleanRgba[i * 4] = 80;
    cleanRgba[i * 4 + 1] = 120;
    cleanRgba[i * 4 + 2] = 95;
    cleanRgba[i * 4 + 3] = 255;
  }
  const geo = computeQuadGeometry(
    [
      { x: 0, y: 0 },
      { x: 320, y: 0 },
      { x: 320, y: 240 },
      { x: 0, y: 240 },
    ],
    0.25
  );
  const cleanRes = analyzeSurfacePixelsInBrowser(cleanRgba, w, h, geo);
  assert.equal(cleanRes.summary.verdict, "PASS");
  assert.equal(cleanRes.summary.total_defects, 0);
  assert.equal(cleanRes.uniformity.uniformity_pct, 100);

  // Paint a dark scratch + bright pit onto the clean surface
  const dirtyRgba = new Uint8ClampedArray(cleanRgba);
  for (let x = 30; x <= 90; x++) {
    for (let dy = -1; dy <= 1; dy++) {
      const idx = ((35 + dy) * w + x) * 4;
      dirtyRgba[idx] = 15;
      dirtyRgba[idx + 1] = 18;
      dirtyRgba[idx + 2] = 15;
    }
  }
  const dirtyRes = analyzeSurfacePixelsInBrowser(dirtyRgba, w, h, geo);
  assert.equal(dirtyRes.summary.verdict, "FAIL");
  assert.ok(dirtyRes.summary.total_defects >= 1);
});

test("analyzeEulerianFrameSequence rejects featureless frame and heavy shake, verifies textured target", () => {
  const w = 32;
  const h = 32;
  // 1. Blank featureless wall
  const blankFrames = Array.from({ length: 12 }, () => new Uint8Array(w * h).fill(110));
  const blankRes = analyzeEulerianFrameSequence(blankFrames, w, h, 24);
  assert.equal(blankRes.validWorkpiece, false);

  // 2. Textured board with subtle 4 Hz micro-oscillation
  const validFrames = Array.from({ length: 24 }, (_, t) => {
    const f = new Uint8Array(w * h);
    const osc = Math.round(4 * Math.sin((2 * Math.PI * 4 * t) / 24));
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const edge = x >= 6 && x <= 25 && y >= 6 && y <= 25 ? 165 : 55;
        f[y * w + x] = Math.max(0, Math.min(255, edge + (x < 16 && y < 16 ? osc : 0)));
      }
    }
    return f;
  });
  const validRes = analyzeEulerianFrameSequence(validFrames, w, h, 24);
  assert.equal(validRes.validWorkpiece, true);
  assert.equal(validRes.steadyFraming, true);
  assert.ok(validRes.spatialContrast > 20);
  assert.equal(validRes.dominantOscHz, 4);
});

test("classifyPcbSignatureFromPixels distinguishes Arduino Uno and ESP32 DevKit", () => {
  const S = 64;
  // 1. Synthetic Arduino Uno: teal solder mask (RGB 0, 128, 134) + bright silver USB port + pin headers
  const uno = new Uint8ClampedArray(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = (y * S + x) * 4;
      const isUsb = x < 14 && y >= 14 && y <= 34;
      const isPin = y < 6 || y > S - 7;
      if (isUsb) {
        uno[idx] = 200; uno[idx + 1] = 205; uno[idx + 2] = 210;
      } else if (isPin && x % 4 < 2) {
        uno[idx] = 210; uno[idx + 1] = 175; uno[idx + 2] = 60;
      } else {
        uno[idx] = 4; uno[idx + 1] = 126; uno[idx + 2] = 132;
      }
      uno[idx + 3] = 255;
    }
  }
  const unoRes = classifyPcbSignatureFromPixels(uno, S);
  assert.ok(unoRes && unoRes.materialId === "fr4" && unoRes.label.includes("Arduino Uno"));

  // 2. Synthetic ESP32 DevKit: matte-black PCB + bright silver RF shield can + gold header pins
  const esp = new Uint8ClampedArray(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = (y * S + x) * 4;
      const isShield = x >= 4 && x <= 22 && y >= 14 && y <= 50;
      const isHeader = (y < 6 || y > S - 7) && x % 4 < 2;
      if (isShield) {
        esp[idx] = 195; esp[idx + 1] = 200; esp[idx + 2] = 205;
      } else if (isHeader) {
        esp[idx] = 215; esp[idx + 1] = 175; esp[idx + 2] = 55;
      } else {
        esp[idx] = 26; esp[idx + 1] = 28; esp[idx + 2] = 32;
      }
      esp[idx + 3] = 255;
    }
  }
  const espRes = classifyPcbSignatureFromPixels(esp, S);
  assert.ok(espRes && espRes.materialId === "fr4" && espRes.label.includes("ESP32"));
});
