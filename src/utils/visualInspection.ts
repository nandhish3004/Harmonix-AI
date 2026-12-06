/**
 * Pure Visual Metrology, Reference Calibration, Surface Uniformity & Defect Inspection Engine.
 * Zero acoustic, vibration, or fabricated physics assumptions.
 */

export interface Point2D {
  x: number;
  y: number;
  label?: string;
}

export type ReferencePresetId =
  | "uncalibrated"
  | "arduino-uno"
  | "esp32-devkit"
  | "id1-card"
  | "a4-sheet"
  | "coin-27"
  | "us-quarter"
  | "custom-width"
  | "custom-height";

export interface ReferencePreset {
  id: ReferencePresetId;
  label: string;
  shortLabel: string;
  widthMm: number | null;
  heightMm: number | null;
  note: string;
}

export const REFERENCE_PRESETS: ReferencePreset[] = [
  {
    id: "uncalibrated",
    label: "Uncalibrated (Pixels / Ratio Only)",
    shortLabel: "Uncalibrated",
    widthMm: null,
    heightMm: null,
    note: "No physical scale assumed. Set a reference or known edge for mm.",
  },
  {
    id: "arduino-uno",
    label: "Arduino Uno PCB (68.6 × 53.4 mm)",
    shortLabel: "Arduino Uno",
    widthMm: 68.6,
    heightMm: 53.4,
    note: "Standard Arduino Uno R3/R4 form factor (68.6 × 53.4 mm).",
  },
  {
    id: "esp32-devkit",
    label: "ESP32 DevKit PCB (52.0 × 28.0 mm)",
    shortLabel: "ESP32 DevKit",
    widthMm: 52.0,
    heightMm: 28.0,
    note: "Standard 30/38-pin ESP32 DevKitC / NodeMCU (~52.0 × 28.0 mm).",
  },
  {
    id: "id1-card",
    label: "ISO ID-1 / Credit Card (85.6 × 54.0 mm)",
    shortLabel: "ID-1 Card",
    widthMm: 85.6,
    heightMm: 53.98,
    note: "Standard bank/ID card size along long edge (85.60 mm).",
  },
  {
    id: "a4-sheet",
    label: "A4 Paper Sheet (210 × 297 mm)",
    shortLabel: "A4 Sheet",
    widthMm: 210.0,
    heightMm: 297.0,
    note: "Standard ISO 216 A4 sheet.",
  },
  {
    id: "coin-27",
    label: "27 mm Coin Reference (INR ₹10 / 27 mm)",
    shortLabel: "27mm Coin",
    widthMm: 27.0,
    heightMm: 27.0,
    note: "Known 27.0 mm diameter coin/disc.",
  },
  {
    id: "us-quarter",
    label: "US Quarter / 24.3 mm Coin",
    shortLabel: "24.3mm Coin",
    widthMm: 24.26,
    heightMm: 24.26,
    note: "Known 24.26 mm coin diameter.",
  },
  {
    id: "custom-width",
    label: "Custom Known Width (mm)",
    shortLabel: "Known Width",
    widthMm: 100.0,
    heightMm: null,
    note: "Top-to-bottom horizontal edge length typed by operator.",
  },
  {
    id: "custom-height",
    label: "Custom Known Height (mm)",
    shortLabel: "Known Height",
    widthMm: null,
    heightMm: 100.0,
    note: "Left-to-right vertical edge length typed by operator.",
  },
];

export interface ScaleCalibration {
  presetId: ReferencePresetId;
  calibrated: boolean;
  mmPerPx: number | null;
  refLabel: string;
  knownWidthMm?: number | null;
  knownHeightMm?: number | null;
}

export interface InspectionTolerances {
  maxDefectMm2: number;
  maxDefectPx2: number;
  minUniformityPct: number;
  maxGlarePct: number;
  maxSquarenessDeg: number;
  dimTolMm: number;
  targetWidthMm: number;
  targetHeightMm: number;
}

export const DEFAULT_TOLERANCES: InspectionTolerances = {
  maxDefectMm2: 4.0,
  maxDefectPx2: 320,
  minUniformityPct: 80,
  maxGlarePct: 12,
  maxSquarenessDeg: 3.5,
  dimTolMm: 1.0,
  targetWidthMm: 0,
  targetHeightMm: 0,
};

export interface SurfaceProfile {
  id: "fr4" | "al6061" | "steel" | "acrylic" | "ceramic" | "wood";
  name: string;
  finish: "Matte" | "Brushed" | "Machined" | "Gloss" | "Textured";
  expectedReflectance: string;
  defaultTolerances: InspectionTolerances;
}

