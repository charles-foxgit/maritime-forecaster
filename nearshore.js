/**
 * Nearshore breaker calculations — core from swellcalc step3 + breakercalc refinements.
 *
 * ## Units (inputs & primary chain)
 * - Swell / breaker heights: **feet** (`TZ`, `HBREAKER`, damped H₀, zone metrics `HbFt`).
 * - Period: **seconds**.
 * - Beach slope: **dimensionless** (rise/run decimal, e.g. 0.05).
 * - Angles: **degrees** in trig.
 *
 * ## Where meters appear on purpose (not mixed by mistake)
 * - **K_r**: The `(L/2)/50` term uses deep-water **λ in meters**: `L_m = 1.56·T²`. The UI also
 *   shows `L_ft = 5.12·T²` for reference; **Kr math uses L_m only** so the 50 m scale matches
 *   swellcalc/breakercalc (using L_ft here would inflate K_r).
 * - **Alongshore drift**: Legacy empirical term uses breaker height as **`Hb_m = Hb_ft × 0.3048`**
 *   inside `Hb_m^2.5` only; period and slope stay as elsewhere. Same as original Spectral drift.
 *
 * Legacy STEEP / `TZ/3.28` factors follow swellcalc (heights in ft throughout that chain).
 *
 * Frictional loss (breakercalc.js): min(1, √(m/0.015)·√(6/T)), m = beach slope.
 */

/** Display nearshore numbers to at most one decimal place (tenths), e.g. 2.46 → 2.5 */
function fmtTenths(n) {
  if (n == null || !Number.isFinite(n)) return "—";
  return (Math.round(n * 10) / 10).toFixed(1);
}

/**
 * Significant surf height Hs → "low–high ft Oc occasional" (rounded whole feet).
 * Low = 0.6 Hs, high = Hs, occasional = 1.33 Hs (e.g. 5 ft Hs → 3–5 ft Oc 7).
 */
function formatSurfHeightRangeFt(sigSurfHeightFt) {
  const Hs = sigSurfHeightFt;
  if (!Number.isFinite(Hs) || Hs <= 0) return "—";
  const low = Math.round(0.6 * Hs);
  const high = Math.round(Hs);
  const oc = Math.round(1.33 * Hs);
  return `${low}–${high} ft Oc ${oc}`;
}

/**
 * Nearshore depth/zone predictors (per supplied spreadsheet formula).
 *
 * Inputs (Excel mapping):
 * - A1: Hb (surf height, ft)
 * - B1: Period (s)
 * - C1: Beach slope
 */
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

function deepWaterWavelengthFt(periodS) {
  return 5.12 * periodS * periodS;
}

function deepWaterWavelengthM(periodS) {
  return 1.56 * periodS * periodS;
}

/**
 * Modifies deep-water swell height before shoaling so large seas are less extreme.
 * H0' = H0 / sqrt(1 + ((max(H0-3,0)/3) raised to p) * (T/14) * Slope)
 *
 * For (H0-3)/3 ≤ 1 (H0 ≤ 6 ft), use DEEP_WATER_DAMPENING_EXCESS_EXPONENT_SMALL on ratio (below 3 so
 * dampening ramps faster between ~3–5 ft than ratio³ alone). Still 1 when ratio = 1 (H0 = 6 ft).
 * Above ratio 1, use DEEP_WATER_DAMPENING_EXCESS_EXPONENT_LARGE with ratio cap.
 * For ratio used in that power only, values above the cap ((reference H0 − 3) / 3) are clipped.
 * A lower reference leaves more deep-water height on XL swell (e.g. ~35 ft); a higher reference
 * damps harder.
 *
 * @param {number} deepWaterH0Ft deep-water swell height (ft)
 * @param {number} periodS period (s)
 * @param {number} slope beach slope (decimal)
 */
/** Applied to ratio when ratio ≤ 1 (H0 ≤ 6 ft); < 3 strengthens dampening for 3–5 ft vs cubed */
const DEEP_WATER_DAMPENING_EXCESS_EXPONENT_SMALL = 1.6;
const DEEP_WATER_DAMPENING_EXCESS_EXPONENT_LARGE = 2.25;
/** Reference H0 (ft); ratio cap = (this − 3) / 3 — 14 → cap 11/3 ≈ 3.67 */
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

/**
 * @returns {{ Lft: number, Lm: number, kr: number }}
 */
function refractionCoefficientFromBathymetry(waveAngleToBathymetryDeg, periodS) {
  const Lft = deepWaterWavelengthFt(periodS);
  const Lm = deepWaterWavelengthM(periodS); // meters — required for L/2/50 term
  const kr =
    1 +
    0.5 *
      (Math.sin((waveAngleToBathymetryDeg * Math.PI) / 180) * (Lm / 2 / 50));
  return { Lft, Lm, kr };
}

