/**
 * Wind wave / sea state — ported from swellcalc.html step1() (Sea State Calculation).
 * Standalone; does not use spectral or nearshore code.
 */

const wwState = {
  prevWindSpeed: null,
  prevWaveHeight: null,
  prevWaveHeightLowerBound: null,
  prevWaveHeightUpperBound: null,
  history: [],
};

function resetWindWaveState() {
  wwState.prevWindSpeed = null;
  wwState.prevWaveHeight = null;
  wwState.prevWaveHeightLowerBound = null;
  wwState.prevWaveHeightUpperBound = null;
  wwState.history = [];
}

function computeSeaStateStep1({
  windSpeed,
  windSpeedUncertainty,
  fetchLength,
  windDuration,
}) {
  let windSpeedUncertaintyMut = windSpeedUncertainty;

  const originalWindSpeedUncertainty = windSpeedUncertainty;

  if (windSpeed - windSpeedUncertaintyMut <= 5) {
    windSpeedUncertaintyMut = 0;
  }

  const x = 100 * (windDuration - 6) + 410;
  const y = 20.5 - (9.4 * Math.log(windSpeed - 10)) / Math.log(10);
  let waveHeight = x / y;

  let waveHeightLowerBound = wwState.prevWaveHeightLowerBound;
  let waveHeightUpperBound = wwState.prevWaveHeightUpperBound;
  let LLL = null;

  if (wwState.prevWindSpeed) {
    if (windSpeed === wwState.prevWindSpeed) {
      waveHeight += wwState.prevWaveHeight ?? 0;
    } else {
      const LN = ((wwState.prevWaveHeight ?? 0) * y + 190) / 100;
      LLL = windDuration + LN;
      waveHeight = (100 * (LLL - 6) + 410) / y;
    }
  } else {
    waveHeightLowerBound =
      x /
      (20.5 -
        (9.4 * Math.log(windSpeed - windSpeedUncertaintyMut - 10)) /
          Math.log(10));
    waveHeightUpperBound =
      x /
      (20.5 -
        (9.4 * Math.log(windSpeed + windSpeedUncertaintyMut - 10)) /
          Math.log(10));
  }

  const originalFetchLength = fetchLength;
  let fetchLen = fetchLength;
  let fetchLengthLowerBound;
  let fetchLengthUpperBound;

  if (waveHeight < fetchLen) {
    fetchLen = waveHeight;

    if (waveHeightLowerBound >= fetchLen) {
      fetchLengthLowerBound = fetchLen;
    } else {
      fetchLengthLowerBound = waveHeightLowerBound;
    }

    if (waveHeightUpperBound >= fetchLen) {
      fetchLengthUpperBound = fetchLen;
    } else {
      fetchLengthUpperBound = waveHeightUpperBound;
    }
  } else {
    fetchLengthLowerBound = fetchLen;
    fetchLengthUpperBound = fetchLen;
  }

  const G = 68634.6;
  const A = 0.007;
  const B = 0.0085;
  const C = 0.04;
  const I = 0.067;
  const U = windSpeed * 1.6889;
  const wsu = windSpeedUncertaintyMut;
  const QQ = (G * originalFetchLength) / windSpeed ** 2;
  const Q = (G * fetchLen) / windSpeed ** 2;
  const QM = (G * fetchLengthLowerBound) / (windSpeed - wsu) ** 2;
  const QP = (G * fetchLengthUpperBound) / (windSpeed + wsu) ** 2;
  const XM = B * Math.sqrt(QM);
  const XP = B * Math.sqrt(QP);
  const XF = B * Math.sqrt(QQ);
  let X = B * Math.sqrt(Q);
  const TM =
    (A * ((windSpeed - wsu) * 1.6889) ** 2 * (Math.exp(XM) - Math.exp(-XM))) /
    (Math.exp(XM) + Math.exp(-XM));
  const sigWaveHeightFt =
    (A * U ** 2 * (Math.exp(X) - Math.exp(-X))) / (Math.exp(X) + Math.exp(-X));
  const TP =
    (A * ((windSpeed + wsu) * 1.6889) ** 2 * (Math.exp(XP) - Math.exp(-XP))) /
    (Math.exp(XP) + Math.exp(-XP));
  const sigWaveHeightUnlimitedFt =
    (A * U ** 2 * (Math.exp(XF) - Math.exp(-XF))) / (Math.exp(XF) + Math.exp(-XF));
  X = I * Q ** 0.25;
  const RANP = TP - sigWaveHeightFt;
  const RANM = sigWaveHeightFt - TM;
  const sigWavePeriodS =
    (2 * Math.PI * C * U * (Math.exp(X) - Math.exp(-X))) /
    (Math.exp(X) + Math.exp(-X));

  let waveGrowthMessage;
  if (waveHeight < fetchLen) {
    if (wwState.prevWindSpeed && LLL != null) {
      waveGrowthMessage = `Wave growth is limited by ${LLL.toFixed(1)} hour duration`;
    } else {
      waveGrowthMessage = `Wave growth is duration limited by ${windDuration} hour duration`;
    }
  } else {
    waveGrowthMessage = "Wave growth is fetch length limited";
  }

  const waveHeightRangeStr = `${(sigWaveHeightFt - RANM).toFixed(1)} to ${(
    sigWaveHeightFt + RANP
  ).toFixed(1)} feet`;

  return {
    // State variables (mirrors swellcalc step1 bookkeeping)
    waveHeightLimitNmi: waveHeight,
    waveHeightLowerBound,
    waveHeightUpperBound,
    hasComputedBounds: !wwState.prevWindSpeed,
    usedFetchNmi: Math.round(fetchLen),
    waveGrowthMessage,
    sigWaveHeightFt,
    sigWavePeriodS,
    sigWaveHeightUnlimitedFt,
    meanWaveHeightFt: sigWaveHeightFt / 1.6,
    highestOneTenthFt: sigWaveHeightFt * 1.3,
    maxWaveHeightFt: sigWaveHeightFt * 2,
    waveHeightRangeStr,
    waveSteepness: sigWaveHeightFt / sigWavePeriodS,
    originalWindSpeedUncertainty,
    originalFetchLength,
    windDuration,
    windSpeed,
  };
}