export const SURFACE_PROFILES: Record<SurfaceProfile["id"], SurfaceProfile> = {
  fr4: {
    id: "fr4",
    name: "FR-4 / PCB Laminate",
    finish: "Matte",
    expectedReflectance: "Low specular, silkscreen high-contrast",
    defaultTolerances: { ...DEFAULT_TOLERANCES, maxDefectMm2: 2.5, minUniformityPct: 82 },
  },
  al6061: {
    id: "al6061",
    name: "Anodized / Brushed Aluminum",
    finish: "Brushed",
    expectedReflectance: "Directional grain, moderate sheen",
    defaultTolerances: { ...DEFAULT_TOLERANCES, maxDefectMm2: 3.0, minUniformityPct: 80, maxGlarePct: 16 },
  },
  steel: {
    id: "steel",
    name: "Machined Steel / Alloy",
    finish: "Machined",
    expectedReflectance: "Reflective metallic, corrosion-sensitive",
    defaultTolerances: { ...DEFAULT_TOLERANCES, maxDefectMm2: 2.0, minUniformityPct: 78, maxGlarePct: 18 },
  },
  acrylic: {
    id: "acrylic",
    name: "Polymer / Device Case",
    finish: "Gloss",
    expectedReflectance: "Smooth polymer / specular highlights",
    defaultTolerances: { ...DEFAULT_TOLERANCES, maxDefectMm2: 4.0, minUniformityPct: 82, maxGlarePct: 20 },
  },
  ceramic: {
    id: "ceramic",
    name: "Coated Ceramic / Glass",
    finish: "Gloss",
    expectedReflectance: "Uniform mineral finish, chip-sensitive edges",
    defaultTolerances: { ...DEFAULT_TOLERANCES, maxDefectMm2: 2.0, minUniformityPct: 86, maxSquarenessDeg: 2.5 },
  },
  wood: {
    id: "wood",
    name: "Composite / Timber Panel",
    finish: "Textured",
    expectedReflectance: "Matte organic grain",
    defaultTolerances: { ...DEFAULT_TOLERANCES, maxDefectMm2: 6.0, minUniformityPct: 72 },
  },
};

export interface QuadGeometry {
  calibrated: boolean;
  mm_per_px: number | null;
  width_px: number;
  height_px: number;
  area_px2: number;
  diag1_px: number;
  diag2_px: number;
  diag_asym_pct: number;
  aspect_ratio: number;
  corner_angles_deg: number[];
  squareness_err_deg: number;
  straightness_rmse_px: number;
  width_mm: number | null;
  height_mm: number | null;
  area_mm2: number | null;
  perimeter_mm: number | null;
  diag1_mm: number | null;
  diag2_mm: number | null;
  straightness_rmse_mm: number | null;
}

export interface DetectedDefect {
  id: string;
  type: "scratch" | "crack" | "pit" | "hole" | "stain" | "corrosion" | "chip" | "burr";
  severity: "low" | "medium" | "high";
  bbox_norm: { x: number; y: number; w: number; h: number };
  center_norm: { x: number; y: number };
  area_px: number;
  area_mm2: number | null;
  length_px: number;
  length_mm: number | null;
  contrast: number;
  confidence: number;
}

export interface ToleranceCheck {
  name: string;
  measured: string;
  limit: string;
  passed: boolean;
}

export interface VisualInspectionResult {
  engine: string;
  geometry: QuadGeometry;
  uniformity: {
    uniformity_pct: number;
    mean_delta_e: number;
    p90_delta_e: number;
    max_delta_e: number;
    glare_pct: number;
    dominant_hex: string;
  };
  defects: DetectedDefect[];
  summary: {
    verdict: "PASS" | "FAIL";
    health_score: number;
    total_defects: number;
    high_severity: number;
    medium_severity: number;
    total_defect_px2: number;
    total_defect_mm2: number | null;
  };
  checks: ToleranceCheck[];
  timestamp?: string;
}

/** Order 4 arbitrary 2D points clockwise starting at top-left. */
export function orderQuadCW(pts: Point2D[]): Point2D[] {
  if (pts.length !== 4) return pts;
  let tl = pts[0], br = pts[0], tr = pts[0], bl = pts[0];
  let minSum = Infinity, maxSum = -Infinity, minDiff = Infinity, maxDiff = -Infinity;
  for (const p of pts) {
    const s = p.x + p.y;
    const d = p.y - p.x;
    if (s < minSum) { minSum = s; tl = p; }
    if (s > maxSum) { maxSum = s; br = p; }
    if (d < minDiff) { minDiff = d; tr = p; }
    if (d > maxDiff) { maxDiff = d; bl = p; }
  }
  return [
    { ...tl, label: "P1" },
    { ...tr, label: "P2" },
    { ...br, label: "P3" },
    { ...bl, label: "P4" },
  ];
}

/** Compute internal angles [P1..P4] in degrees via cosine dot product. */
export function computeCornerAngles(pts: Point2D[]): number[] {
  if (pts.length !== 4) return [90, 90, 90, 90];
  return pts.map((curr, i) => {
    const prev = pts[(i + 3) % 4];
    const next = pts[(i + 1) % 4];
    const v1x = prev.x - curr.x;
    const v1y = prev.y - curr.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const denom = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
    if (denom < 1e-6) return 90;
    const cosA = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / denom));
    return Number(((Math.acos(cosA) * 180) / Math.PI).toFixed(2));
  });
}