/**
 * breakercalc.js: flc = min(1, sqrt(beachSlope/0.015) * sqrt(6/T))
 */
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

  // TZ in ft (swellcalc step3); STEEP is legacy dimensionless steepness input to E / SRATIO.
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

  const WH = (TZ / 3.28) * refractionCoefficient;
  const WP = PD;
  const BB2 = (5 * HBREAKER) / 3;

  let breakingWaveTypeMessage;
  if (E <= 0.4) {
    breakingWaveTypeMessage = "Breaking wave type should be spilling";
  } else if (E > 0.4 && E <= 2) {
    breakingWaveTypeMessage = "Breaking wave type should be plunging";
  } else {
    breakingWaveTypeMessage = "Breaking wave type should be surging/collapsing";
  }

  const { Lft, Lm, kr } = refractionCoefficientFromBathymetry(
    waveAngleToBathymetryDeg,
    swellPeriodS
  );
  const flcComputed = frictionalLossCoefficientFromInputs(beachSlope, swellPeriodS);

  return {
    breakingWaveTypeMessage,
    approxBreakerHeightFt: HBREAKER,
    approxBreakerPeriodS: PPP,
    breakerHeight53RuleFt: BB2,
    deepWaterWavelengthFt: Lft,
    deepWaterWavelengthM: Lm,
    refractionCoefficientKrComputed: kr,
    frictionalLossComputed: flcComputed,
    refractionCoefficientUsed: refractionCoefficient,
    frictionalLossUsed: frictionalLossCoefficient,
  };
}

function parseOptionalFloat(value) {
  const s = String(value ?? "").trim();
  if (s === "") return null;
  const v = parseFloat(s);
  return Number.isNaN(v) ? null : v;
}

function readNearshoreInputs() {
  const swellHeightFt = parseFloat(document.getElementById("ns-swell-height")?.value ?? "");
  const swellPeriodS = parseFloat(document.getElementById("ns-swell-period")?.value ?? "");
  const secondarySwellHeightFt = parseOptionalFloat(
    document.getElementById("ns-secondary-swell-height")?.value
  );
  const secondarySwellPeriodS = parseOptionalFloat(
    document.getElementById("ns-secondary-swell-period")?.value
  );
  const beachSlope = parseFloat(document.getElementById("ns-beach-slope")?.value ?? "");
  const waveAngleToBathymetryDeg = parseInt(
    document.getElementById("ns-bathymetry-angle")?.value ?? "",
    10
  );
  const breakingAngleDeg = parseOptionalFloat(
    document.getElementById("ns-breaking-angle")?.value
  );
  const secondaryBreakingAngleDeg = parseOptionalFloat(
    document.getElementById("ns-secondary-breaking-angle")?.value
  );
  const driftSource =
    (document.getElementById("ns-drift-source")?.value ?? "primary") === "secondary"
      ? "secondary"
      : "primary";
  const krOverride = parseOptionalFloat(document.getElementById("ns-kr-override")?.value);
  const flcOverride = parseOptionalFloat(document.getElementById("ns-flc-override")?.value);

  let angle = waveAngleToBathymetryDeg;
  if (Number.isNaN(angle)) angle = 0;

  return {
    swellHeightFt,
    swellPeriodS,
    secondarySwellHeightFt,
    secondarySwellPeriodS,
    beachSlope,
    waveAngleToBathymetryDeg: angle,
    breakingAngleDeg,
    secondaryBreakingAngleDeg,
    driftSource,
    krOverride,
    flcOverride,
  };
}

