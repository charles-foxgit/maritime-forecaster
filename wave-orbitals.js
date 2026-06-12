/**
 * Wave Orbitals — linear (Airy) wave orbital calculator and visualizer.
 *
 * **Finite depth:** wavenumber k solves the dispersion relation
 *   ω² = g · k · tanh(k d)   with ω = 2π/T.
 * Wavelength L = 2π/k (always ≤ deep-water L for the same T).
 *
 * **Orbital motion** (z negative downward from MWL; origin at flat seabed z = −d):
 *   Horizontal excursion amplitude  a_h(z) = (H/2) · cosh(k(z+d)) / sinh(k d)
 *   Vertical excursion amplitude    a_v(z) = (H/2) · sinh(k(z+d)) / sinh(k d)
 *   Max horizontal orbital speed    u_max(z) = (πH/T) · cosh(k(z+d)) / sinh(k d)
 * At the free surface z = 0: u_surf = (πH/T) · coth(k d). Deep water (k d → ∞)
 * recovers u = (πH/T)·e^(k z) with z ≤ 0.
 *
 * Depth of disturbance (L/2) uses the **computed** L as a visual guide.
 *
 * Units: feet / seconds internally; knots and m/s for display where noted.
 */
(function () {
  const G_FT_S2 = 32.174; // ft/s²
  const FT_TO_M = 0.3048;
  const FT_PER_S_TO_KT = 0.5924838; // 1 knot = 1.6878 ft/s

  // Approximate critical near-bed velocities for incipient motion on a flat sand bed
  // (Hjulström-style; rounded values commonly used in coastal-engineering primers).
  // The orbital velocity at the seabed is compared against these to estimate which
  // Wentworth grain classes get mobilized.
  const SEDIMENT_CLASSES = [
    { key: "VF", label: "very fine sand", grainMm: "0.0625–0.125 mm", uMps: 0.1 },
    { key: "F", label: "fine sand", grainMm: "0.125–0.25 mm", uMps: 0.15 },
    { key: "M", label: "medium sand", grainMm: "0.25–0.5 mm", uMps: 0.25 },
    { key: "C", label: "coarse sand", grainMm: "0.5–1.0 mm", uMps: 0.4 },
    { key: "VC", label: "very coarse sand", grainMm: "1.0–2.0 mm", uMps: 0.6 },
    { key: "GR", label: "granules", grainMm: "2.0–4.0 mm", uMps: 1.0 },
    { key: "PB", label: "pebbles", grainMm: ">4 mm", uMps: 1.5 },
  ];

  function classifySediment(uMps) {
    if (!Number.isFinite(uMps) || uMps < SEDIMENT_CLASSES[0].uMps) {
      return { moves: false, summary: "none — below very fine sand threshold (~0.10 m/s)" };
    }
    let highIdx = 0;
    for (let i = 0; i < SEDIMENT_CLASSES.length; i++) {
      if (uMps >= SEDIMENT_CLASSES[i].uMps) highIdx = i;
    }
    const high = SEDIMENT_CLASSES[highIdx];
    const low = SEDIMENT_CLASSES[0];
    let summary;
    if (highIdx === 0) {
      summary = `${low.label} (${low.grainMm})`;
    } else {
      summary = `${low.label} → ${high.label}  (${low.grainMm} → ${high.grainMm})`;
    }
    return { moves: true, summary, lowIdx: 0, highIdx, high, low };
  }

  function $(id) {
    return document.getElementById(id);
  }

  function fmt(n, digits) {
    if (n == null || !Number.isFinite(n)) return "—";
    return n.toFixed(digits);
  }

  function deepWavelengthFt(periodS) {
    return (G_FT_S2 * periodS * periodS) / (2 * Math.PI);
  }

  /** Angular frequency ω (rad/s) from period T (s). */
  function omegaFromT(T) {
    return (2 * Math.PI) / T;
  }

  /**
   * Solve ω² = g k tanh(k d) for k (1/ft) by Newton iteration.
   * Returns { k, L, ratioDL } where L = 2π/k.
   */
  function solveDispersion(d_ft, T_s) {
    const omega = omegaFromT(T_s);
    const omega2 = omega * omega;
    const g = G_FT_S2;
    // Deep-water initial guess k₀ = ω²/g
    let k = omega2 / g;
    if (!Number.isFinite(k) || k <= 0) k = 1e-6;

    for (let iter = 0; iter < 40; iter++) {
      const kd = k * d_ft;
      const tanhKd = Math.tanh(kd);
      const coshKd = Math.cosh(kd);
      const sech2 = 1 / (coshKd * coshKd);
      const f = g * k * tanhKd - omega2;
      if (Math.abs(f) <= 1e-12 * Math.max(omega2, 1e-20)) break;
      const dfdk = g * (tanhKd + k * d_ft * sech2);
      if (!Number.isFinite(dfdk) || Math.abs(dfdk) < 1e-18) break;
      const kn = k - f / dfdk;
      if (!Number.isFinite(kn) || kn <= 0) break;
      k = kn;
    }

    const L = (2 * Math.PI) / k;
    return { k, L, ratioDL: d_ft / L };
  }

  /** sinh(k d) with guard for very shallow water. */
  function sinhKdSafe(k, d_ft) {
    const kd = k * d_ft;
    return Math.sinh(Math.max(kd, 1e-10));
  }

  /** Max horizontal orbital velocity u_max(z) in ft/s (linear wave theory). */
  function uMaxHorizFts(H, T, k, d_ft, z_ft) {
    const sh = sinhKdSafe(k, d_ft);
    return ((Math.PI * H) / T) * (Math.cosh(k * (z_ft + d_ft)) / sh);
  }

  /** Horizontal semi-axis a_h(z) in ft. */
  function semiHorizFt(H, k, d_ft, z_ft) {
    const sh = sinhKdSafe(k, d_ft);
    return (H / 2) * (Math.cosh(k * (z_ft + d_ft)) / sh);
  }

  /** Vertical semi-axis a_v(z) in ft. */
  function semiVertFt(H, k, d_ft, z_ft) {
    const sh = sinhKdSafe(k, d_ft);
    return (H / 2) * (Math.sinh(k * (z_ft + d_ft)) / sh);
  }

  /** u(z) / u(0) for hover “% of surface” readout. */
  function uFracOfSurface(z_ft, k, d_ft) {
    const ch0 = Math.cosh(k * d_ft);
    const chz = Math.cosh(k * (z_ft + d_ft));
    return ch0 > 0 ? chz / ch0 : 0;
  }

  let lastState = null;

  function compute() {
    const H = parseFloat($("wo-height").value);
    const T = parseFloat($("wo-period").value);
    const d = parseFloat($("wo-depth").value);
    const viewRaw = parseFloat($("wo-view-depth")?.value);
    const err = $("wo-error");
    err.classList.add("hidden");
    err.textContent = "";

    if (
      !Number.isFinite(H) ||
      H <= 0 ||
      !Number.isFinite(T) ||
      T <= 0 ||
      !Number.isFinite(d) ||
      d <= 0
    ) {
      err.textContent = "Enter positive values for wave height, period, and depth.";
      err.classList.remove("hidden");
      return null;
    }
    // View depth is the y-axis extent of the diagram only. All physics uses the
    // actual water depth d. Default to d (full column); clamp to (0, d].
    let dView = Number.isFinite(viewRaw) && viewRaw > 0 ? viewRaw : d;
    if (dView > d) dView = d;

    const { k, L, ratioDL } = solveDispersion(d, T);
    const Ldeep = deepWavelengthFt(T);
    const dod = L / 2;
    const sh = sinhKdSafe(k, d);
    const uSurfFts = uMaxHorizFts(H, T, k, d, 0);
    const uFloorFts = uMaxHorizFts(H, T, k, d, -d);
    const uFloorMps = uFloorFts * FT_TO_M;
    const uFloorKt = uFloorFts * FT_PER_S_TO_KT;
    // At the bed, motion is purely horizontal; max horizontal excursion diameter = H / sinh(kd).
    const dFloorHoriz = H / sh;
    const dSurfHoriz = H * (Math.cosh(k * d) / sh); // H * coth(kd)
    const fracSurf = uSurfFts > 0 ? uFloorFts / uSurfFts : 0;
    const sediment = classifySediment(uFloorMps);

    $("wo-wavelength").textContent =
      `${fmt(L, 1)} ft  (${fmt(L * FT_TO_M, 1)} m)   ·   deep L would be ${fmt(Ldeep, 1)} ft`;
    $("wo-dod").textContent =
      `${fmt(dod, 1)} ft  (${fmt(dod * FT_TO_M, 1)} m)   ·   d/L = ${fmt(ratioDL, 1)}`;
    $("wo-surf-diam").textContent =
      `${fmt(H, 1)} ft vertical   ·   ${fmt(dSurfHoriz, 1)} ft horizontal max excursion`;
    $("wo-surf-vel").textContent =
      `${fmt(uSurfFts * FT_PER_S_TO_KT, 1)} kt  (${fmt(uSurfFts * FT_TO_M, 1)} m/s)`;

    // Below ~1 mm/s the motion is effectively nil — call it out so the table
    // is unambiguous when orbits do not reach the bed.
    if (uFloorMps < 0.001) {
      $("wo-floor-vel").textContent =
        `~0  (negligible horizontal motion at bed; d/L = ${fmt(ratioDL, 1)})`;
    } else {
      $("wo-floor-vel").textContent =
        `${fmt(uFloorKt, 1)} kt  (${fmt(uFloorMps, 1)} m/s)   ·   ` +
        `horizontal excursion Ø ${fmt(dFloorHoriz, 1)} ft   ·   ` +
        `${fmt(fracSurf * 100, 1)}% of surface u_max`;
    }
    $("wo-sediment").textContent = sediment.summary;

    return {
      H,
      T,
      d,
      dView,
      L,
      k,
      Ldeep,
      ratioDL,
      uSurfFts,
      uFloorFts,
      uFloorMps,
      uFloorKt,
      dFloorHoriz,
      dSurfHoriz,
      sediment,
    };
  }

  function sizeCanvas(canvas) {
    const cssW = canvas.clientWidth || canvas.parentElement?.clientWidth || 900;
    const cssH = canvas.clientHeight || 600;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, cssW, cssH };
  }

  function render(state) {
    const canvas = $("wo-canvas");
    if (!canvas) return;
    const { ctx, cssW, cssH } = sizeCanvas(canvas);
    ctx.clearRect(0, 0, cssW, cssH);

    const M = { left: 72, right: 24, top: 76, bottom: 40 };
    const plotW = Math.max(50, cssW - M.left - M.right);
    const plotH = Math.max(50, cssH - M.top - M.bottom);

    // Domain: 1.5 wavelengths horizontally; vertical = small surface clearance + dPlot.
    // dPlot is the view depth (graphic only). All physics still uses state.d.
    const dPlot = state.dView > 0 ? state.dView : state.d;
    const headroom = state.H * 0.7 + 0.5; // just enough room for the crest + label
    const xMin = 0;
    const xMax = state.L * 1.5;
    const yMax = headroom; // ft above MWL
    const yMin = -dPlot;

    const xScale = (x) => M.left + ((x - xMin) / (xMax - xMin)) * plotW;
    const yScale = (z) => M.top + ((yMax - z) / (yMax - yMin)) * plotH;
    const pxPerFtY = plotH / (yMax - yMin);

    // Water column gradient
    const grad = ctx.createLinearGradient(0, M.top, 0, M.top + plotH);
    grad.addColorStop(0, "#234b76");
    grad.addColorStop(0.55, "#10243b");
    grad.addColorStop(1, "#06121e");
    ctx.fillStyle = grad;
    ctx.fillRect(M.left, M.top, plotW, plotH);

    // Faint horizontal gridlines (depth ticks) — spaced on the visible (view) depth.
    const tickCount = Math.min(8, Math.max(4, Math.round(dPlot / 100) + 3));
    ctx.strokeStyle = "rgba(255,255,255,0.06)";
    ctx.lineWidth = 1;
    for (let i = 0; i <= tickCount; i++) {
      const z = -(dPlot * i) / tickCount;
      const y = yScale(z);
      ctx.beginPath();
      ctx.moveTo(M.left, y);
      ctx.lineTo(M.left + plotW, y);
      ctx.stroke();
    }

    // Mean water line
    ctx.strokeStyle = "rgba(255,255,255,0.35)";
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(M.left, yScale(0));
    ctx.lineTo(M.left + plotW, yScale(0));
    ctx.stroke();
    ctx.setLineDash([]);

    // Depth-of-disturbance line at z = -L/2 if within both physical column and current view
    const dod = state.L / 2;
    if (dod < state.d && dod < dPlot) {
      const y = yScale(-dod);
      ctx.strokeStyle = "rgba(61,158,255,0.55)";
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(M.left, y);
      ctx.lineTo(M.left + plotW, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "rgba(140,200,255,0.9)";
      ctx.font = "11px DM Sans, sans-serif";
      ctx.textAlign = "right";
      ctx.fillText(`Depth of disturbance  L/2 = ${dod.toFixed(0)} ft`, M.left + plotW - 6, y - 4);
    }

    // Sea floor — drawn only when the actual seafloor lies within the current view.
    const seafloorVisible = state.d <= dPlot + 1e-6;
    const floorY = yScale(-state.d);
    if (seafloorVisible && floorY < M.top + plotH) {
      ctx.fillStyle = "#2a1d12";
      ctx.fillRect(M.left, floorY, plotW, M.top + plotH - floorY);
      // Hatched texture
      ctx.strokeStyle = "rgba(160,110,70,0.45)";
      ctx.lineWidth = 1;
      const step = 10;
      for (let x = -plotH; x < plotW; x += step) {
        ctx.beginPath();
        ctx.moveTo(M.left + x, floorY);
        ctx.lineTo(M.left + x + plotH, M.top + plotH);
        ctx.stroke();
      }
      ctx.strokeStyle = "#a36b3f";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(M.left, floorY);
      ctx.lineTo(M.left + plotW, floorY);
      ctx.stroke();
    }

    // Surface wave profile η(x) = (H/2) cos(k x)
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    const steps = 240;
    for (let i = 0; i <= steps; i++) {
      const x = xMin + (i / steps) * (xMax - xMin);
      const eta = (state.H / 2) * Math.cos(state.k * x);
      const px = xScale(x);
      const py = yScale(eta);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    // One-wavelength scale bar (drawn inside the plot, just below MWL — avoids overlapping
    // the header caption drawn later above the plot area).
    const yRuler = Math.min(yScale(0) + 16, M.top + plotH - 36);
    ctx.strokeStyle = "rgba(255,255,255,0.55)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(xScale(0), yRuler);
    ctx.lineTo(xScale(state.L), yRuler);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(xScale(0), yRuler - 3);
    ctx.lineTo(xScale(0), yRuler + 3);
    ctx.moveTo(xScale(state.L), yRuler - 3);
    ctx.lineTo(xScale(state.L), yRuler + 3);
    ctx.stroke();
    ctx.fillStyle = "rgba(207,217,232,0.95)";
    ctx.font = "11px DM Sans, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`L = ${state.L.toFixed(0)} ft`, xScale(state.L / 2), yRuler - 7);
    ctx.textAlign = "left";

    // Orbital circle grid — 5 columns across one wavelength, rows span the visible depth.
    // Physics for each row's orbit still uses state.d (actual depth) via semiHoriz/VertFt.
    const cols = 5;
    const colSpacing = state.L / cols;
    const targetRowPx = 70;
    const rows = Math.max(4, Math.min(14, Math.round(plotH / targetRowPx)));
    const rowSpacing = dPlot / rows;
    const rowSpacingPx = plotH * (rowSpacing / (yMax - yMin));

    // Visual circle scale: base horizontal semi-axis at the surface on the real plot scale,
    // then exaggerate uniformly so ellipses stay readable at depth.
    const ah0Ft = semiHorizFt(state.H, state.k, state.d, 0);
    const realSurfHorizPx = ah0Ft * pxPerFtY;
    const targetSurfaceRadiusPx = Math.min(rowSpacingPx * 0.42, 42);
    const visScale = realSurfHorizPx > 0
      ? Math.max(1, targetSurfaceRadiusPx / Math.max(realSurfHorizPx, 0.001))
      : 1;

    const xSpan = xMax - xMin;
    const pxPerFtX = plotW / xSpan;

    ctx.lineWidth = 1.4;
    for (let r = 0; r < rows; r++) {
      const z = -((r + 0.5) * rowSpacing); // center of each band
      const ahFt = semiHorizFt(state.H, state.k, state.d, z);
      const avFt = semiVertFt(state.H, state.k, state.d, z);
      const ahPx = Math.max(0.5, ahFt * pxPerFtY * visScale);
      const avPx = Math.max(0.5, avFt * pxPerFtY * visScale);
      const frac = uFracOfSurface(z, state.k, state.d);

      // Color: brighter and warmer near surface, fading with depth
      const alpha = Math.max(0.15, Math.min(1, frac * 1.1 + 0.08));
      const blue = Math.round(180 + 60 * (1 - frac));
      ctx.strokeStyle = `rgba(150, 215, ${blue}, ${alpha})`;

      for (let c = 0; c < cols + 1; c++) {
        const x = xMin + c * colSpacing;
        if (x > xMax + 0.001) break;
        const cx = xScale(x);
        const cy = yScale(z);

        // Elliptical orbit (linear finite-depth Airy particle motion)
        ctx.beginPath();
        ctx.ellipse(cx, cy, ahPx, avPx, 0, 0, Math.PI * 2);
        ctx.stroke();

        // Particle position at t = 0: ξ = −a_h sin(kx), ζ = a_v cos(kx)  (ft from orbit center)
        const phi = state.k * x;
        const xiFt = -ahFt * Math.sin(phi);
        const zetaFt = avFt * Math.cos(phi);
        const dotX = cx + xiFt * pxPerFtX;
        const dotY = cy - zetaFt * pxPerFtY;
        ctx.fillStyle = `rgba(255,255,255,${Math.min(1, 0.5 * alpha + 0.4)})`;
        ctx.beginPath();
        ctx.arc(
          dotX,
          dotY,
          Math.max(1.2, Math.min(ahPx, avPx) * 0.09 + 0.6),
          0,
          Math.PI * 2
        );
        ctx.fill();

        // Tiny crosshair at center for reference
        ctx.fillStyle = `rgba(200,220,255,${0.35 * alpha + 0.15})`;
        ctx.beginPath();
        ctx.arc(cx, cy, 1, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Seafloor orbital-velocity arrow.
    // Drawn only when motion reaches the bed (u_floor > a small visibility threshold);
    // otherwise we let the table speak. Length tracks the horizontal excursion at the bed
    // using the same visual scale as the orbits, with a floor so it stays readable.
    if (state.uFloorMps > 0.005 && seafloorVisible) {
      const moves = state.sediment && state.sediment.moves;
      const arrowColor = moves ? "#ff7a36" : "#ffe066";
      // Total visible length scales with the bed excursion diameter (H/sinh(kd))
      // and is capped at the legibility floor.
      const totalLenPx = Math.max(
        36,
        state.dFloorHoriz * pxPerFtY * visScale
      );
      const xCenter = xScale(state.L);
      const floorYpx = yScale(-state.d);
      const yArrow = floorYpx - Math.max(14, rowSpacingPx * 0.22);
      const xTail = xCenter - totalLenPx / 2;
      const xTip = xCenter + totalLenPx / 2;

      ctx.save();
      ctx.strokeStyle = arrowColor;
      ctx.fillStyle = arrowColor;
      ctx.lineWidth = 3;
      ctx.lineCap = "round";

      // Single shaft pointing in the wave-propagation direction (+x).
      ctx.beginPath();
      ctx.moveTo(xTail, yArrow);
      ctx.lineTo(xTip, yArrow);
      ctx.stroke();

      // Single arrowhead at the leading end.
      const ahL = 13;
      const ahW = 7;
      ctx.beginPath();
      ctx.moveTo(xTip, yArrow);
      ctx.lineTo(xTip - ahL, yArrow - ahW);
      ctx.lineTo(xTip - ahL, yArrow + ahW);
      ctx.closePath();
      ctx.fill();

      // Velocity label just above the arrow
      ctx.font = "600 12px DM Sans, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = arrowColor;
      const velText = `seafloor max  ${state.uFloorKt.toFixed(1)} kt  (${state.uFloorMps.toFixed(1)} m/s)`;
      ctx.fillText(velText, xCenter, yArrow - 12);

      // Sediment summary line (small, dimmer when no motion)
      ctx.font = "500 11px DM Sans, sans-serif";
      ctx.fillStyle = moves ? "#ffc7a3" : "rgba(255,224,102,0.9)";
      const sedText = moves
        ? `mobilizes: ${state.sediment.summary}`
        : `${state.sediment.summary}`;
      ctx.fillText(sedText, xCenter, yArrow - 26);

      ctx.restore();
    }

    // Y-axis labels (depth in ft) — labelled against the visible range.
    ctx.fillStyle = "#cfd9e8";
    ctx.font = "12px DM Sans, sans-serif";
    ctx.textAlign = "right";
    for (let i = 0; i <= tickCount; i++) {
      const z = -(dPlot * i) / tickCount;
      const y = yScale(z);
      ctx.fillText(`${(-z).toFixed(0)}`, M.left - 8, y + 4);
    }
    // Y-axis title
    ctx.save();
    ctx.translate(18, M.top + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = "center";
    ctx.fillStyle = "#8b9cb3";
    ctx.font = "12px DM Sans, sans-serif";
    ctx.fillText("Depth below MWL (ft)", 0, 0);
    ctx.restore();

    // Header captions (drawn last so nothing in the plot occludes them; kept above M.top).
    ctx.fillStyle = "#cfd9e8";
    ctx.font = "13px DM Sans, sans-serif";
    ctx.textAlign = "left";
    const viewNote =
      state.dView < state.d - 1e-6
        ? `   ·   view ${dPlot.toFixed(0)} ft of ${state.d.toFixed(0)} ft column`
        : "";
    ctx.fillText(
      `H = ${state.H} ft   T = ${state.T} s   L = ${state.L.toFixed(1)} ft   d/L = ${state.ratioDL.toFixed(1)}${viewNote}`,
      M.left,
      M.top - 50
    );
    ctx.fillStyle = "#8b9cb3";
    ctx.font = "11px DM Sans, sans-serif";
    const scaleNote =
      visScale > 1.05
        ? `Ellipses = orbital paths (finite-depth Airy) • white dot = particle at t = 0 • sizes visually exaggerated ×${visScale.toFixed(1)} for clarity`
        : "Ellipses = orbital paths (finite-depth Airy) • white dot = particle at t = 0 • sizes to scale";
    ctx.fillText(scaleNote, M.left, M.top - 30);

    canvas._plotMeta = { M, plotW, plotH, xMin, xMax, yMin, yMax };
  }

  function drawHoverIndicator(px, py, label) {
    const canvas = $("wo-canvas");
    if (!canvas || !canvas._plotMeta) return;
    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const meta = canvas._plotMeta;
    // We can't easily redraw without a full re-render; instead, overlay a depth-line that doesn't
    // require touching the existing pixels. Just draw the line + label.
    ctx.save();
    ctx.beginPath();
    ctx.rect(meta.M.left, meta.M.top, meta.plotW, meta.plotH);
    ctx.clip();
    ctx.strokeStyle = "rgba(255, 220, 100, 0.85)";
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(meta.M.left, py);
    ctx.lineTo(meta.M.left + meta.plotW, py);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // Label (outside clip so it can sit in the top margin when needed)
    ctx.font = "12px DM Sans, sans-serif";
    const text = label;
    const padX = 6;
    const padY = 4;
    const tw = ctx.measureText(text).width;
    const boxW = tw + padX * 2;
    const boxH = 18;
    let bx = px + 12;
    let by = py - boxH - 8;
    if (bx + boxW > meta.M.left + meta.plotW) bx = px - boxW - 12;
    if (by < meta.M.top) by = py + 12;
    ctx.fillStyle = "rgba(255, 220, 100, 0.95)";
    ctx.fillRect(bx, by, boxW, boxH);
    ctx.fillStyle = "#1a1200";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(text, bx + padX, by + boxH / 2 + 1);
    ctx.textBaseline = "alphabetic";
  }

  function onMove(e) {
    const canvas = $("wo-canvas");
    if (!canvas || !canvas._plotMeta || !lastState) return;
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const meta = canvas._plotMeta;
    if (
      px < meta.M.left ||
      px > meta.M.left + meta.plotW ||
      py < meta.M.top ||
      py > meta.M.top + meta.plotH
    ) {
      $("wo-readout").textContent = "";
      render(lastState);
      return;
    }
    const z = meta.yMax - ((py - meta.M.top) / meta.plotH) * (meta.yMax - meta.yMin);

    let line;
    if (z > 0) {
      line = `Above mean water line  (elevation +${z.toFixed(1)} ft)`;
    } else if (z < -lastState.d + 0.001) {
      line = `At sea floor (${lastState.d.toFixed(0)} ft)`;
    } else {
      const u = uMaxHorizFts(lastState.H, lastState.T, lastState.k, lastState.d, z);
      const ah = semiHorizFt(lastState.H, lastState.k, lastState.d, z);
      const av = semiVertFt(lastState.H, lastState.k, lastState.d, z);
      const dHoriz = 2 * ah;
      const dVert = 2 * av;
      const pct = uFracOfSurface(z, lastState.k, lastState.d) * 100;
      line =
        `z = ${(-z).toFixed(1)} ft   ·   excursion Ø_h ${dHoriz.toFixed(1)} ft, Ø_v ${dVert.toFixed(1)} ft   ·   ` +
        `u_max ${(u * FT_PER_S_TO_KT).toFixed(1)} kt  (${(u * FT_TO_M).toFixed(1)} m/s)   ·   ` +
        `${pct.toFixed(1)}% of surface u_max`;
    }
    $("wo-readout").textContent = line;

    render(lastState);
    let tipLabel;
    if (z > 0) {
      tipLabel = "above MWL";
    } else if (z < -lastState.d + 0.001) {
      tipLabel = `${lastState.d.toFixed(0)} ft — sea floor`;
    } else {
      const u = uMaxHorizFts(lastState.H, lastState.T, lastState.k, lastState.d, z);
      const uKt = u * FT_PER_S_TO_KT;
      tipLabel = `${(-z).toFixed(1)} ft   ${uKt.toFixed(1)} kt`;
    }
    drawHoverIndicator(px, py, tipLabel);
  }

  function onLeave() {
    $("wo-readout").textContent = "";
    if (lastState) render(lastState);
  }

  function draw() {
    const s = compute();
    if (!s) return;
    lastState = s;
    render(s);
  }

  let resizeRaf = 0;
  function scheduleRender() {
    if (!lastState) return;
    if (resizeRaf) cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => render(lastState));
  }

  function bind() {
    if (!$("wo-canvas")) return;
    ["wo-height", "wo-period", "wo-depth", "wo-view-depth"].forEach((id) => {
      const el = $(id);
      if (el) el.addEventListener("input", draw);
    });
    const btn = $("wo-calculate");
    if (btn) btn.addEventListener("click", draw);
    const canvas = $("wo-canvas");
    canvas.addEventListener("mousemove", onMove);
    canvas.addEventListener("mouseleave", onLeave);
    window.addEventListener("resize", scheduleRender);

    // Tool panes are display:none until activated; ResizeObserver fires when the canvas
    // gains a non-zero size on first reveal (and on subsequent layout/resize changes).
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(() => scheduleRender());
      ro.observe(canvas);
    }

    // Set lastState + populate results table. render() runs now (may paint on a 0×0
    // canvas if the pane is hidden) and again when ResizeObserver fires on reveal.
    draw();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bind);
  } else {
    bind();
  }
})();