/**
 * Compute scale calibration from the user's chosen preset or known dimension against the quad pixels.
 * Strictly returns `calibrated: false` and `mmPerPx: null` if uncalibrated or invalid.
 */
export function computeScaleCalibration(
  quad: Point2D[],
  presetId: ReferencePresetId,
  customValueMm?: number | null
): ScaleCalibration {
  if (presetId === "uncalibrated" || quad.length !== 4) {
    return {
      presetId: "uncalibrated",
      calibrated: false,
      mmPerPx: null,
      refLabel: "Uncalibrated (px)",
    };
  }
  const topW = Math.hypot(quad[1].x - quad[0].x, quad[1].y - quad[0].y);
  const botW = Math.hypot(quad[2].x - quad[3].x, quad[2].y - quad[3].y);
  const leftH = Math.hypot(quad[3].x - quad[0].x, quad[3].y - quad[0].y);
  const rightH = Math.hypot(quad[2].x - quad[1].x, quad[2].y - quad[1].y);
  const avgW = Math.max(1, 0.5 * (topW + botW));
  const avgH = Math.max(1, 0.5 * (leftH + rightH));

  if (presetId === "custom-width") {
    const wMm = Number(customValueMm);
    if (!Number.isFinite(wMm) || wMm <= 0) {
      return { presetId, calibrated: false, mmPerPx: null, refLabel: "Invalid width" };
    }
    return {
      presetId,
      calibrated: true,
      mmPerPx: wMm / avgW,
      refLabel: `Width = ${wMm.toFixed(1)} mm`,
      knownWidthMm: wMm,
    };
  }

  if (presetId === "custom-height") {
    const hMm = Number(customValueMm);
    if (!Number.isFinite(hMm) || hMm <= 0) {
      return { presetId, calibrated: false, mmPerPx: null, refLabel: "Invalid height" };
    }
    return {
      presetId,
      calibrated: true,
      mmPerPx: hMm / avgH,
      refLabel: `Height = ${hMm.toFixed(1)} mm`,
      knownHeightMm: hMm,
    };
  }

  const preset = REFERENCE_PRESETS.find((p) => p.id === presetId);
  if (!preset || !preset.widthMm) {
    return { presetId: "uncalibrated", calibrated: false, mmPerPx: null, refLabel: "Uncalibrated (px)" };
  }

  const longPx = Math.max(avgW, avgH);
  const longMm = Math.max(preset.widthMm, preset.heightMm ?? preset.widthMm);
  return {
    presetId,
    calibrated: true,
    mmPerPx: longMm / longPx,
    refLabel: `${preset.shortLabel} (${longMm} mm)`,
    knownWidthMm: preset.widthMm,
    knownHeightMm: preset.heightMm,
  };
}

/**
 * Compute full 2D quad metrology. Never invents mm if mmPerPx is null/<=0.
 */
export function computeQuadGeometry(
  quad: Point2D[],
  mmPerPx: number | null = null,
  straightnessRmsePx: number = 0
): QuadGeometry {
  const safeQuad =
    Array.isArray(quad) && quad.length === 4
      ? quad
      : [
          { x: 55, y: 55, label: "P1" },
          { x: 305, y: 55, label: "P2" },
          { x: 305, y: 315, label: "P3" },
          { x: 55, y: 315, label: "P4" },
        ];
  const ordered = orderQuadCW(safeQuad);
  const topW = Math.hypot(ordered[1].x - ordered[0].x, ordered[1].y - ordered[0].y);
  const botW = Math.hypot(ordered[2].x - ordered[3].x, ordered[2].y - ordered[3].y);
  const leftH = Math.hypot(ordered[3].x - ordered[0].x, ordered[3].y - ordered[0].y);
  const rightH = Math.hypot(ordered[2].x - ordered[1].x, ordered[2].y - ordered[1].y);

  const avgW = 0.5 * (topW + botW);
  const avgH = 0.5 * (leftH + rightH);
  let areaPx2 = 0;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    areaPx2 += ordered[i].x * ordered[j].y - ordered[j].x * ordered[i].y;
  }
  areaPx2 = Math.abs(areaPx2) * 0.5;

  const diag1Px = Math.hypot(ordered[2].x - ordered[0].x, ordered[2].y - ordered[0].y);
  const diag2Px = Math.hypot(ordered[3].x - ordered[1].x, ordered[3].y - ordered[1].y);
  const diagMean = Math.max(1e-5, 0.5 * (diag1Px + diag2Px));
  const diagAsymPct = Number(((Math.abs(diag1Px - diag2Px) / diagMean) * 100).toFixed(2));
  const angles = computeCornerAngles(ordered);
  const squarenessErrDeg = Number(Math.max(...angles.map((a) => Math.abs(a - 90))).toFixed(2));
  const aspectRatio = Number((avgW / Math.max(1, avgH)).toFixed(3));

  const calibrated = typeof mmPerPx === "number" && Number.isFinite(mmPerPx) && mmPerPx > 0;
  const mpp = calibrated ? mmPerPx : 0;

  return {
    calibrated,
    mm_per_px: calibrated ? Number(mpp.toFixed(6)) : null,
    width_px: Number(avgW.toFixed(1)),
    height_px: Number(avgH.toFixed(1)),
    area_px2: Number(areaPx2.toFixed(1)),
    diag1_px: Number(diag1Px.toFixed(1)),
    diag2_px: Number(diag2Px.toFixed(1)),
    diag_asym_pct: diagAsymPct,
    aspect_ratio: aspectRatio,
    corner_angles_deg: angles,
    squareness_err_deg: squarenessErrDeg,
    straightness_rmse_px: Number(straightnessRmsePx.toFixed(2)),
    width_mm: calibrated ? Number((avgW * mpp).toFixed(2)) : null,
    height_mm: calibrated ? Number((avgH * mpp).toFixed(2)) : null,
    area_mm2: calibrated ? Number((areaPx2 * mpp * mpp).toFixed(2)) : null,
    perimeter_mm: calibrated ? Number((2 * (avgW + avgH) * mpp).toFixed(2)) : null,
    diag1_mm: calibrated ? Number((diag1Px * mpp).toFixed(2)) : null,
    diag2_mm: calibrated ? Number((diag2Px * mpp).toFixed(2)) : null,
    straightness_rmse_mm: calibrated ? Number((straightnessRmsePx * mpp).toFixed(3)) : null,
  };
}