function validateNearshoreInputs(p) {
  if (Number.isNaN(p.swellHeightFt) || p.swellHeightFt <= 0) {
    return "Swell height must be a positive number (feet).";
  }
  if (Number.isNaN(p.swellPeriodS) || p.swellPeriodS <= 0) {
    return "Swell period must be a positive number (seconds).";
  }
  if (p.secondarySwellHeightFt != null && p.secondarySwellHeightFt <= 0) {
    return "Secondary swell height must be a positive number (feet) or blank.";
  }
  if (p.secondarySwellPeriodS != null && p.secondarySwellPeriodS <= 0) {
    return "Secondary swell period must be a positive number (seconds) or blank.";
  }
  if (
    (p.secondarySwellHeightFt == null) !== (p.secondarySwellPeriodS == null)
  ) {
    return "Secondary swell requires both height and period (or leave both blank).";
  }
  if (Number.isNaN(p.beachSlope) || p.beachSlope < 0.01 || p.beachSlope > 0.1) {
    return "Beach slope must be between 0.01 and 0.1.";
  }
  if (p.waveAngleToBathymetryDeg < 0 || p.waveAngleToBathymetryDeg > 40) {
    return "Wave angle to bathymetry must be an integer between 0 and 40 (degrees).";
  }
  if (p.breakingAngleDeg != null && (p.breakingAngleDeg < 0 || p.breakingAngleDeg > 90)) {
    return "Breaking angle must be between 0 and 90 degrees.";
  }
  if (
    p.secondaryBreakingAngleDeg != null &&
    (p.secondaryBreakingAngleDeg < 0 || p.secondaryBreakingAngleDeg > 90)
  ) {
    return "Secondary breaking angle must be between 0 and 90 degrees.";
  }

  if (p.krOverride != null && (!Number.isFinite(p.krOverride) || p.krOverride <= 0)) {
    return "Refraction K_r override must be a positive number or blank.";
  }

  const flcComputed = frictionalLossCoefficientFromInputs(p.beachSlope, p.swellPeriodS);
  const flcEffective = p.flcOverride != null ? p.flcOverride : flcComputed;
  if (
    Number.isNaN(flcEffective) ||
    flcEffective <= 0 ||
    flcEffective > 1
  ) {
    return "Frictional loss must be between 0 and 1 (computed or override).";
  }

  return null;
}

function updateNearshoreIntermediate() {
  const period = parseFloat(document.getElementById("ns-swell-period")?.value ?? "");
  const angleRaw = document.getElementById("ns-bathymetry-angle")?.value ?? "";
  const angle = parseInt(angleRaw, 10);
  const slope = parseFloat(document.getElementById("ns-beach-slope")?.value ?? "");

  const elL = document.getElementById("ns-deep-water-L");
  const elLm = document.getElementById("ns-deep-water-Lm");
  const elKr = document.getElementById("ns-refraction-kr");
  const elFlc = document.getElementById("ns-frictional-computed");
  if (!elL || !elKr || !elFlc) return;

  if (
    Number.isNaN(period) ||
    period <= 0 ||
    angleRaw === "" ||
    Number.isNaN(angle) ||
    angle < 0 ||
    angle > 40
  ) {
    elL.textContent = "—";
    if (elLm) elLm.textContent = "";
    elKr.textContent = "—";
    elFlc.textContent = "—";
    return;
  }

  const { Lft, Lm, kr } = refractionCoefficientFromBathymetry(angle, period);
  elL.textContent = fmtTenths(Lft);
  if (elLm) elLm.textContent = ` (${fmtTenths(Lm)} m)`;
  elKr.textContent = fmtTenths(kr);

  if (!Number.isNaN(slope) && slope >= 0.01 && slope <= 0.1) {
    const flc = frictionalLossCoefficientFromInputs(slope, period);
    elFlc.textContent = fmtTenths(flc);
  } else {
    elFlc.textContent = "—";
  }
}

function renderNearshoreOutputs(o, alongshoreDriftKnots, p) {
  const setText = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  const fmtYd = (ft) => `${Math.round(ft / 3)} yd`;
  setText("ns-deep-water-L", fmtTenths(o.deepWaterWavelengthFt));
  const elLm = document.getElementById("ns-deep-water-Lm");
  if (elLm) elLm.textContent = ` (${fmtTenths(o.deepWaterWavelengthM)} m)`;
  setText("ns-refraction-kr", fmtTenths(o.refractionCoefficientKrComputed));
  setText("ns-frictional-computed", fmtTenths(o.frictionalLossComputed));
  setText("ns-kr-used", fmtTenths(o.refractionCoefficientUsed));
  setText("ns-flc-used", fmtTenths(o.frictionalLossUsed));
  setText("ns-breaking-type-primary", o.breakingWaveTypeMessage);
  setText("ns-approx-breaker-height", formatSurfHeightRangeFt(o.approxBreakerHeightFt));

  const primaryMetrics = computeNearshoreZoneMetrics({
    HbFt: o?.approxBreakerHeightFt,
    periodS: o?.approxBreakerPeriodS,
    slope: p?.beachSlope,
  });
  setText(
    "ns-breaking-depth-range-primary",
    primaryMetrics
      ? `${fmtTenths(primaryMetrics.depthLowFt)}–${fmtTenths(primaryMetrics.depthHighFt)} ft`
      : "—"
  );
  setText(
    "ns-surf-zone-width-primary",
    primaryMetrics ? fmtYd(primaryMetrics.surfZoneWidthFt) : "—"
  );
  setText(
    "ns-max-vls-location-primary",
    primaryMetrics ? `${fmtYd(primaryMetrics.maxVlsLocationFt)} offshore` : "—"
  );
  setText(
    "ns-alongshore-drift",
    alongshoreDriftKnots != null && Number.isFinite(alongshoreDriftKnots)
      ? `${fmtTenths(alongshoreDriftKnots)} knots`
      : "—"
  );

  const lab = document.getElementById("ns-alongshore-drift-label");
  if (lab) {
    const src = p?.driftSource === "secondary" ? "Secondary" : "Primary";
    lab.textContent = `Alongshore Drift (${src})`;
  }
}

