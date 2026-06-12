/**
 * Sand Transport calculator.
 * V_loss = K * Vls * Hb * Slope * G * Days * MIN(1, Hb / Hcrit)
 * Output: cubic yards.
 */
(function () {
  const GRAIN = {
    "very-fine": { label: "Very Fine", G: 1.4, Hcrit: 1.5 },
    fine: { label: "Fine", G: 1.2, Hcrit: 2.0 },
    medium: { label: "Medium", G: 1.0, Hcrit: 3.0 },
    coarse: { label: "Coarse", G: 0.7, Hcrit: 4.5 },
  };

  // Settling velocities (w_s) for Beach Response calculation
  // Values provided: fine 0.015, medium 0.03, coarse 0.06, very coarse 0.12
  // This app's Sand Transport grain sizes are: very-fine, fine, medium, coarse.
  // The provided w_s table doesn't include "very-fine", so we map it to "fine".
  const SETTLING_VELOCITY_BY_GRAIN = {
    "very-fine": 0.015,
    fine: 0.015,
    medium: 0.03,
    coarse: 0.06,
  };

  function $(id) {
    return document.getElementById(id);
  }

  function setHidden(el, hidden) {
    if (!el) return;
    el.classList.toggle("hidden", hidden);
    el.setAttribute("aria-hidden", hidden ? "true" : "false");
  }

  function setError(msg) {
    const err = $("st-error");
    const out = $("st-output");
    if (out) setHidden(out, true);
    if (!err) return;
    err.textContent = msg || "";
    err.classList.toggle("hidden", !msg);
  }

  function updateGrainMeta() {
    const sel = $("st-grain");
    const gUsed = $("st-g-used");
    const hcritUsed = $("st-hcrit-used");
    const key = sel?.value || "medium";
    const meta = GRAIN[key] || GRAIN.medium;
    if (gUsed) gUsed.textContent = String(meta.G);
    if (hcritUsed) hcritUsed.textContent = String(meta.Hcrit);
  }

  function updateSettlingVelocityMeta() {
    const wsUsed = $("st-ws-used");
    if (!wsUsed) return;
    const grainKey = $("st-grain")?.value || "medium";
    const ws = SETTLING_VELOCITY_BY_GRAIN[grainKey];
    wsUsed.textContent = Number.isFinite(ws) ? String(ws) : "—";
  }

  function getNumber(id) {
    const el = $(id);
    const v = el ? Number.parseFloat(el.value) : Number.NaN;
    return Number.isFinite(v) ? v : Number.NaN;
  }

  function getK() {
    const el = $("st-k");
    const v = el ? Number.parseFloat(el.value) : Number.NaN;
    return Number.isFinite(v) ? v : 15000;
  }

  function calculate({ showErrors = true } = {}) {
    if (showErrors) setError("");

    const grainKey = $("st-grain")?.value || "medium";
    const meta = GRAIN[grainKey] || GRAIN.medium;

    const K = getK();
    const Hb = getNumber("st-hb");
    const Vls = getNumber("st-vls");
    const Slope = getNumber("st-slope");
    const Days = getNumber("st-days");
    const Period = getNumber("st-period");

    const ws = SETTLING_VELOCITY_BY_GRAIN[grainKey];

    const bad =
      !Number.isFinite(K) ||
      !Number.isFinite(Hb) ||
      !Number.isFinite(Period) ||
      !Number.isFinite(Vls) ||
      !Number.isFinite(Slope) ||
      !Number.isFinite(Days) ||
      K < 0 ||
      Hb < 0 ||
      Period <= 0 ||
      Vls < 0 ||
      Slope < 0 ||
      Days < 0 ||
      !Number.isFinite(ws) ||
      ws <= 0;

    if (bad) {
      const out = $("st-output");
      if (out) setHidden(out, true);
      if (showErrors) {
        setError(
          "Enter valid values: Hb ≥ 0, wave period > 0, Vls ≥ 0, slope ≥ 0, days ≥ 0, and a sand type."
        );
      } else {
        setError("");
      }
      return;
    }

    const factor = Math.min(1, Hb / meta.Hcrit);
    const Vloss = K * Vls * Hb * Slope * meta.G * Days * factor;

    // Beach Response (dimensionless) per provided spreadsheet formula:
    // =1.5*(((0.3048*A2*(1+5*C2))/(D2*B2))*(1+(0.5144*E2)))-3
    // A2=Hb (ft), B2=Period (s), C2=Slope, D2=ws, E2=Vls (knots)
    const beachResponseRaw =
      1.5 *
        (((0.3048 * Hb * (1 + 5 * Slope)) / (ws * Period)) *
          (1 + 0.5144 * Vls)) -
      3;

    function interpretBeachResponse(v) {
      if (!Number.isFinite(v)) return "—";
      if (v < 0) return "Accretion / berm rebuilding";
      if (v <= 2) return "Near equilibrium";
      if (v <= 5) return "Mild beach narrowing / active bars";
      if (v <= 10) return "Strong visible beach loss";
      return "Major bar formation and persistent erosion appearance";
    }

    const out = $("st-output");
    if (!out) return;

    const formatted = Number.isFinite(Vloss)
      ? Vloss.toLocaleString(undefined, { maximumFractionDigits: 0 })
      : "—";

    const beachResponseFormatted = Number.isFinite(beachResponseRaw)
      ? beachResponseRaw.toLocaleString(undefined, { maximumFractionDigits: 2 })
      : "—";

    const morphology = interpretBeachResponse(beachResponseRaw);

    out.innerHTML = `
      <div><strong>V<sub>loss</sub>:</strong> ${formatted} cubic yards</div>
      <div style="margin-top: 0.35rem">
        <strong>Beach Response:</strong> ${beachResponseFormatted}
        <div class="muted" style="margin-top: 0.15rem">${morphology}</div>
      </div>
    `;
    setHidden(out, false);
  }

  function bind() {
    if (!$("sand-transport")) return;

    const recalcLive = () => calculate({ showErrors: false });

    $("st-grain")?.addEventListener("change", () => {
      updateGrainMeta();
      updateSettlingVelocityMeta();
      recalcLive();
    });
    $("st-k")?.addEventListener("change", recalcLive);

    ["st-hb", "st-period", "st-vls", "st-slope", "st-days"].forEach((id) => {
      $(id)?.addEventListener("input", recalcLive);
      $(id)?.addEventListener("change", recalcLive);
    });

    $("st-calc")?.addEventListener("click", () => calculate({ showErrors: true }));

    updateGrainMeta();
    updateSettlingVelocityMeta();
    recalcLive();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bind);
  } else {
    bind();
  }
})();