function readWindWaveInputs() {
  const wsuRaw = document.getElementById("ww-wind-uncertainty")?.value ?? "";
  const wsu =
    String(wsuRaw).trim() === "" ? 0 : parseInt(String(wsuRaw).trim(), 10);
  return {
    windSpeed: parseInt(document.getElementById("ww-wind-speed")?.value ?? "", 10),
    windSpeedUncertainty: wsu,
    fetchLength: parseInt(document.getElementById("ww-fetch-length")?.value ?? "", 10),
    windDuration: parseInt(document.getElementById("ww-wind-duration")?.value ?? "", 10),
  };
}

function validateWindWaveInputs(p) {
  if (Number.isNaN(p.windSpeed) || p.windSpeed < 1 || p.windSpeed > 150) {
    return "Wind speed must be an integer between 1 and 150 knots.";
  }
  if (
    Number.isNaN(p.windSpeedUncertainty) ||
    p.windSpeedUncertainty < 0
  ) {
    return "Wind speed uncertainty must be blank or a non-negative integer (knots).";
  }
  if (Number.isNaN(p.fetchLength) || p.fetchLength < 1) {
    return "Fetch length must be a positive integer (nautical miles).";
  }
  if (Number.isNaN(p.windDuration) || p.windDuration < 1) {
    return "Wind duration must be a positive integer (hours).";
  }

  return null;
}

function fmt1(n) {
  if (n == null || !Number.isFinite(n)) return "—";
  return n.toFixed(1);
}

function parseOptionalFloat(value) {
  const s = String(value ?? "").trim();
  if (s === "") return null;
  const v = parseFloat(s);
  return Number.isNaN(v) ? null : v;
}