function renderSecondaryNearshoreOutputs(
  { secondarySigSurfHeightFt, combinedSigSurfHeightFt, secondaryBreakingTypeMessage },
  p
) {
  const setText = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  const fmtYd = (ft) => `${Math.round(ft / 3)} yd`;
  setText(
    "ns-secondary-surf-height-range",
    secondarySigSurfHeightFt != null
      ? formatSurfHeightRangeFt(secondarySigSurfHeightFt)
      : "—"
  );
  setText(
    "ns-periodic-combined-surf-height",
    combinedSigSurfHeightFt != null ? `${fmtTenths(combinedSigSurfHeightFt)} ft` : "—"
  );

  setText(
    "ns-breaking-type-secondary",
    secondaryBreakingTypeMessage != null ? secondaryBreakingTypeMessage : "—"
  );

  const secondaryPeriodS =
    p?.secondarySwellHeightFt != null && p?.secondarySwellPeriodS != null
      ? p.secondarySwellPeriodS
      : null;

  const secondaryMetrics =
    secondarySigSurfHeightFt != null && secondaryPeriodS != null
      ? computeNearshoreZoneMetrics({
          HbFt: secondarySigSurfHeightFt,
          periodS: secondaryPeriodS,
          slope: p.beachSlope,
        })
      : null;

  setText(
    "ns-breaking-depth-range-secondary",
    secondaryMetrics
      ? `${fmtTenths(secondaryMetrics.depthLowFt)}–${fmtTenths(secondaryMetrics.depthHighFt)} ft`
      : "—"
  );
  setText(
    "ns-surf-zone-width-secondary",
    secondaryMetrics ? fmtYd(secondaryMetrics.surfZoneWidthFt) : "—"
  );
  setText(
    "ns-max-vls-location-secondary",
    secondaryMetrics ? `${fmtYd(secondaryMetrics.maxVlsLocationFt)} offshore` : "—"
  );
}

function clearNearshoreOutputs() {
  const ids = [
    "ns-breaking-type-primary",
    "ns-breaking-type-secondary",
    "ns-approx-breaker-height",
    "ns-alongshore-drift",
    "ns-kr-used",
    "ns-flc-used",
    "ns-secondary-surf-height-range",
    "ns-periodic-combined-surf-height",
    "ns-breaking-depth-range-primary",
    "ns-surf-zone-width-primary",
    "ns-max-vls-location-primary",
    "ns-breaking-depth-range-secondary",
    "ns-surf-zone-width-secondary",
    "ns-max-vls-location-secondary",
  ];
  for (const id of ids) {
    const el = document.getElementById(id);
    if (el) el.textContent = "—";
  }
  const lab = document.getElementById("ns-alongshore-drift-label");
  if (lab) lab.textContent = "Alongshore Drift";
  updateNearshoreIntermediate();
}

/** Display cap (knots), same as breakercalc / swellcalc longshore output */
const ALONGSHORE_DRIFT_MAX_KNOTS = 10;

/**
 * Alongshore drift (knots) — original Spectral nearshore formulation (uses breaker height Hb,
 * period T, slope m, breaking angle θ only). Result capped for display like legacy tools.
 *
 * Hb_ft → Hb_m only for the H^2.5 factor (empirical); T (s) and m (–) unchanged.
 */
