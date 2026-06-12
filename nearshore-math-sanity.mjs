#!/usr/bin/env node
/**
 * Mirrors pure math from nearshore.js — run after editing formulas:
 *   node nearshore-math-sanity.mjs
 */

function deepWaterWavelengthFt(periodS) {
  return 5.12 * periodS * periodS;
}

function deepWaterWavelengthM(periodS) {
  return 1.56 * periodS * periodS;
}

const DEEP_WATER_DAMPENING_EXCESS_EXPONENT_SMALL = 1.6;
const DEEP_WATER_DAMPENING_EXCESS_EXPONENT_LARGE = 2.25;
const DEEP_WATER_DAMPENING_RATIO_CAP_REFERENCE_H0_FT = 14;
const DEEP_WATER_DAMPENING_EXCESS_RATIO_CAP =
  (DEEP_WATER_DAMPENING_RATIO_CAP_REFERENCE_H0_FT - 3) / 3;

function dampenedDeepWaterHeightFt(deepWaterH0Ft, periodS, slope) {
  const H0 = Number(deepWaterH0Ft);
  const T = Number(periodS);
  const m = Number(slope);
  if (
    !Number.isFinite(H0) ||
    H0 <= 0 ||
    !Number.isFinite(T) ||
    T <= 0 ||
    !Number.isFinite(m) ||
    m <= 0
  ) {
    return H0;
  }
  const excess = Math.max(H0 - 3, 0);
  const ratio = excess / 3;
  const powered =
    ratio <= 1
      ? ratio ** DEEP_WATER_DAMPENING_EXCESS_EXPONENT_SMALL
      : Math.min(ratio, DEEP_WATER_DAMPENING_EXCESS_RATIO_CAP) **
        DEEP_WATER_DAMPENING_EXCESS_EXPONENT_LARGE;
  const inner = powered * (T / 14) * m;
  const denom = Math.sqrt(1 + inner);
  if (!Number.isFinite(denom) || denom <= 0) return H0;
  return H0 / denom;
}

function refractionCoefficientFromBathymetry(waveAngleToBathymetryDeg, periodS) {
  const Lft = deepWaterWavelengthFt(periodS);
  const Lm = deepWaterWavelengthM(periodS);
  const kr =
    1 +
    0.5 *
      (Math.sin((waveAngleToBathymetryDeg * Math.PI) / 180) * (Lm / 2 / 50));
  return { Lft, Lm, kr };
}

function frictionalLossCoefficientFromInputs(beachSlope, periodS) {
  const raw = Math.sqrt(beachSlope / 0.015) * Math.sqrt(6 / periodS);
  return Math.min(1, raw);
}

function computeNearshoreBreaker({
  swellHeightFt,
  swellPeriodS,
  beachSlope,
  waveAngleToBathymetryDeg,
  refractionCoefficient,
  frictionalLossCoefficient,
}) {
  const TZ = swellHeightFt;
  const PD = swellPeriodS;

  const STEEP = (TZ / 3.1833) / (9.8 * PD ** 2);
  const E = Math.tan(beachSlope) / (Math.sqrt(2 * Math.PI) * Math.sqrt(STEEP));
  let SRATIO = 0.03 / STEEP;
  SRATIO = Math.log(SRATIO) / 4;

  if (SRATIO < 0) {
    SRATIO = 0;
  } else if (SRATIO > 1.3) {
    SRATIO = 1.3;
  }

  let FACTOR = 1 + SRATIO;
  const ZZZ = TZ;
  const PPP = PD;
  FACTOR = 1.1 + (PPP - 5) * 0.062;

  if (FACTOR < 1) {
    FACTOR = 1;
  }

  let AAA = waveAngleToBathymetryDeg - 1;
  let FACTOR2 = Math.sqrt(Math.cos((AAA * Math.PI) / 180));

  if (FACTOR2 > 1) {
    FACTOR2 = 1;
  }

  const DAMP = 1 - (0.3 * 0.01) / beachSlope;
  const HBREAKER =
    ZZZ *
    refractionCoefficient *
    FACTOR *
    FACTOR2 *
    DAMP *
    frictionalLossCoefficient;

  const { Lft, Lm, kr } = refractionCoefficientFromBathymetry(
    waveAngleToBathymetryDeg,
    swellPeriodS
  );
  const flcComputed = frictionalLossCoefficientFromInputs(beachSlope, swellPeriodS);

  let breakingWaveTypeMessage;
  if (E <= 0.4) {
    breakingWaveTypeMessage = "spilling";
  } else if (E > 0.4 && E <= 2) {
    breakingWaveTypeMessage = "plunging";
  } else {
    breakingWaveTypeMessage = "surging";
  }

  return {
    breakingWaveTypeMessage,
    approxBreakerHeightFt: HBREAKER,
    approxBreakerPeriodS: PPP,
    deepWaterWavelengthFt: Lft,
    refractionCoefficientKrComputed: kr,
    frictionalLossComputed: flcComputed,
    refractionCoefficientUsed: refractionCoefficient,
    frictionalLossUsed: frictionalLossCoefficient,
    _E: E,
    _FACTOR: FACTOR,
    _FACTOR2: FACTOR2,
    _DAMP: DAMP,
  };
}