/** 4-point DLT homography mapping unit square (u,v) in [0,1]^2 to quad pixel coordinates. */
export function computeHomography(quad: Point2D[]): number[] {
  const src: [number, number][] = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ];
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [u, v] = src[i];
    const { x, y } = quad[i];
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    b.push(y);
  }
  const n = 8;
  const aug = A.map((row, r) => [...row, b[r]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(aug[r][col]) > Math.abs(aug[pivot][col])) pivot = r;
    }
    const tmp = aug[col];
    aug[col] = aug[pivot];
    aug[pivot] = tmp;
    const div = aug[col][col] || 1e-12;
    for (let j = col; j <= n; j++) aug[col][j] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = aug[r][col];
      for (let j = col; j <= n; j++) aug[r][j] -= factor * aug[col][j];
    }
  }
  return [...aug.map((r) => r[n]), 1];
}

export function applyHomography(H: number[], u: number, v: number): Point2D {
  const denom = H[6] * u + H[7] * v + H[8] || 1;
  return {
    x: (H[0] * u + H[1] * v + H[2]) / denom,
    y: (H[3] * u + H[4] * v + H[5]) / denom,
  };
}

/**
 * Pure TypeScript fallback surface uniformity, glare & defect inspector on a rectified RGBA buffer
 * (runs offline / on Vercel Edge when the Python OpenCV microservice is unreachable).
 */