function computeAlongshoreDriftKnots({ HbFt, periodS, slope, thetaDeg }) {
  const Hb = Number(HbFt);
  const HbM = Hb * 0.3048; // breaker height in meters for legacy exponent only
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

function initNearshoreSection() {
  const btn = document.getElementById("ns-calculate");
  const err = document.getElementById("ns-error");
  if (!btn) return;

  const periodEl = document.getElementById("ns-swell-period");
  const angleEl = document.getElementById("ns-bathymetry-angle");
  const slopeEl = document.getElementById("ns-beach-slope");
  for (const el of [periodEl, angleEl, slopeEl]) {
    el?.addEventListener("input", updateNearshoreIntermediate);
    el?.addEventListener("change", updateNearshoreIntermediate);
  }
  updateNearshoreIntermediate();

  btn.addEventListener("click", () => {
    if (err) {
      err.textContent = "";
      err.classList.add("hidden");
    }
    const p = readNearshoreInputs();
    const validationError = validateNearshoreInputs(p);
    if (validationError) {
      if (err) {
        err.textContent = validationError;
        err.classList.remove("hidden");
      }
      clearNearshoreOutputs();
      return;
    }

    const { kr } = refractionCoefficientFromBathymetry(
      p.waveAngleToBathymetryDeg,
      p.swellPeriodS
    );
    const flcComputed = frictionalLossCoefficientFromInputs(p.beachSlope, p.swellPeriodS);
    const krUsed = p.krOverride != null ? p.krOverride : kr;
    const flcUsed = p.flcOverride != null ? p.flcOverride : flcComputed;

    const primaryH0Damped = dampenedDeepWaterHeightFt(
      p.swellHeightFt,
      p.swellPeriodS,
      p.beachSlope
    );

    const out = computeNearshoreBreaker({
      swellHeightFt: primaryH0Damped,
      swellPeriodS: p.swellPeriodS,
      beachSlope: p.beachSlope,
      waveAngleToBathymetryDeg: p.waveAngleToBathymetryDeg,
      refractionCoefficient: krUsed,
      frictionalLossCoefficient: flcUsed,
    });
    let secondarySigSurfHeightFt = null;
    let combinedSigSurfHeightFt = null;
    let out2 = null;

    if (p.secondarySwellHeightFt != null && p.secondarySwellPeriodS != null) {
      const { kr: kr2 } = refractionCoefficientFromBathymetry(
        p.waveAngleToBathymetryDeg,
        p.secondarySwellPeriodS
      );
      const flcComputed2 = frictionalLossCoefficientFromInputs(p.beachSlope, p.secondarySwellPeriodS);
      const krUsed2 = p.krOverride != null ? p.krOverride : kr2;
      const flcUsed2 = p.flcOverride != null ? p.flcOverride : flcComputed2;
      const secondaryH0Damped = dampenedDeepWaterHeightFt(
        p.secondarySwellHeightFt,
        p.secondarySwellPeriodS,
        p.beachSlope
      );
      out2 = computeNearshoreBreaker({
        swellHeightFt: secondaryH0Damped,
        swellPeriodS: p.secondarySwellPeriodS,
        beachSlope: p.beachSlope,
        waveAngleToBathymetryDeg: p.waveAngleToBathymetryDeg,
        refractionCoefficient: krUsed2,
        frictionalLossCoefficient: flcUsed2,
      });

      secondarySigSurfHeightFt = out2?.approxBreakerHeightFt ?? null;
      if (
        out?.approxBreakerHeightFt != null &&
        secondarySigSurfHeightFt != null &&
        Number.isFinite(out.approxBreakerHeightFt) &&
        Number.isFinite(secondarySigSurfHeightFt)
      ) {
        combinedSigSurfHeightFt = Math.sqrt(
          out.approxBreakerHeightFt ** 2 + secondarySigSurfHeightFt ** 2
        );
      }
    }

    let alongshoreDriftKnots = null;
    if (p.driftSource === "primary") {
      alongshoreDriftKnots =
        p.breakingAngleDeg != null && out?.approxBreakerHeightFt != null
          ? computeAlongshoreDriftKnots({
              HbFt: out.approxBreakerHeightFt,
              periodS: p.swellPeriodS,
              slope: p.beachSlope,
              thetaDeg: p.breakingAngleDeg,
            })
          : null;
    } else {
      alongshoreDriftKnots =
        out2 &&
        p.secondaryBreakingAngleDeg != null &&
        out2.approxBreakerHeightFt != null
          ? computeAlongshoreDriftKnots({
              HbFt: out2.approxBreakerHeightFt,
              periodS: p.secondarySwellPeriodS,
              slope: p.beachSlope,
              thetaDeg: p.secondaryBreakingAngleDeg,
            })
          : null;
    }

    renderNearshoreOutputs(out, alongshoreDriftKnots, p);
    renderSecondaryNearshoreOutputs(
      {
        secondarySigSurfHeightFt,
        combinedSigSurfHeightFt,
        secondaryBreakingTypeMessage: out2?.breakingWaveTypeMessage ?? null,
      },
      p
    );
  });
}

document.addEventListener("DOMContentLoaded", initNearshoreSection);