function computeNearshoreZoneMetrics({ HbFt, periodS, slope }) {
  const A1 = Number(HbFt);
  const B1 = Number(periodS);
  const C1 = Number(slope);
  if (
    !Number.isFinite(A1) ||
    A1 <= 0 ||
    !Number.isFinite(B1) ||
    B1 <= 0 ||
    !Number.isFinite(C1) ||
    C1 <= 0
  ) {
    return null;
  }
  const L0ft = 5.12 * B1 * B1;
  const steep = A1 / L0ft;
  const denomLow = 0.85 + 0.25 * C1 + 0.6 * steep;
  const denomHigh = 0.7 + 0.15 * C1 + 0.4 * steep;
  if (denomLow <= 0 || denomHigh <= 0) return null;
  const depthLowFt = A1 / denomLow;
  const depthHighFt = A1 / denomHigh;
  const surfZoneWidthFt = (6 * A1) / C1;
  const maxVlsLocationFt = 0.4 * surfZoneWidthFt;
  return { depthLowFt, depthHighFt, surfZoneWidthFt, maxVlsLocationFt };
}

const ALONGSHORE_DRIFT_MAX_KNOTS = 10;

function computeAlongshoreDriftKnots({ HbFt, periodS, slope, thetaDeg }) {
  const Hb = Number(HbFt);
  const HbM = Hb * 0.3048;
  const T = Number(periodS);
  const m = Number(slope);
  const th = Number(thetaDeg);
  if (
    !Number.isFinite(Hb) ||
    Hb <= 0 ||
    !Number.isFinite(T) ||
    T <= 0 ||
    !Number.isFinite(m) ||
    m <= 0 ||
    !Number.isFinite(th)
  ) {
    return null;
  }
  const knots =
    0.07 *
    (Math.pow(HbM, 2.5) / (T * m)) *
    Math.sin((2 * th * Math.PI) / 180) *
    1.94;
  return Math.min(knots, ALONGSHORE_DRIFT_MAX_KNOTS);
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function approxEq(a, b, eps = 1e-9) {
  return Math.abs(a - b) <= eps;
}

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`  OK  ${name}`);
  } catch (e) {
    failures++;
    console.error(`  FAIL ${name}: ${e.message}`);
  }
}

console.log("nearshore math sanity checks\n");

check("dampening: H0<=3 unchanged", () => {
  for (const h of [1, 2, 3]) {
    const d = dampenedDeepWaterHeightFt(h, 14, 0.05);
    assert(approxEq(d, h), `H0=${h} expected ${h}, got ${d}`);
  }
});

check("dampening: closed form H0=6,T=14,m=0.05", () => {
  const d = dampenedDeepWaterHeightFt(6, 14, 0.05);
  const expected = 6 / Math.sqrt(1 + 1 * (14 / 14) * 0.05);
  assert(approxEq(d, expected, 1e-6), `got ${d} expected ${expected}`);
});

check("dampening: always <= H0", () => {
  for (const h0 of [2, 5, 12, 25, 45]) {
    for (const T of [6, 12, 18]) {
      for (const m of [0.01, 0.05, 0.1]) {
        const d = dampenedDeepWaterHeightFt(h0, T, m);
        assert(d <= h0 * (1 + 1e-12), `damped ${d} > H0 ${h0}`);
        assert(d > 0, "positive");
      }
    }
  }
});

check("pipeline: typical surf inputs finite & positive", () => {
  const slope = 0.045;
  const T = 11;
  const angle = 18;
  const { kr } = refractionCoefficientFromBathymetry(angle, T);
  const flc = frictionalLossCoefficientFromInputs(slope, T);
  const H0 = 5;
  const Hp = dampenedDeepWaterHeightFt(H0, T, slope);
  const out = computeNearshoreBreaker({
    swellHeightFt: Hp,
    swellPeriodS: T,
    beachSlope: slope,
    waveAngleToBathymetryDeg: angle,
    refractionCoefficient: kr,
    frictionalLossCoefficient: flc,
  });
  assert(Number.isFinite(out.approxBreakerHeightFt), "Hb finite");
  assert(out.approxBreakerHeightFt > 0 && out.approxBreakerHeightFt < 200, `Hb ${out.approxBreakerHeightFt}`);
  assert(kr >= 1 && kr < 3, `kr ${kr}`);
  assert(flc > 0 && flc <= 1, `flc ${flc}`);
});