export function analyzeSurfacePixelsInBrowser(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  geometry: QuadGeometry,
  tolerances: InspectionTolerances = DEFAULT_TOLERANCES
): VisualInspectionResult {
  const total = width * height;
  const lum = new Float32Array(total);
  const rArr = new Float32Array(total);
  const gArr = new Float32Array(total);
  const bArr = new Float32Array(total);

  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    rArr[i] = r;
    gArr[i] = g;
    bArr[i] = b;
    lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }

  // Coarse grid illumination envelope for lighting detrending
  const gW = Math.max(4, Math.min(12, Math.floor(width / 16)));
  const gH = Math.max(4, Math.min(12, Math.floor(height / 16)));
  const cellSum = new Float32Array(gW * gH);
  const cellN = new Uint32Array(gW * gH);
  let innerSum = 0;
  let innerN = 0;
  const padX = Math.max(2, Math.floor(width * 0.04));
  const padY = Math.max(2, Math.floor(height * 0.04));

  for (let y = padY; y < height - padY; y++) {
    const gy = Math.min(gH - 1, Math.floor((y / height) * gH));
    for (let x = padX; x < width - padX; x++) {
      const gx = Math.min(gW - 1, Math.floor((x / width) * gW));
      const idx = y * width + x;
      cellSum[gy * gW + gx] += lum[idx];
      cellN[gy * gW + gx]++;
      innerSum += lum[idx];
      innerN++;
    }
  }
  const globalMeanL = innerN > 0 ? innerSum / innerN : 128;

  // Sample inner pixels for median color & glare
  const sampleR: number[] = [];
  const sampleG: number[] = [];
  const sampleB: number[] = [];
  let glareCount = 0;
  for (let y = padY; y < height - padY; y += 2) {
    for (let x = padX; x < width - padX; x += 2) {
      const idx = y * width + x;
      const maxC = Math.max(rArr[idx], gArr[idx], bArr[idx]);
      const minC = Math.min(rArr[idx], gArr[idx], bArr[idx]);
      if (lum[idx] > 236 && maxC - minC < 18) glareCount++;
      sampleR.push(rArr[idx]);
      sampleG.push(gArr[idx]);
      sampleB.push(bArr[idx]);
    }
  }
  sampleR.sort((a, b) => a - b);
  sampleG.sort((a, b) => a - b);
  sampleB.sort((a, b) => a - b);
  const mid = Math.floor(sampleR.length / 2);
  const medR = sampleR[mid] ?? 128;
  const medG = sampleG[mid] ?? 128;
  const medB = sampleB[mid] ?? 128;
  const hex = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  const dominantHex = `#${hex(medR)}${hex(medG)}${hex(medB)}`;

  const deValues: number[] = [];
  const anomalyMask = new Uint8Array(total);
  const warpToSrc = geometry.width_px / Math.max(1, width);

  // Per-pixel detrended luminance + chromatic delta
  const localDiff = new Float32Array(total);
  for (let y = padY; y < height - padY; y++) {
    const gy = Math.min(gH - 1, Math.floor((y / height) * gH));
    for (let x = padX; x < width - padX; x++) {
      const gx = Math.min(gW - 1, Math.floor((x / width) * gW));
      const idx = y * width + x;
      const maxC = Math.max(rArr[idx], gArr[idx], bArr[idx]);
      const minC = Math.min(rArr[idx], gArr[idx], bArr[idx]);
      if (lum[idx] > 236 && maxC - minC < 18) continue;

      const cellAvg = cellN[gy * gW + gx] > 0 ? cellSum[gy * gW + gx] / cellN[gy * gW + gx] : globalMeanL;
      const dL = lum[idx] - cellAvg;
      const dC = Math.hypot(rArr[idx] - medR - (lum[idx] - globalMeanL), gArr[idx] - medG - (lum[idx] - globalMeanL), bArr[idx] - medB - (lum[idx] - globalMeanL));
      const de = Math.hypot(dL * 0.45, dC * 0.35);
      deValues.push(de);

      // Local 3x3 high-pass contrast for sharp scratches/pits + broad stain check
      const lC = lum[idx];
      const lNbr = 0.25 * (lum[idx - 1] + lum[idx + 1] + lum[idx - width] + lum[idx + width]);
      localDiff[idx] = lC - lNbr;
      if (Math.abs(lC - lNbr) > 16 || de > 18) {
        anomalyMask[idx] = 1;
      }
    }
  }

  deValues.sort((a, b) => a - b);
  const meanDe = deValues.length ? deValues.reduce((s, v) => s + v, 0) / deValues.length : 0;
  const p90De = deValues.length ? deValues[Math.floor(0.9 * (deValues.length - 1))] : 0;
  const maxDe = deValues.length ? deValues[deValues.length - 1] : 0;
  const glarePct = sampleR.length ? Number(((glareCount / sampleR.length) * 100).toFixed(2)) : 0;
  const uniformityPct = Number(
    Math.max(0, Math.min(100, 100 * (1 - (0.6 * meanDe + 0.4 * p90De) / 28))).toFixed(1)
  );

  // Connected components on anomalyMask
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const defects: DetectedDefect[] = [];
  const mpp = geometry.calibrated && geometry.mm_per_px ? geometry.mm_per_px : null;

  for (let y = padY; y < height - padY; y++) {
    for (let x = padX; x < width - padX; x++) {
      const start = y * width + x;
      if (!anomalyMask[start] || visited[start]) continue;
      let hd = 0, tl = 0;
      queue[tl++] = start;
      visited[start] = 1;
      let minX = x, maxX = x, minY = y, maxY = y;
      let count = 0;
      let signedContrastSum = 0;
      let maxAbsC = 0;

      while (hd < tl) {
        const cur = queue[hd++];
        const px = cur % width;
        const py = (cur - px) / width;
        count++;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
        const lc = localDiff[cur];
        signedContrastSum += lc;
        if (Math.abs(lc) > maxAbsC) maxAbsC = Math.abs(lc);

        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = px + dx, ny = py + dy;
            if (nx < padX || nx >= width - padX || ny < padY || ny >= height - padY) continue;
            const ni = ny * width + nx;
            if (anomalyMask[ni] && !visited[ni]) {
              visited[ni] = 1;
              queue[tl++] = ni;
            }
          }
        }
      }

      if (count < 10 || count > total * 0.25) continue;
      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      const ar = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh));
      const longPx = Math.hypot(bw, bh);
      const isDark = signedContrastSum < 0;

      let dtype: DetectedDefect["type"] = "stain";
      if (ar >= 2.6 && longPx >= 12) {
        dtype = isDark && maxAbsC > 24 ? "crack" : "scratch";
      } else if (count < 220 && isDark) {
        dtype = maxAbsC > 32 ? "hole" : "pit";
      } else {
        dtype = "stain";
      }

      const srcArea = count * warpToSrc * warpToSrc;
      const srcLen = longPx * warpToSrc;
      const areaMm2 = mpp ? Number((srcArea * mpp * mpp).toFixed(3)) : null;
      const lenMm = mpp ? Number((srcLen * mpp).toFixed(2)) : null;
      const sev: DetectedDefect["severity"] =
        mpp && areaMm2 !== null
          ? areaMm2 >= tolerances.maxDefectMm2
            ? "high"
            : areaMm2 >= tolerances.maxDefectMm2 * 0.4
            ? "medium"
            : "low"
          : srcArea >= tolerances.maxDefectPx2
          ? "high"
          : srcArea >= tolerances.maxDefectPx2 * 0.4
          ? "medium"
          : "low";

      defects.push({
        id: `D${defects.length + 1}`,
        type: dtype,
        severity: sev,
        bbox_norm: {
          x: Number((minX / width).toFixed(4)),
          y: Number((minY / height).toFixed(4)),
          w: Number((bw / width).toFixed(4)),
          h: Number((bh / height).toFixed(4)),
        },
        center_norm: {
          x: Number(((minX + bw * 0.5) / width).toFixed(4)),
          y: Number(((minY + bh * 0.5) / height).toFixed(4)),
        },
        area_px: Number(srcArea.toFixed(1)),
        area_mm2: areaMm2,
        length_px: Number(srcLen.toFixed(1)),
        length_mm: lenMm,
        contrast: Number(maxAbsC.toFixed(1)),
        confidence: Math.min(96, Math.round(58 + Math.min(35, maxAbsC * 0.8))),
      });
      if (defects.length >= 30) break;
    }
    if (defects.length >= 30) break;
  }

  return buildInspectionReport(
    "Browser Canvas Surface Inspector (Fallback)",
    geometry,
    {
      uniformity_pct: uniformityPct,
      mean_delta_e: Number(meanDe.toFixed(2)),
      p90_delta_e: Number(p90De.toFixed(2)),
      max_delta_e: Number(maxDe.toFixed(2)),
      glare_pct: glarePct,
      dominant_hex: dominantHex,
    },
    defects,
    tolerances
  );
}