/**
 * Wave–current interaction (METED/COMET calculator port).
 * Inputs/outputs:
 * - periodS: seconds
 * - waveHeightFt: feet
 * - currentKnots: knots (positive magnitude); treated as opposing current
 * Returns modified wave height in feet, or null if invalid / wave won't enter current.
 */
function computeWaveCurrentModifiedHeightFt({ periodS, waveHeightFt, currentKnots }) {
  const t0 = Number(periodS);
  const h0ft = Number(waveHeightFt);
  const ukts = Number(currentKnots);
  if (!Number.isFinite(t0) || t0 <= 0) return null;
  if (!Number.isFinite(h0ft) || h0ft < 0) return null;
  if (!Number.isFinite(ukts) || ukts <= 0) return h0ft;

  // COMET calculator uses negative u for opposing current; u in m/s.
  const u = -0.5144 * ukts;
  const h0 = 0.3048 * h0ft; // meters

  const c0 = 1.56 * t0;
  if (c0 < -4 * u) return null; // wave will not enter current

  const c = c0 * (0.5 + 0.5 * Math.sqrt(1 + (4 * u) / c0));
  const t = c / 1.56;
  const k0 = (2 * Math.PI) / (1.56 * t0 * t0);
  const k = (2 * Math.PI) / (1.56 * t * t);
  const a0 = h0 / 2;
  let h = (h0 * c0) / Math.sqrt((2 * u + c) * c);
  let a = h / 2;

  const steep1 = k0 * a0;
  const steep2 = k * a;
  if (steep1 > 0.5) return null; // initial waves too steep for this model

  // If waves would be breaking, cap at breaking height used by the original calculator.
  if (k * a > 0.5) {
    a = (a0 * (c / c0) * (c / c0)) / (2 * k0 * a0);
    h = 2 * a;
  }

  // Convert back to feet
  const hft = h / 0.3048;
  if (!Number.isFinite(hft)) return null;
  return hft;
}

function renderWindWaveOutputs(o) {
  const setText = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  setText("ww-fetch-used", `${o.usedFetchNmi} nautical miles`);
  setText("ww-growth-msg", o.waveGrowthMessage);
  setText("ww-sig-height", `${fmt1(o.sigWaveHeightFt)} feet`);
  const currentKnots = parseOptionalFloat(document.getElementById("ww-current-speed")?.value);
  const mod = computeWaveCurrentModifiedHeightFt({
    periodS: o.sigWavePeriodS,
    waveHeightFt: o.sigWaveHeightFt,
    currentKnots: currentKnots ?? 0,
  });
  setText(
    "ww-sig-height-current",
    currentKnots != null ? (mod != null ? `${fmt1(mod)} feet` : "n/a") : "—"
  );
  setText("ww-sig-period", `${fmt1(o.sigWavePeriodS)} seconds`);
  setText("ww-height-unlimited", `${fmt1(o.sigWaveHeightUnlimitedFt)} feet`);
  setText("ww-mean-height", `${fmt1(o.meanWaveHeightFt)} feet`);
  setText("ww-h-one-tenth", `${fmt1(o.highestOneTenthFt)} feet`);
  setText("ww-h-max", `${fmt1(o.maxWaveHeightFt)} feet`);
  setText("ww-height-range", o.waveHeightRangeStr);
  setText("ww-steepness", fmt1(o.waveSteepness));
}

function clearWindWaveOutputs() {
  const ids = [
    "ww-growth-msg",
    "ww-fetch-used",
    "ww-sig-height",
    "ww-sig-height-current",
    "ww-sig-period",
    "ww-height-unlimited",
    "ww-mean-height",
    "ww-h-one-tenth",
    "ww-h-max",
    "ww-height-range",
    "ww-steepness",
  ];
  for (const id of ids) {
    const el = document.getElementById(id);
    if (el) el.textContent = "—";
  }
}