check("pipeline: extreme swell still finite (no blow-up)", () => {
  const slope = 0.06;
  const T = 16;
  const angle = 25;
  const { kr } = refractionCoefficientFromBathymetry(angle, T);
  const flc = frictionalLossCoefficientFromInputs(slope, T);
  const H0 = 55;
  const Hp = dampenedDeepWaterHeightFt(H0, T, slope);
  assert(Hp < H0, "large wave should damp");
  const out = computeNearshoreBreaker({
    swellHeightFt: Hp,
    swellPeriodS: T,
    beachSlope: slope,
    waveAngleToBathymetryDeg: angle,
    refractionCoefficient: kr,
    frictionalLossCoefficient: flc,
  });
  assert(Number.isFinite(out.approxBreakerHeightFt), "Hb finite");
  assert(out.approxBreakerHeightFt < 500, `Hb suspiciously huge: ${out.approxBreakerHeightFt}`);
});

check("zone metrics: depths positive & ordered", () => {
  const z = computeNearshoreZoneMetrics({
    HbFt: 8,
    periodS: 10,
    slope: 0.04,
  });
  assert(z.depthLowFt > 0 && z.depthHighFt > 0, "depths");
  assert(z.depthHighFt >= z.depthLowFt * 0.99, "high >= low");
});

check("alongshore: original formula spot check", () => {
  const Hb = 10;
  const periodS = 12;
  const beachSlope = 0.05;
  const th = 15;
  const HbM = Hb * 0.3048;
  const expected =
    0.07 *
    (Math.pow(HbM, 2.5) / (periodS * beachSlope)) *
    Math.sin((2 * th * Math.PI) / 180) *
    1.94;
  const v = computeAlongshoreDriftKnots({
    HbFt: Hb,
    periodS,
    slope: beachSlope,
    thetaDeg: th,
  });
  assert(approxEq(v, expected, 1e-6), `got ${v} expected ${expected}`);
});

check("alongshore: finite & non-negative", () => {
  const v = computeAlongshoreDriftKnots({
    HbFt: 4,
    periodS: 10,
    slope: 0.02,
    thetaDeg: 20,
  });
  assert(v != null && Number.isFinite(v) && v >= 0, `${v}`);
});

check("alongshore: display capped at 10 knots when raw exceeds 10", () => {
  const v = computeAlongshoreDriftKnots({
    HbFt: 30,
    periodS: 14,
    slope: 0.05,
    thetaDeg: 25,
  });
  assert(v === 10, `expected cap 10, got ${v}`);
});

check("DAMP legacy factor in valid slope range (0.01–0.1)", () => {
  for (const m of [0.01, 0.05, 0.1]) {
    const DAMP = 1 - (0.3 * 0.01) / m;
    assert(DAMP > 0 && DAMP <= 1, `DAMP ${DAMP} for slope ${m}`);
  }
});

// Scenario table for manual inspection
console.log("\nSample scenarios (primary path):\n");
const scenarios = [
  { label: "small", H0: 3, T: 8, slope: 0.03, angle: 10, breakingAngle: 10 },
  { label: "medium", H0: 6, T: 11, slope: 0.045, angle: 15, breakingAngle: 15 },
  { label: "large", H0: 15, T: 14, slope: 0.05, angle: 22, breakingAngle: 22 },
  { label: "XL", H0: 35, T: 17, slope: 0.06, angle: 28, breakingAngle: 28 },
];

for (const s of scenarios) {
  const { kr } = refractionCoefficientFromBathymetry(s.angle, s.T);
  const flc = frictionalLossCoefficientFromInputs(s.slope, s.T);
  const Hp = dampenedDeepWaterHeightFt(s.H0, s.T, s.slope);
  const out = computeNearshoreBreaker({
    swellHeightFt: Hp,
    swellPeriodS: s.T,
    beachSlope: s.slope,
    waveAngleToBathymetryDeg: s.angle,
    refractionCoefficient: kr,
    frictionalLossCoefficient: flc,
  });
  const drift = computeAlongshoreDriftKnots({
    HbFt: out.approxBreakerHeightFt,
    periodS: s.T,
    slope: s.slope,
    thetaDeg: s.breakingAngle,
  });
  const zm = computeNearshoreZoneMetrics({
    HbFt: out.approxBreakerHeightFt,
    periodS: s.T,
    slope: s.slope,
  });
  console.log(
    `  ${s.label.padEnd(8)} H0=${s.H0}′ T=${s.T}s → H0′=${Hp.toFixed(2)}′  Hb≈${out.approxBreakerHeightFt.toFixed(2)}′  drift≤${drift?.toFixed(2)}kn  depth≈${zm ? `${zm.depthLowFt.toFixed(1)}–${zm.depthHighFt.toFixed(1)} ft` : "—"}`
  );
}

if (failures) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll checks passed.");