export function buildInspectionReport(
  engine: string,
  geometry: QuadGeometry,
  uniformity: VisualInspectionResult["uniformity"],
  defects: DetectedDefect[],
  tolerances: InspectionTolerances = DEFAULT_TOLERANCES
): VisualInspectionResult {
  const highCount = defects.filter((d) => d.severity === "high").length;
  const medCount = defects.filter((d) => d.severity === "medium").length;
  const totalDefectPx = defects.reduce((s, d) => s + d.area_px, 0);
  const totalDefectMm2 =
    geometry.calibrated && geometry.mm_per_px !== null
      ? Number((totalDefectPx * geometry.mm_per_px * geometry.mm_per_px).toFixed(3))
      : null;
  const maxSingleMm2 =
    geometry.calibrated
      ? Math.max(0, ...defects.map((d) => d.area_mm2 ?? 0))
      : null;
  const maxSinglePx = Math.max(0, ...defects.map((d) => d.area_px));

  const checks: ToleranceCheck[] = [
    {
      name: "Surface Uniformity",
      measured: `${uniformity.uniformity_pct.toFixed(1)}%`,
      limit: `>= ${tolerances.minUniformityPct.toFixed(0)}%`,
      passed: uniformity.uniformity_pct >= tolerances.minUniformityPct,
    },
    {
      name: "Corner Squareness",
      measured: `±${geometry.squareness_err_deg.toFixed(1)}°`,
      limit: `<= ±${tolerances.maxSquarenessDeg.toFixed(1)}°`,
      passed: geometry.squareness_err_deg <= tolerances.maxSquarenessDeg,
    },
    maxSingleMm2 !== null
      ? {
          name: "Max Defect Area",
          measured: `${maxSingleMm2.toFixed(2)} mm²`,
          limit: `<= ${tolerances.maxDefectMm2.toFixed(2)} mm²`,
          passed: maxSingleMm2 <= tolerances.maxDefectMm2,
        }
      : {
          name: "Max Defect Area (px)",
          measured: `${maxSinglePx.toFixed(0)} px²`,
          limit: `<= ${tolerances.maxDefectPx2.toFixed(0)} px²`,
          passed: maxSinglePx <= tolerances.maxDefectPx2,
        },
    {
      name: "Specular Glare",
      measured: `${uniformity.glare_pct.toFixed(1)}%`,
      limit: `<= ${tolerances.maxGlarePct.toFixed(0)}%`,
      passed: uniformity.glare_pct <= tolerances.maxGlarePct,
    },
  ];

  if (
    geometry.calibrated &&
    geometry.width_mm !== null &&
    geometry.height_mm !== null &&
    tolerances.targetWidthMm > 0 &&
    tolerances.targetHeightMm > 0
  ) {
    const errMm = Math.max(
      Math.abs(geometry.width_mm - tolerances.targetWidthMm),
      Math.abs(geometry.height_mm - tolerances.targetHeightMm)
    );
    checks.push({
      name: "Dimensional Tolerance",
      measured: `${geometry.width_mm.toFixed(1)} × ${geometry.height_mm.toFixed(1)} mm`,
      limit: `±${tolerances.dimTolMm.toFixed(2)} mm`,
      passed: errMm <= tolerances.dimTolMm,
    });
  }

  const allPassed = checks.every((c) => c.passed) && highCount === 0;
  const healthScore = Math.round(
    Math.max(
      0,
      Math.min(
        100,
        0.55 * uniformity.uniformity_pct +
          0.45 * Math.max(0, 100 - highCount * 22 - medCount * 9 - defects.length * 2.5)
      )
    )
  );

  return {
    engine,
    geometry,
    uniformity,
    defects,
    summary: {
      verdict: allPassed ? "PASS" : "FAIL",
      health_score: healthScore,
      total_defects: defects.length,
      high_severity: highCount,
      medium_severity: medCount,
      total_defect_px2: Number(totalDefectPx.toFixed(1)),
      total_defect_mm2: totalDefectMm2,
    },
    checks,
    timestamp: new Date().toISOString(),
  };
}

