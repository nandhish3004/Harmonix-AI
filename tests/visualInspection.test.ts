import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeSurfacePixelsInBrowser,
  computeQuadGeometry,
  computeScaleCalibration,
} from "../src/utils/visualInspection.ts";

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
