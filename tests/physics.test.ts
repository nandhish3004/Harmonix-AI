import test from "node:test";
import assert from "node:assert/strict";
import {
  computeFlexuralRigidity,
  computeEigenfrequencyHz,
  computeAllModes,
  computeLorentzianGain,
  evalPlateMechanics,
  findOptimalStandoffs,
  DEFAULT_MATERIAL,
} from "../src/utils/physics.ts";

test("computeFlexuralRigidity scales cubically with thickness", () => {
  const d1 = computeFlexuralRigidity(24, 1.0, 0.12);
  const d2 = computeFlexuralRigidity(24, 2.0, 0.12);
  assert.ok(d1 > 0);
  assert.ok(Math.abs(d2 / d1 - 8) < 1e-6);
});

test("computeEigenfrequencyHz orders boundary conditions and mass loading", () => {
  const fCfff = computeEigenfrequencyHz(1, 1, DEFAULT_MATERIAL, 1.6, 14250, 1.2, 0, "cfff", 0);
  const fFfff = computeEigenfrequencyHz(1, 1, DEFAULT_MATERIAL, 1.6, 14250, 1.2, 0, "ffff", 0);
  const fSsss = computeEigenfrequencyHz(1, 1, DEFAULT_MATERIAL, 1.6, 14250, 1.2, 0, "ssss", 0);
  const fCccc = computeEigenfrequencyHz(1, 1, DEFAULT_MATERIAL, 1.6, 14250, 1.2, 0, "cccc", 0);
  assert.ok(fCfff < fFfff && fFfff < fSsss && fSsss < fCccc);

  const fHeavy = computeEigenfrequencyHz(1, 1, DEFAULT_MATERIAL, 1.6, 14250, 1.2, 0, "ssss", 0.5);
  assert.ok(fHeavy < fSsss, "added mass must lower eigenfrequency");
});

test("computeAllModes propagates boundary condition and mass ratio", () => {
  const bare = computeAllModes(DEFAULT_MATERIAL, 1.6, 14250, 1.2, 0, "ssss", 0);
  const clamped = computeAllModes(DEFAULT_MATERIAL, 1.6, 14250, 1.2, 0, "cccc", 0);
  assert.equal(bare.length, 6);
  assert.ok(clamped[0].freqHz > bare[0].freqHz);
});

test("computeLorentzianGain peaks at resonance with gain Q", () => {
  const q = 45;
  const gRes = computeLorentzianGain(800, 800, q);
  const gOff = computeLorentzianGain(400, 800, q);
  assert.ok(Math.abs(gRes - q) < 1e-6);
  assert.ok(gOff < gRes);
});

test("evalPlateMechanics and findOptimalStandoffs produce valid bounds", () => {
  const mech = evalPlateMechanics(0.5, 0.5, 2, 2, DEFAULT_MATERIAL, 1.6, 14250, 1.2, []);
  assert.ok(mech.vonMisesMpa >= 0);
  assert.ok(Number.isFinite(mech.deflectionMm));
  assert.ok(mech.fatigueLifeCycles > 0);

  const pins = findOptimalStandoffs(2, 2, DEFAULT_MATERIAL, 1.6, 14250, 1.2, 4);
  assert.equal(pins.length, 4);
  for (const p of pins) {
    assert.ok(p.nx > 0 && p.nx < 1);
    assert.ok(p.ny > 0 && p.ny < 1);
  }
});