// ---------- LocalStorage Helpers ----------

const DEFAULT_BOUNDARY: Point2D[] = [
  { x: 55, y: 55, label: "P1" },
  { x: 305, y: 55, label: "P2" },
  { x: 305, y: 315, label: "P3" },
  { x: 55, y: 315, label: "P4" },
];

export function getStoredBoundary(): Point2D[] {
  if (typeof window === "undefined") return DEFAULT_BOUNDARY;
  try {
    const raw = localStorage.getItem("harmonix_boundary");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length === 4) return parsed;
    }
  } catch {
    // ignore
  }
  return DEFAULT_BOUNDARY;
}

export function getStoredCalibration(): ScaleCalibration {
  if (typeof window === "undefined") {
    return { presetId: "uncalibrated", calibrated: false, mmPerPx: null, refLabel: "Uncalibrated (px)" };
  }
  try {
    const raw = localStorage.getItem("harmonix_calibration");
    if (raw) {
      const parsed = JSON.parse(raw) as ScaleCalibration;
      if (parsed && typeof parsed.presetId === "string") return parsed;
    }
  } catch {
    // ignore
  }
  return { presetId: "uncalibrated", calibrated: false, mmPerPx: null, refLabel: "Uncalibrated (px)" };
}

export function getStoredTolerances(): InspectionTolerances {
  if (typeof window === "undefined") return DEFAULT_TOLERANCES;
  try {
    const raw = localStorage.getItem("harmonix_tolerances");
    if (raw) return { ...DEFAULT_TOLERANCES, ...JSON.parse(raw) };
  } catch {
    // ignore
  }
  return DEFAULT_TOLERANCES;
}

export function getStoredSurfaceProfile(): SurfaceProfile {
  if (typeof window === "undefined") return SURFACE_PROFILES.fr4;
  try {
    const id = localStorage.getItem("harmonix_surface_id") as SurfaceProfile["id"] | null;
    if (id && SURFACE_PROFILES[id]) return SURFACE_PROFILES[id];
  } catch {
    // ignore
  }
  return SURFACE_PROFILES.fr4;
}

export function hasStoredScan(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(localStorage.getItem("harmonix_boundary") || localStorage.getItem("harmonix_scan_thumb"));
}

export function getStoredInspectionResult(): VisualInspectionResult | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem("harmonix_inspection_result");
    if (raw) return JSON.parse(raw) as VisualInspectionResult;
  } catch {
    // ignore
  }
  return null;
}

// ---------- Contactless Eulerian Video Magnification (Zero-Tap Vibrometry) ----------

export interface EulerianVibrometryResult {
  validWorkpiece: boolean;
  steadyFraming: boolean;
  spatialContrast: number;
  globalShake: number;
  evmActivity: number;
  dominantOscHz: number;
  reason: string;
}

/**
 * Contactless Eulerian temporal intensity analysis over N downsampled grayscale frames
 * inside the locked quad. Normalizes per-frame exposure drift, rejects covered lenses /
 * featureless blank walls (`spatialContrast < 6`) and extreme camera shake (`globalShake > 16`),
 * and extracts the dominant temporal sub-pixel micro-oscillation frequency (Hz).
 */
