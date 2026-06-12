/**
 * Hurricane wave forecast — port of `HUR04.BAS` (subset: wave stats only), right-front only.
 *
 * The hurricane swell block calls the same global spectral engine (`runSwellModel` in
 * `swell-engine.js`) with its own lat/lon fetch geometry; it does not read or write the spectral form.
 *
 * Notes on the port:
 * - Uses the same “effective wind” weighting derived from 34/50/64 kt radii + RMAX/Vmax.
 * - Computes right-front (K=1) duration/fetch from translation speed per BAS logic.
 * - Outputs: Hs, Ps, unlimited-duration Hs, mean, H1/10, Hmax, and Hs range for wind uncertainty.
 */

(function () {
  /** Last successful right-front stats (used for spectral seeding). */
  const lastQuad = { rf: null };
  let hurSpecHsChart = null;

  /** Matches spectral `app.js` swell height chart accent. */
  const HUR_SPEC_CHART_COLOR = "#3d9eff";

  /** Last successful hurricane spectral run (for chart timezone & table band toggle). */
  let lastHurSwellPayload = null;
  let hurSwellTableBandsVisible = false;
  const HUR_SPEC_BAND_HEAD = "22+ 22–18 18–16 16–14 14–12 12–10 10–8 8–6 6–4".split(" ");
  /** Convert meters → feet for Limiting Dynamic Height display. */
  const METERS_TO_FEET = 3.28084;

  function parseOptionalFloat(value) {
    const s = String(value ?? "").trim();
    if (s === "") return null;
    const v = parseFloat(s);
    return Number.isNaN(v) ? null : v;
  }

  function fmt1(n) {
    if (n == null || !Number.isFinite(n)) return "—";
    return (Math.round(n * 10) / 10).toFixed(1);
  }

  function setText(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  }

  function clearOutputs() {
    for (const id of [
      "hur-rf-hs",
      "hur-rf-ps",
      "hur-rf-hs-unlim",
      "hur-rf-mean",
      "hur-rf-h10",
      "hur-rf-hmax",
      "hur-rf-range",
      "hur-dynamic-resonant-period",
      "hur-dynamic-limit-height",
    ]) {
      setText(id, "—");
    }
    lastQuad.rf = null;
    lastHurSwellPayload = null;
    hurSwellTableBandsVisible = false;
    const swellHead = document.getElementById("hur-swell-table-head");
    if (swellHead) swellHead.replaceChildren();
    const swellBody = document.getElementById("hur-swell-table-body");
    if (swellBody) swellBody.replaceChildren();
    const bandToggle = document.getElementById("hur-swell-toggle-bands");
    if (bandToggle) {
      bandToggle.textContent = "Show nine period-band columns";
      bandToggle.setAttribute("aria-expanded", "false");
    }
    const toggleRow = document.getElementById("hur-swell-table-toggle-row");
    if (toggleRow) toggleRow.classList.add("hidden");
    const tzSel = document.getElementById("hur-swell-chart-timezone");
    if (tzSel) tzSel.value = "utc";
    destroyHurSpecCharts();
    setHurSpecChartWrapVisible("hur-swell-chart-hs-wrap", false);
    const serr = document.getElementById("hur-swell-error");
    if (serr) {
      serr.textContent = "";
      serr.classList.add("hidden");
    }
    const sum = document.getElementById("hur-swell-summary");
    if (sum) {
      sum.textContent = "";
      sum.classList.add("hidden");
    }
    const hSea = document.getElementById("hur-swell-fetch-hs");
    const pSea = document.getElementById("hur-swell-fetch-ps");
    if (hSea) hSea.value = "";
    if (pSea) pSea.value = "";
  }

  function validateInputs(p) {
    if (!Number.isFinite(p.r34) || p.r34 <= 0 || p.r34 > 800) {
      return "Radius of 34 kt winds must be between 1 and 800 nautical miles.";
    }
    if (!Number.isFinite(p.r50) || p.r50 < 0 || p.r50 > 400) {
      return "Radius of 50 kt winds must be between 0 and 400 nautical miles.";
    }
    if (!Number.isFinite(p.r64) || p.r64 < 0 || p.r64 > 150) {
      return "Radius of 64 kt winds must be between 0 and 150 nautical miles.";
    }
    if (!Number.isFinite(p.vmax) || p.vmax <= 0 || p.vmax > 250) {
      return "Max sustained winds must be a positive number (knots).";
    }
    if (!Number.isFinite(p.rmax) || p.rmax <= 0 || p.rmax > 300) {
      return "Radius of maximum winds must be a positive number (nautical miles).";
    }
    if (!Number.isFinite(p.speed) || p.speed < 0 || p.speed > 40) {
      return "Translation speed must be between 0 and 40 knots.";
    }
    if (!Number.isFinite(p.duration) || p.duration <= 0) {
      return "Duration must be a positive number (hours).";
    }
    if (p.uncertainty != null && (!Number.isFinite(p.uncertainty) || p.uncertainty < 0)) {
      return "Wind uncertainty must be blank or a non-negative number (knots).";
    }
    return null;
  }

  function hurFetchFromRadius(r, factor) {
    // BAS: factor * sqrt(r^2 + r^2) = factor * r * sqrt(2)
    return factor * Math.sqrt(r * r + r * r);
  }

  function effectiveWindKnots({ tff, fff, sf, rrmax, vmax }) {
    // BAS weights are ratios to TFF
    const w1 = 1;
    const w2 = fff / tff;
    const w3 = sf / tff;
    const w4 = rrmax / tff;
    return (w1 * 42 + w2 * 57 + w3 * 65 + w4 * vmax) / (w1 + w2 + w3 + w4);
  }

  /** BAS right-front only: duration DR(1) and geometric fetch FETR(1). */
  function rightFrontDurationAndFetch({ tff, speed, durationH }) {
    if (speed === 0) {
      return { ed: durationH, bet: tff };
    }

    const fet = tff;
    let fet1 = fet + fet * (speed / 18);
    if (speed > 18) fet1 = 2 * fet - fet * ((speed - 18) / 18);
    if (fet1 < 0) fet1 = 0.1 * fet;

    let abc = speed / 18;
    let et = fet / speed;
    if (et > durationH) et = durationH;
    if (abc > 1) abc = abc - (abc - 1);

    let dr1 = (1 + abc) * et;
    if (dr1 < 0.1 * durationH) dr1 = 0.1 * durationH;
    if (dr1 > durationH) dr1 = durationH;

    return { ed: dr1, bet: fet1 };
  }

  function computeQuadrantWaves({ W, VAR, edH, fetchNmi }) {
    // BAS wave growth (H vs fetch) for significant sea height limiting.
    const x = 100 * (edH - 6) + 410;
    const y = 20.5 - (9.4 * Math.log(W - 10)) / Math.log(10);
    let H = x / y;
    let HM = x / (20.5 - (9.4 * Math.log(W - VAR - 10)) / Math.log(10));
    let HP = x / (20.5 - (9.4 * Math.log(W + VAR - 10)) / Math.log(10));

    const full = fetchNmi;
    let bet = fetchNmi;
    if (H <= bet) bet = H;

    const fetm = HM >= bet ? bet : HM;
    const fetp = HP >= bet ? bet : HP;

    // BAS constants
    const G = 68634.6;
    const A = 0.007;
    const B = 0.0085;
    const C = 0.05;
    const I = 0.07;
    const U = W * 1.6889;

    const QQ = (G * full) / W ** 2;
    const Q = (G * bet) / W ** 2;
    const QM = (G * fetm) / (W - VAR) ** 2;
    const QP = (G * fetp) / (W + VAR) ** 2;
    const XM = B * Math.sqrt(QM);
    const XP = B * Math.sqrt(QP);
    const XF = B * Math.sqrt(QQ);
    let X = B * Math.sqrt(Q);

    const TM =
      (A * ((W - VAR) * 1.6889) ** 2 * (Math.exp(XM) - Math.exp(-XM))) /
      (Math.exp(XM) + Math.exp(-XM));
    const T =
      (A * U ** 2 * (Math.exp(X) - Math.exp(-X))) / (Math.exp(X) + Math.exp(-X));
    const TP =
      (A * ((W + VAR) * 1.6889) ** 2 * (Math.exp(XP) - Math.exp(-XP))) /
      (Math.exp(XP) + Math.exp(-XP));
    const TT =
      (A * U ** 2 * (Math.exp(XF) - Math.exp(-XF))) / (Math.exp(XF) + Math.exp(-XF));

    X = I * Q ** 0.25;
    const ranP = TP - T;
    const ranM = T - TM;

    const P =
      (2 * Math.PI * C * U * (Math.exp(X) - Math.exp(-X))) /
      (Math.exp(X) + Math.exp(-X));

    const lowFt = T - ranM;
    const highFt = T + ranP;
    return {
      hsFt: T,
      psS: P,
      hsUnlimitedFt: TT,
      meanFt: T / 1.6,
      h10Ft: T * 1.3,
      hmaxFt: T * 2,
      rangeLowFt: lowFt,
      rangeHighFt: highFt,
      rangeStr: `${fmt1(lowFt)} to ${fmt1(highFt)} feet`,
    };
  }

  function computeHurricaneWaves(p) {
    const tff = hurFetchFromRadius(p.r34, 0.8);
    const fff = hurFetchFromRadius(p.r50, 0.85);
    const sf = hurFetchFromRadius(p.r64, 0.9);
    const rrmax = hurFetchFromRadius(p.rmax, 0.9);

    let W = effectiveWindKnots({ tff, fff, sf, rrmax, vmax: p.vmax });
    let VAR = p.uncertainty ?? 0;
    if (W - VAR <= 10) VAR = 0;

    const qRf = rightFrontDurationAndFetch({
      tff,
      speed: p.speed,
      durationH: p.duration,
    });

    const waves = computeQuadrantWaves({
      W,
      VAR,
      edH: qRf.ed,
      fetchNmi: qRf.bet,
    });

    return {
      ...waves,
      durationH: qRf.ed,
      fetchRadiusNmi: qRf.bet,
    };
  }

  function readInputs() {
    return {
      r34: parseFloat(document.getElementById("hur-r34")?.value ?? ""),
      r50: parseFloat(document.getElementById("hur-r50")?.value ?? ""),
      r64: parseFloat(document.getElementById("hur-r64")?.value ?? ""),
      vmax: parseFloat(document.getElementById("hur-vmax")?.value ?? ""),
      rmax: parseFloat(document.getElementById("hur-rmax")?.value ?? ""),
      speed: parseFloat(document.getElementById("hur-speed")?.value ?? ""),
      uncertainty: parseOptionalFloat(document.getElementById("hur-uncertainty")?.value),
      duration: parseFloat(document.getElementById("hur-duration")?.value ?? ""),
    };
  }

  /** V = translation speed (knots). Resonant period (s); limiting height computed in meters then feet. */
  function translationSpeedDiagnostics(V) {
    if (!Number.isFinite(V)) return null;
    const resonantPeriodS = 0.0018 * V * V + 0.568 * V + 1.34;
    const limitingDynamicHeightM = 0.0335 * V * V;
    const limitingDynamicHeightFt = limitingDynamicHeightM * METERS_TO_FEET;
    return {
      resonantPeriodS,
      limitingDynamicHeightFt,
    };
  }

  function renderTranslationSpeedDiagnostics(speedKnots) {
    const d = translationSpeedDiagnostics(Number(speedKnots));
    if (
      !d ||
      !Number.isFinite(d.resonantPeriodS) ||
      !Number.isFinite(d.limitingDynamicHeightFt)
    ) {
      setText("hur-dynamic-resonant-period", "—");
      setText("hur-dynamic-limit-height", "—");
      return;
    }
    setText("hur-dynamic-resonant-period", `${fmt1(d.resonantPeriodS)} seconds`);
    setText("hur-dynamic-limit-height", `${fmt1(d.limitingDynamicHeightFt)} feet`);
  }

  function render(rf) {
    lastQuad.rf = rf;

    setText("hur-rf-hs", `${fmt1(rf.hsFt)} feet`);
    setText("hur-rf-ps", `${fmt1(rf.psS)} seconds`);
    setText("hur-rf-hs-unlim", `${fmt1(rf.hsUnlimitedFt)} feet`);
    setText("hur-rf-mean", `${fmt1(rf.meanFt)} feet`);
    setText("hur-rf-h10", `${fmt1(rf.h10Ft)} feet`);
    setText("hur-rf-hmax", `${fmt1(rf.hmaxFt)} feet`);
    setText("hur-rf-range", rf.rangeStr);
  }

  /** Same date rules as spectral `app.js` `parseUtcFetchDateParts` (duplicated to avoid coupling). */
  function parseHurUtcFetchDateParts(dateStr, hourUtc, simulationYear) {
    const parts = String(dateStr).split("-");
    if (parts.length !== 3) throw new Error("Each fetch needs a valid date (YYYY-MM-DD).");
    const y = parseInt(parts[0], 10);
    const im = parseInt(parts[1], 10);
    const id = parseInt(parts[2], 10);
    const ih = Math.min(23, Math.max(0, parseInt(hourUtc, 10) || 0));
    if (!Number.isFinite(y) || !Number.isFinite(im) || !Number.isFinite(id)) {
      throw new Error("Invalid fetch date.");
    }
    if (y !== simulationYear) {
      throw new Error(
        `Fetch date year (${y}) must match the simulation year (${simulationYear}). Update the date or year field.`
      );
    }
    const t = Date.UTC(y, im - 1, id, ih, 0, 0);
    if (Number.isNaN(t)) throw new Error("Invalid fetch date.");
    const d = new Date(t);
    if (d.getUTCFullYear() !== y || d.getUTCMonth() + 1 !== im || d.getUTCDate() !== id) {
      throw new Error("That calendar date does not exist in the simulation year.");
    }
    return { im, id, ih };
  }

  /** Great-circle distance (nmi) between two geographic points. */
  function greatCircleDistanceNm(lat1, lon1, lat2, lon2) {
    const R = 3440.065;
    const r = Math.PI / 180;
    const φ1 = lat1 * r;
    const φ2 = lat2 * r;
    const dφ = (lat2 - lat1) * r;
    const dλ = (lon2 - lon1) * r;
    const a =
      Math.sin(dφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(dλ / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  /**
   * Wind speed (kt) so the spectral engine’s fetch-front H_s estimate matches `targetHsFt`
   * for the given along-fetch length (NM). Uses `estimateSignificantHeightFetchFrontFt` from swell-engine.
   */
  function windKtForTargetHsFt(targetHsFt, fetchGeomNm) {
    if (typeof estimateSignificantHeightFetchFrontFt !== "function") return 25;
    const F = Math.max(1, fetchGeomNm);
    const target = Math.max(0.1, targetHsFt);
    let lo = 0.5;
    let hi = 120;
    for (let i = 0; i < 55; i++) {
      const mid = (lo + hi) / 2;
      const h = estimateSignificantHeightFetchFrontFt(mid, F);
      if (h < target) lo = mid;
      else hi = mid;
    }
    const u = (lo + hi) / 2;
    return Math.min(80, Math.max(0.5, Math.round(u * 10) / 10));
  }

  function validateHurSwellSpectralInputs() {
    const year = parseInt(document.getElementById("hur-swell-year")?.value ?? "", 10);
    if (!Number.isFinite(year) || year < 1970 || year > 2100) {
      return "Simulation year must be between 1970 and 2100.";
    }
    const fcLat = parseFloat(document.getElementById("hur-swell-fc-lat")?.value ?? "");
    const fcLon = parseFloat(document.getElementById("hur-swell-fc-lon")?.value ?? "");
    if (!Number.isFinite(fcLat) || fcLat < -90 || fcLat > 90) {
      return "Forecast latitude must be between −90 and 90°.";
    }
    if (!Number.isFinite(fcLon) || fcLon < -180 || fcLon > 180) {
      return "Forecast longitude must be between −180 and 180°.";
    }
    const hsFt = parseFloat(document.getElementById("hur-swell-fetch-hs")?.value ?? "");
    if (!Number.isFinite(hsFt) || hsFt <= 0) {
      return "Sea height H_s at the fetch must be a positive number (feet).";
    }
    const psS = parseFloat(document.getElementById("hur-swell-fetch-ps")?.value ?? "");
    if (!Number.isFinite(psS) || psS <= 0) {
      return "Period P_s at the fetch must be a positive number (seconds).";
    }
    const itf = parseInt(document.getElementById("hur-swell-itf")?.value ?? "", 10);
    if (!Number.isFinite(itf) || itf < 0 || itf > 100) {
      return "Transmission must be between 0 and 100%.";
    }
    const w = parseFloat(document.getElementById("hur-swell-width")?.value ?? "");
    if (!Number.isFinite(w) || w < 1) {
      return "Fetch width must be at least 1 nautical mile.";
    }
    for (const [idEl, label] of [
      ["hur-swell-front-lat", "Front latitude"],
      ["hur-swell-front-lon", "Front longitude"],
      ["hur-swell-rear-lat", "Rear latitude"],
      ["hur-swell-rear-lon", "Rear longitude"],
    ]) {
      const v = parseFloat(document.getElementById(idEl)?.value ?? "");
      if (!Number.isFinite(v)) {
        return `${label} must be a number (degrees).`;
      }
    }
    const dateStr = document.getElementById("hur-swell-fetch-date")?.value ?? "";
    if (!String(dateStr).trim()) {
      return "Choose a fetch date (UTC).";
    }
    return null;
  }

  function readHurricaneSwellSpectralConfig() {
    const year = parseInt(document.getElementById("hur-swell-year").value, 10);
    const fcLatDeg = parseFloat(document.getElementById("hur-swell-fc-lat").value);
    const fcLonDeg = parseFloat(document.getElementById("hur-swell-fc-lon").value);
    const fetchDate = document.getElementById("hur-swell-fetch-date").value;
    const fetchHour = parseInt(document.getElementById("hur-swell-fetch-hour").value, 10);
    const hsFt = parseFloat(document.getElementById("hur-swell-fetch-hs").value);
    const psS = parseFloat(document.getElementById("hur-swell-fetch-ps").value);
    const itfRaw = parseInt(document.getElementById("hur-swell-itf").value, 10);
    const frontLat = parseFloat(document.getElementById("hur-swell-front-lat").value);
    const frontLon = parseFloat(document.getElementById("hur-swell-front-lon").value);
    const rearLat = parseFloat(document.getElementById("hur-swell-rear-lat").value);
    const rearLon = parseFloat(document.getElementById("hur-swell-rear-lon").value);
    const widthNm = parseFloat(document.getElementById("hur-swell-width").value);

    const fetchGeomNm = greatCircleDistanceNm(frontLat, frontLon, rearLat, rearLon);
    const u = windKtForTargetHsFt(hsFt, fetchGeomNm);

    const quad = lastQuad.rf;
    const durFromHur = quad?.durationH;
    const durInput = parseFloat(document.getElementById("hur-duration")?.value ?? "");
    const itdRaw =
      Number.isFinite(durFromHur) && durFromHur > 0
        ? durFromHur
        : Number.isFinite(durInput) && durInput > 0
          ? durInput
          : 48;
    const itd = Math.min(500, Math.max(1, Math.round(itdRaw)));

    const { im, id, ih } = parseHurUtcFetchDateParts(fetchDate, fetchHour, year);
    const corners = expandSimpleFetchCornersDeg(frontLat, frontLon, rearLat, rearLon, widthNm);
    const itf = Math.min(100, Math.max(0, Math.round(Number.isFinite(itfRaw) ? itfRaw : 100)));
    const primary = {
      im,
      id,
      ih,
      u,
      itd,
      ...corners,
      wd1: widthNm,
      wd2: widthNm,
      itf,
    };
    const fetches = [{ primary, continuation: null }];
    const { firstFc, lastFc, startHourUtc, endHourUtc } = computeForecastWindowFromFetches(
      year,
      fcLatDeg,
      fcLonDeg,
      fetches
    );
    return {
      year,
      fcLatDeg,
      fcLonDeg,
      firstFc,
      lastFc,
      startHourUtc,
      endHourUtc,
      fetches,
      hurMeta: {
        hsFetchFt: hsFt,
        psFetchS: psS,
        windKtEquivalent: u,
        durationH: itd,
        fetchLineNm: fetchGeomNm,
        usedQuadrantDuration: Number.isFinite(durFromHur) && durFromHur > 0,
      },
    };
  }

  function fmtHurSpecUtcCell(year, step) {
    const mm = String(step.month).padStart(2, "0");
    const dd = String(step.day).padStart(2, "0");
    const hh = String(step.hour).padStart(2, "0");
    return `${year}-${mm}-${dd} ${hh}:00 UTC`;
  }

  function hurSpecChartTimeMode() {
    const sel = document.getElementById("hur-swell-chart-timezone");
    return sel?.value === "local" ? "local" : "utc";
  }

  function hurSpecStepUtcDate(year, step) {
    return new Date(Date.UTC(year, step.month - 1, step.day, step.hour, 0, 0));
  }

  function fmtHurSpecLocalMH(d) {
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    return `${mm}/${dd} ${hh}`;
  }

  function fmtHurSpecChartLabel(year, step) {
    if (hurSpecChartTimeMode() === "local") {
      return fmtHurSpecLocalMH(hurSpecStepUtcDate(year, step));
    }
    return `${String(step.month).padStart(2, "0")}/${String(step.day).padStart(2, "0")} ${String(
      step.hour
    ).padStart(2, "0")}Z`;
  }

  function fmtHurSpecTooltipTitle(year, step) {
    const d = hurSpecStepUtcDate(year, step);
    if (hurSpecChartTimeMode() === "local") {
      return `${fmtHurSpecLocalMH(d)} (local)`;
    }
    return fmtHurSpecUtcCell(year, step);
  }

  function fmtHurSpecTableTimeCell(year, step) {
    if (hurSpecChartTimeMode() === "local") {
      return `${fmtHurSpecLocalMH(hurSpecStepUtcDate(year, step))} (local)`;
    }
    return fmtHurSpecUtcCell(year, step);
  }

  function destroyHurSpecCharts() {
    if (hurSpecHsChart) {
      hurSpecHsChart.destroy();
      hurSpecHsChart = null;
    }
  }

  function setHurSpecChartWrapVisible(wrapId, visible) {
    const wrap = document.getElementById(wrapId);
    if (!wrap) return;
    wrap.classList.toggle("hidden", !visible);
    wrap.setAttribute("aria-hidden", visible ? "false" : "true");
  }

  function renderHurSwellSummary(summary, hurMeta) {
    const el = document.getElementById("hur-swell-summary");
    if (!el) return;
    const es = summary?.eventSummary;
    if (!es) {
      el.textContent = "";
      el.classList.add("hidden");
      return;
    }
    el.classList.remove("hidden");
    const durNote = hurMeta?.usedQuadrantDuration
      ? "Wind duration comes from the right-front hurricane run."
      : "Wind duration comes from the hurricane “duration at this intensity” field (or default 48 h).";

    const fetchRows = `
      <div class="hur-swell-dl-row"><dt>Sea height H<sub>s</sub> at fetch</dt><dd>${fmt1(hurMeta?.hsFetchFt)} ft</dd></div>
      <div class="hur-swell-dl-row"><dt>Period P<sub>s</sub> at fetch</dt><dd>${fmt1(hurMeta?.psFetchS)} s</dd></div>
      <div class="hur-swell-dl-row"><dt>Along-fetch length (front–rear)</dt><dd>${fmt1(hurMeta?.fetchLineNm)} nmi</dd></div>
      <div class="hur-swell-dl-row"><dt>Equivalent wind (for spectral engine)</dt><dd>${fmt1(
        hurMeta?.windKtEquivalent
      )} kt</dd></div>
      <div class="hur-swell-dl-row"><dt>Wind duration in model</dt><dd>${fmt1(hurMeta?.durationH)} h</dd></div>
      <div class="hur-swell-dl-row"><dt>Note</dt><dd>${durNote}</dd></div>
    `;

    const propRows = `
      <div class="hur-swell-dl-row"><dt>Decay distance to forecast point</dt><dd>${fmt1(es.decayFinalNm)} nmi</dd></div>
      <div class="hur-swell-dl-row"><dt>Effective fetch</dt><dd>${fmt1(es.effectiveFetchNm)} nmi</dd></div>
      <div class="hur-swell-dl-row"><dt>Swell from (approx.)</dt><dd>${es.directionLabel} ${es.directionDeg}°</dd></div>
      <div class="hur-swell-dl-row"><dt>Spread</dt><dd>${es.spreadFrom}°–${es.spreadTo}°</dd></div>
      <div class="hur-swell-dl-row"><dt>Peak period at fetch (modal, spectral)</dt><dd>${fmt1(
        es.peakPeriodSec
      )} s</dd></div>
      <div class="hur-swell-dl-row"><dt>Limiting factor</dt><dd>${es.limitingShort}</dd></div>
    `;

    el.innerHTML = `
      <div class="hur-swell-summary-stack">
        <section class="hur-swell-summary-block" aria-label="Propagation summary">
          <h4 class="hur-swell-summary-block-title">Propagation summary</h4>
          <dl class="hur-swell-dl">${propRows}</dl>
        </section>
        <section class="hur-swell-summary-block" aria-label="Fetch sea and engine inputs">
          <h4 class="hur-swell-summary-block-title">Fetch sea &amp; engine inputs</h4>
          <dl class="hur-swell-dl">${fetchRows}</dl>
        </section>
      </div>
    `;
  }

  function renderHurSwellTable(timeSteps, year) {
    const head = document.getElementById("hur-swell-table-head");
    const body = document.getElementById("hur-swell-table-body");
    if (!head || !body) return;
    head.replaceChildren();
    body.replaceChildren();

    const timeLabel = hurSpecChartTimeMode() === "local" ? "Time (local)" : "UTC";
    const trh = document.createElement("tr");
    const baseHeads = [
      timeLabel,
      "F1 Hs (ft)",
      "Total Hs (ft)",
      "Hs arr (ft)",
      "T₀ (s)",
      "Tmod (s)",
    ];
    for (const lab of baseHeads) {
      const th = document.createElement("th");
      th.scope = "col";
      th.textContent = lab;
      trh.appendChild(th);
    }
    if (hurSwellTableBandsVisible) {
      for (const lab of HUR_SPEC_BAND_HEAD) {
        const th = document.createElement("th");
        th.scope = "col";
        th.textContent = lab;
        trh.appendChild(th);
      }
    }
    head.appendChild(trh);

    const frag = document.createDocumentFragment();
    for (const step of timeSteps) {
      const tr = document.createElement("tr");
      const tcell = fmtHurSpecTableTimeCell(year, step);
      const f1 = step.byFetch.find((b) => b.fetchNum === 1);
      const cells = [tcell, f1 ? f1.sigh.toFixed(1) : "—"];
      if (step.total) {
        cells.push(
          step.total.sigh.toFixed(1),
          step.total.sighArrival != null ? step.total.sighArrival.toFixed(1) : "—",
          step.total.t0.toFixed(1),
          step.total.tmod.toFixed(1)
        );
        if (hurSwellTableBandsVisible) {
          cells.push(...step.total.bands.map((v) => String(v)));
        }
      } else {
        cells.push("—", "—", "—", "—");
        if (hurSwellTableBandsVisible) {
          cells.push(...Array(9).fill("—"));
        }
      }
      for (const c of cells) {
        const td = document.createElement("td");
        td.textContent = c;
        tr.appendChild(td);
      }
      frag.appendChild(tr);
    }
    body.appendChild(frag);
  }

  function renderHurSwellCharts(timeSteps, year) {
    destroyHurSpecCharts();
    if (!timeSteps.length || typeof Chart === "undefined") {
      setHurSpecChartWrapVisible("hur-swell-chart-hs-wrap", false);
      return;
    }
    const labels = timeSteps.map((s) => fmtHurSpecChartLabel(year, s));
    const totalHs = timeSteps.map((s) => (s.total ? s.total.sigh : null));

    const baseScales = {
      x: {
        ticks: {
          color: "#8b9cb3",
          maxRotation: 45,
          minRotation: 45,
          font: { size: 10 },
          autoSkip: true,
          maxTicksLimit: 36,
        },
        grid: { color: "rgba(45, 58, 79, 0.6)" },
      },
      y: {
        ticks: { color: "#8b9cb3" },
        grid: { color: "rgba(45, 58, 79, 0.6)" },
      },
    };

    const canvasHs = document.getElementById("hur-swell-chart-hs");
    if (canvasHs) {
      hurSpecHsChart = new Chart(canvasHs, {
        type: "line",
        data: {
          labels,
          datasets: [
            {
              label: "Swell height (decayed, hourly)",
              data: totalHs,
              borderColor: HUR_SPEC_CHART_COLOR,
              backgroundColor: "rgba(61, 158, 255, 0.12)",
              fill: false,
              tension: 0.25,
              borderWidth: 3,
              pointRadius: 3,
              pointHoverRadius: 6,
              spanGaps: false,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: "index", intersect: false },
          plugins: {
            legend: { display: true, labels: { color: "#8b9cb3", boxWidth: 12 } },
            title: { display: false },
            tooltip: {
              callbacks: {
                title: (items) => {
                  if (!items?.length) return "";
                  const s = timeSteps[items[0].dataIndex];
                  return s ? fmtHurSpecTooltipTitle(year, s) : "";
                },
                label: (item) => {
                  const v = item.raw;
                  if (v == null || !Number.isFinite(v)) return "";
                  return `Swell height: ${Number(v).toFixed(2)} ft`;
                },
                afterLabel: (item) => {
                  const s = timeSteps[item.dataIndex];
                  if (!s?.total) return "";
                  return `Period (T₀): ${s.total.t0.toFixed(1)} s`;
                },
              },
            },
          },
          scales: {
            x: baseScales.x,
            y: {
              ...baseScales.y,
              title: { display: true, text: "ft", color: "#8b9cb3" },
            },
          },
        },
      });
      setHurSpecChartWrapVisible("hur-swell-chart-hs-wrap", true);
    }
  }

  function initHurricaneSwellSpectralDefaults() {
    const now = new Date();
    const y = now.getUTCFullYear();
    const m = String(now.getUTCMonth() + 1).padStart(2, "0");
    const d = String(now.getUTCDate()).padStart(2, "0");
    const defaults = {
      "hur-swell-year": String(y),
      "hur-swell-fc-lat": "33.9",
      "hur-swell-fc-lon": "-118.4",
      "hur-swell-fetch-date": `${y}-${m}-${d}`,
      "hur-swell-fetch-hour": "12",
      "hur-swell-fetch-hs": "",
      "hur-swell-fetch-ps": "",
      "hur-swell-itf": "100",
      "hur-swell-front-lat": "40",
      "hur-swell-front-lon": "-130",
      "hur-swell-rear-lat": "39",
      "hur-swell-rear-lon": "-129",
      "hur-swell-width": "200",
    };
    for (const [id, val] of Object.entries(defaults)) {
      const inp = document.getElementById(id);
      if (inp) inp.value = val;
    }
  }

  function init() {
    initHurricaneSwellSpectralDefaults();

    const btn = document.getElementById("hur-calculate");
    const err = document.getElementById("hur-error");
    if (!btn) return;

    document.getElementById("hur-swell-seed-sea")?.addEventListener("click", () => {
      const serr = document.getElementById("hur-swell-error");
      if (serr) {
        serr.textContent = "";
        serr.classList.add("hidden");
      }
      const q = lastQuad.rf;
      if (!q || !Number.isFinite(q.hsFt) || !Number.isFinite(q.psS)) {
        if (serr) {
          serr.textContent =
            "Run the hurricane forecast first (Calculate), or type H_s and P_s at the fetch manually.";
          serr.classList.remove("hidden");
        }
        return;
      }
      const hIn = document.getElementById("hur-swell-fetch-hs");
      const pIn = document.getElementById("hur-swell-fetch-ps");
      if (hIn) hIn.value = String(Math.round(q.hsFt * 10) / 10);
      if (pIn) pIn.value = String(Math.round(q.psS * 10) / 10);
    });

    document.getElementById("hur-swell-run")?.addEventListener("click", () => {
      const serr = document.getElementById("hur-swell-error");
      if (serr) {
        serr.textContent = "";
        serr.classList.add("hidden");
      }

      if (
        typeof runSwellModel !== "function" ||
        typeof expandSimpleFetchCornersDeg !== "function" ||
        typeof estimateSignificantHeightFetchFrontFt !== "function"
      ) {
        if (serr) {
          serr.textContent =
            "Spectral engine not loaded (swell-engine.js must run before this script).";
          serr.classList.remove("hidden");
        }
        lastHurSwellPayload = null;
        document.getElementById("hur-swell-table-toggle-row")?.classList.add("hidden");
        return;
      }

      const validationMsg = validateHurSwellSpectralInputs();
      if (validationMsg) {
        if (serr) {
          serr.textContent = validationMsg;
          serr.classList.remove("hidden");
        }
        lastHurSwellPayload = null;
        document.getElementById("hur-swell-table-head")?.replaceChildren();
        const body = document.getElementById("hur-swell-table-body");
        if (body) body.replaceChildren();
        document.getElementById("hur-swell-table-toggle-row")?.classList.add("hidden");
        destroyHurSpecCharts();
        setHurSpecChartWrapVisible("hur-swell-chart-hs-wrap", false);
        const sumEl = document.getElementById("hur-swell-summary");
        if (sumEl) {
          sumEl.textContent = "";
          sumEl.classList.add("hidden");
        }
        return;
      }

      let cfg;
      try {
        cfg = readHurricaneSwellSpectralConfig();
      } catch (e) {
        if (serr) {
          serr.textContent = e.message || String(e);
          serr.classList.remove("hidden");
        }
        lastHurSwellPayload = null;
        document.getElementById("hur-swell-table-head")?.replaceChildren();
        const body = document.getElementById("hur-swell-table-body");
        if (body) body.replaceChildren();
        document.getElementById("hur-swell-table-toggle-row")?.classList.add("hidden");
        destroyHurSpecCharts();
        setHurSpecChartWrapVisible("hur-swell-chart-hs-wrap", false);
        const sum = document.getElementById("hur-swell-summary");
        if (sum) {
          sum.textContent = "";
          sum.classList.add("hidden");
        }
        return;
      }

      const { hurMeta, ...modelCfg } = cfg;

      let out;
      try {
        out = runSwellModel(modelCfg);
      } catch (e) {
        if (serr) {
          serr.textContent = e.message || "Spectral run failed for these inputs.";
          serr.classList.remove("hidden");
        }
        lastHurSwellPayload = null;
        document.getElementById("hur-swell-table-head")?.replaceChildren();
        const body = document.getElementById("hur-swell-table-body");
        if (body) body.replaceChildren();
        document.getElementById("hur-swell-table-toggle-row")?.classList.add("hidden");
        destroyHurSpecCharts();
        setHurSpecChartWrapVisible("hur-swell-chart-hs-wrap", false);
        const sum = document.getElementById("hur-swell-summary");
        if (sum) {
          sum.textContent = "";
          sum.classList.add("hidden");
        }
        return;
      }

      lastHurSwellPayload = { timeSteps: out.timeSteps, year: out.summary.year };
      document.getElementById("hur-swell-table-toggle-row")?.classList.remove("hidden");

      renderHurSwellSummary(out.summary, hurMeta);
      renderHurSwellTable(out.timeSteps, out.summary.year);
      renderHurSwellCharts(out.timeSteps, out.summary.year);
    });

    document.getElementById("hur-swell-chart-timezone")?.addEventListener("change", () => {
      if (!lastHurSwellPayload) return;
      renderHurSwellCharts(lastHurSwellPayload.timeSteps, lastHurSwellPayload.year);
      renderHurSwellTable(lastHurSwellPayload.timeSteps, lastHurSwellPayload.year);
    });

    document.getElementById("hur-swell-toggle-bands")?.addEventListener("click", () => {
      hurSwellTableBandsVisible = !hurSwellTableBandsVisible;
      const b = document.getElementById("hur-swell-toggle-bands");
      if (b) {
        b.setAttribute("aria-expanded", hurSwellTableBandsVisible ? "true" : "false");
        b.textContent = hurSwellTableBandsVisible
          ? "Hide nine period-band columns"
          : "Show nine period-band columns";
      }
      if (lastHurSwellPayload) {
        renderHurSwellTable(lastHurSwellPayload.timeSteps, lastHurSwellPayload.year);
      }
    });

    btn.addEventListener("click", () => {
      if (err) {
        err.textContent = "";
        err.classList.add("hidden");
      }
      const p = readInputs();
      const vErr = validateInputs(p);
      if (vErr) {
        if (err) {
          err.textContent = vErr;
          err.classList.remove("hidden");
        }
        clearOutputs();
        return;
      }

      let out;
      try {
        out = computeHurricaneWaves(p);
      } catch (e) {
        if (err) {
          err.textContent = "Calculation failed for these inputs.";
          err.classList.remove("hidden");
        }
        clearOutputs();
        return;
      }

      if (!out || !Number.isFinite(out.hsFt)) {
        if (err) {
          err.textContent = "Invalid numeric result; check winds, uncertainty, and radii.";
          err.classList.remove("hidden");
        }
        clearOutputs();
        return;
      }

      render(out);
      renderTranslationSpeedDiagnostics(p.speed);
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();