function renderWindWaveHistory() {
  const container = document.getElementById("ww-history");
  if (!container) return;
  container.replaceChildren();

  if (!wwState.history.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "No wind segments added yet.";
    container.appendChild(empty);
    return;
  }

  const wrap = document.createElement("div");
  wrap.className = "table-wrap";
  const table = document.createElement("table");
  const thead = document.createElement("thead");
  thead.innerHTML =
    "<tr><th>Segment</th><th>Wind</th><th>±</th><th>Fetch</th><th>Duration</th></tr>";
  table.appendChild(thead);
  const tbody = document.createElement("tbody");
  wwState.history.forEach((h, idx) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${idx + 1}</td><td>${h.windSpeed} kt</td><td>±${h.windUnc} kt</td><td>${h.fetch} nmi</td><td>${h.duration} h</td>`;
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  wrap.appendChild(table);
  container.appendChild(wrap);
}

function initWindWaveForecast() {
  const btn = document.getElementById("ww-calculate");
  const err = document.getElementById("ww-error");
  const startOverBtn = document.getElementById("ww-start-over");
  const addWindBtn = document.getElementById("ww-add-wind");
  if (!btn) return;

  btn.addEventListener("click", () => {
    if (err) {
      err.textContent = "";
      err.classList.add("hidden");
    }
    const p = readWindWaveInputs();
    const validationError = validateWindWaveInputs(p);
    if (validationError) {
      if (err) {
        err.textContent = validationError;
        err.classList.remove("hidden");
      }
      clearWindWaveOutputs();
      return;
    }
    let out;
    try {
      out = computeSeaStateStep1(p);
    } catch (e) {
      if (err) {
        err.textContent =
          "Calculation failed for these inputs (check wind vs. uncertainty).";
        err.classList.remove("hidden");
      }
      clearWindWaveOutputs();
      return;
    }
    if (
      !Number.isFinite(out.sigWaveHeightFt) ||
      !Number.isFinite(out.sigWavePeriodS)
    ) {
      if (err) {
        err.textContent =
          "Invalid numeric result; try different wind or uncertainty values.";
        err.classList.remove("hidden");
      }
      clearWindWaveOutputs();
      return;
    }

    wwState.prevWindSpeed = out.windSpeed;
    wwState.prevWaveHeight = out.waveHeightLimitNmi;
    if (out.hasComputedBounds) {
      wwState.prevWaveHeightLowerBound = out.waveHeightLowerBound;
      wwState.prevWaveHeightUpperBound = out.waveHeightUpperBound;
    } else {
      // When adding wind, keep prior bounds as swellcalc does.
      wwState.prevWaveHeightLowerBound = wwState.prevWaveHeightLowerBound ?? null;
      wwState.prevWaveHeightUpperBound = wwState.prevWaveHeightUpperBound ?? null;
    }

    wwState.history.push({
      windSpeed: out.windSpeed,
      windUnc: out.originalWindSpeedUncertainty,
      fetch: out.originalFetchLength,
      duration: out.windDuration,
    });
    renderWindWaveOutputs(out);
    renderWindWaveHistory();
  });

  startOverBtn?.addEventListener("click", () => {
    resetWindWaveState();
    if (err) {
      err.textContent = "";
      err.classList.add("hidden");
    }
    clearWindWaveOutputs();
    renderWindWaveHistory();
    document.getElementById("ww-wind-speed")?.focus();
  });

  addWindBtn?.addEventListener("click", () => {
    // Keep wwState; just make it convenient to enter another segment.
    for (const id of [
      "ww-wind-speed",
      "ww-wind-uncertainty",
      "ww-current-speed",
      "ww-fetch-length",
      "ww-wind-duration",
    ]) {
      const el = document.getElementById(id);
      if (el) el.value = "";
    }
    document.getElementById("ww-wind-speed")?.focus();
  });

  renderWindWaveHistory();
}

document.addEventListener("DOMContentLoaded", initWindWaveForecast);