export function analyzeEulerianFrameSequence(
  frames: Uint8Array[],
  width: number,
  height: number,
  fps: number = 25
): EulerianVibrometryResult {
  const nFrames = frames.length;
  const nPx = width * height;
  if (nFrames < 6 || nPx < 64) {
    return {
      validWorkpiece: false,
      steadyFraming: false,
      spatialContrast: 0,
      globalShake: 0,
      evmActivity: 0,
      dominantOscHz: 0,
      reason: "Insufficient camera frames captured inside quad.",
    };
  }

  // 1. Per-frame global mean (removes flicker / auto-exposure drift)
  const frameMeans = new Float64Array(nFrames);
  for (let t = 0; t < nFrames; t++) {
    let s = 0;
    const f = frames[t];
    for (let i = 0; i < nPx; i++) s += f[i];
    frameMeans[t] = s / nPx;
  }
  let targetMean = 0;
  for (let t = 0; t < nFrames; t++) targetMean += frameMeans[t];
  targetMean /= nFrames;

  // 2. Spatial contrast on middle frame
  const mid = frames[Math.floor(nFrames / 2)];
  const midMean = frameMeans[Math.floor(nFrames / 2)];
  let varSum = 0;
  for (let i = 0; i < nPx; i++) {
    const d = mid[i] - midMean;
    varSum += d * d;
  }
  const spatialContrast = Number(Math.sqrt(varSum / nPx).toFixed(2));
  if (spatialContrast < 6.0) {
    return {
      validWorkpiece: false,
      steadyFraming: true,
      spatialContrast,
      globalShake: 0,
      evmActivity: 0,
      dominantOscHz: 0,
      reason: "Featureless or blank surface (lens covered or empty wall) — place workpiece in frame.",
    };
  }

  // 3. Global consecutive frame difference (camera shake detector after exposure normalization)
  let shakeSum = 0;
  for (let t = 1; t < nFrames; t++) {
    const a = frames[t - 1];
    const b = frames[t];
    const da = targetMean - frameMeans[t - 1];
    const db = targetMean - frameMeans[t];
    let diff = 0;
    for (let i = 0; i < nPx; i += 2) {
      diff += Math.abs(b[i] + db - (a[i] + da));
    }
    shakeSum += diff / Math.ceil(nPx / 2);
  }
  const globalShake = Number((shakeSum / (nFrames - 1)).toFixed(2));
  const steadyFraming = globalShake <= 16.0;
  if (!steadyFraming) {
    return {
      validWorkpiece: true,
      steadyFraming: false,
      spatialContrast,
      globalShake,
      evmActivity: 0,
      dominantOscHz: 0,
      reason: `Excessive camera/object motion (Δ=${globalShake.toFixed(1)}) — hold steady for 1 second.`,
    };
  }

  // 4. 4x4 Eulerian spatial grid temporal signals -> RMS & DFT frequency
  const grid = 4;
  const cellW = Math.max(1, Math.floor(width / grid));
  const cellH = Math.max(1, Math.floor(height / grid));
  const numCells = grid * grid;
  const series = Array.from({ length: numCells }, () => new Float64Array(nFrames));

  for (let t = 0; t < nFrames; t++) {
    const f = frames[t];
    const offset = targetMean - frameMeans[t];
    for (let gy = 0; gy < grid; gy++) {
      for (let gx = 0; gx < grid; gx++) {
        let sum = 0;
        let cnt = 0;
        const y0 = gy * cellH;
        const y1 = Math.min(height, y0 + cellH);
        const x0 = gx * cellW;
        const x1 = Math.min(width, x0 + cellW);
        for (let y = y0; y < y1; y++) {
          const row = y * width;
          for (let x = x0; x < x1; x++) {
            sum += f[row + x] + offset;
            cnt++;
          }
        }
        series[gy * grid + gx][t] = cnt > 0 ? sum / cnt : targetMean;
      }
    }
  }

  let bestCell = 0;
  let maxCellVar = -1;
  let rmsSum = 0;
  for (let c = 0; c < numCells; c++) {
    const s = series[c];
    let m = 0;
    for (let t = 0; t < nFrames; t++) m += s[t];
    m /= nFrames;
    let v = 0;
    for (let t = 0; t < nFrames; t++) {
      const d = s[t] - m;
      v += d * d;
    }
    const rms = Math.sqrt(v / nFrames);
    rmsSum += rms;
    if (rms > maxCellVar) {
      maxCellVar = rms;
      bestCell = c;
    }
  }
  const evmActivity = Number((rmsSum / numCells).toFixed(2));

  // DFT on strongest spatial cell (k >= 1 up to Nyquist)
  const bestSig = series[bestCell];
  let meanBest = 0;
  for (let t = 0; t < nFrames; t++) meanBest += bestSig[t];
  meanBest /= nFrames;

  let bestK = 1;
  let bestMag = -1;
  const maxK = Math.max(1, Math.floor(nFrames / 2));
  for (let k = 1; k <= maxK; k++) {
    let re = 0;
    let im = 0;
    const angStep = (-2 * Math.PI * k) / nFrames;
    for (let t = 0; t < nFrames; t++) {
      const v = bestSig[t] - meanBest;
      re += v * Math.cos(angStep * t);
      im += v * Math.sin(angStep * t);
    }
    const mag = re * re + im * im;
    if (mag > bestMag) {
      bestMag = mag;
      bestK = k;
    }
  }
  const dominantOscHz = Number(((bestK * fps) / nFrames).toFixed(2));

  return {
    validWorkpiece: true,
    steadyFraming: true,
    spatialContrast,
    globalShake,
    evmActivity,
    dominantOscHz,
    reason: `Workpiece locked (contrast ${spatialContrast.toFixed(1)}, EVM Δ ${evmActivity.toFixed(2)} @ ${dominantOscHz} Hz).`,
  };
}
