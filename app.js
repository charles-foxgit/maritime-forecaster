const BAND_HEAD =
  "22+ 22–18 18–16 16–14 14–12 12–10 10–8 8–6 6–4".split(" ");

const CHART_COLOR = "#3d9eff";

/** UTC labels consistent with the simulation year (Gregorian; see swell-engine leap note). */
const utcMonthDayHour = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function formatUtcMonthDayHour(year, month, day, hour) {
  const ms = Date.UTC(year, month - 1, day, hour, 0, 0);
  return `${utcMonthDayHour.format(ms)} UTC`;
}

let chartHsInstance = null;
let lastChartPayload = null; // { timeSteps, year }

function chartTimeMode() {
  const sel = document.getElementById("chart-timezone");
  const v = sel?.value;
  return v === "local" ? "local" : "utc";
}

function stepUtcDate(year, step) {
  return new Date(Date.UTC(year, step.month - 1, step.day, step.hour, 0, 0));
}

function fmtLocalMonthDayHour(d) {
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  return `${mm}/${dd} ${hh}`;
}

function fmtChartTimeLabel(year, step) {
  if (chartTimeMode() === "local") {
    return fmtLocalMonthDayHour(stepUtcDate(year, step));
  }
  return `${String(step.month).padStart(2, "0")}/${String(step.day).padStart(2, "0")} ${String(
    step.hour
  ).padStart(2, "0")}Z`;
}

function fmtChartTooltipTitle(year, step) {
  if (chartTimeMode() === "local") {
    const d = stepUtcDate(year, step);
    // Keep it simple and explicit about local vs UTC.
    return `${fmtLocalMonthDayHour(d)} (local)`;
  }
  return formatUtcMonthDayHour(year, step.month, step.day, step.hour);
}

function defaultFetch() {
  const now = new Date();
  const yearEl = document.getElementById("year");
  const y =
    yearEl && yearEl.value !== ""
      ? parseInt(yearEl.value, 10)
      : now.getUTCFullYear();
  const yOk = Number.isFinite(y) ? y : now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  return {
    fetchDate: `${yOk}-${m}-${d}`,
    fetchHour: now.getUTCHours(),
    u: 25,
    itd: 48,
    frontLat: 40,
    frontLon: -130,
    rearLat: 39,
    rearLon: -129,
    widthNm: 200,
    itf: 100,
  };
}

let fetchRows = [defaultFetch()];

function el(tag, attrs = {}, children = []) {
  const n = document.createElement(tag);
  Object.entries(attrs).forEach(([k, v]) => {
    if (k === "class") n.className = v;
    else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v !== null && v !== undefined) n.setAttribute(k, v);
  });
  children.forEach((c) => {
    if (typeof c === "string") n.appendChild(document.createTextNode(c));
    else if (c) n.appendChild(c);
  });
  return n;
}

function renderFetchForm() {
  const root = document.getElementById("fetches");
  root.replaceChildren();
  fetchRows.forEach((row, idx) => {
    const block = el("div", { class: "fetch-block" });
    const title =
      idx === 0
        ? "Fetch 1 — primary sea"
        : "Fetch 2 — continuation (builds on fetch 1’s final sea)";
    block.appendChild(el("h3", {}, [title]));
    block.appendChild(
      el("p", { class: "muted", style: "margin:0 0 0.75rem;font-size:0.88rem" }, [
        "UTC date & hour. Lat/lon: South and West negative.",
      ])
    );

    const g1 = el("div", { class: "grid grid-4" });
    [
      ["Date (UTC)", "fetchDate", row.fetchDate, "date"],
      ["Hour UTC", "fetchHour", row.fetchHour, "hour", 0, 23],
      ["Wind (kt)", "u", row.u, "num", 0, 80],
      ["Duration (h)", "itd", row.itd, "num", 0, 500],
      ["Transmission (%)", "itf", row.itf ?? 100, "num", 0, 100],
    ].forEach((def) => {
      const [lab, key, val, kind, mn, mx] = def;
      const input =
        kind === "date"
          ? el("input", {
              type: "date",
              "data-idx": String(idx),
              "data-key": key,
              value: val,
            })
          : el("input", {
              type: "number",
              "data-idx": String(idx),
              "data-key": key,
              value: val,
              min: mn !== undefined ? String(mn) : undefined,
              max: mx !== undefined ? String(mx) : undefined,
              step:
                key === "u" || key === "itd" || key === "fetchHour" || key === "itf" ? "1" : "any",
            });
      g1.appendChild(el("label", {}, [lab, input]));
    });
    block.appendChild(g1);

    const g2 = el("div", { class: "grid grid-4" });
    [
      ["Front of fetch — latitude °", "frontLat", row.frontLat],
      ["Front — longitude °", "frontLon", row.frontLon],
      ["Rear of fetch — latitude °", "rearLat", row.rearLat],
      ["Rear — longitude °", "rearLon", row.rearLon],
      ["Width across fetch (NM)", "widthNm", row.widthNm],
    ].forEach(([lab, key, val]) => {
      g2.appendChild(
        el("label", {}, [
          lab,
          el("input", {
            type: "number",
            "data-idx": String(idx),
            "data-key": key,
            value: val,
            step: "any",
          }),
        ])
      );
    });
    block.appendChild(g2);

    if (idx === 1) {
      const rm = el("button", { type: "button", class: "secondary" }, ["Remove fetch 2"]);
      rm.addEventListener("click", () => {
        fetchRows.splice(1, 1);
        renderFetchForm();
      });
      block.appendChild(el("div", { class: "actions" }, [rm]));
    }

    root.appendChild(block);
  });

  root.querySelectorAll("input[data-key]").forEach((inp) => {
    inp.addEventListener("change", () => {
      const i = +inp.dataset.idx;
      const key = inp.dataset.key;
      const raw = inp.value;
      fetchRows[i][key] = inp.type === "date" ? raw : parseFloat(raw);
    });
  });

  const addBtn = document.getElementById("add-fetch");
  if (addBtn) addBtn.disabled = fetchRows.length >= 2;
}

/**
 * Parse fetch date/time. The date’s calendar year must match `simulationYear` so it aligns
 * with leap logic in the spectral engine (same convention as the Year field).
 */
function parseUtcFetchDateParts(dateStr, hourUtc, simulationYear) {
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
      `Fetch date year (${y}) must match the simulation year (${simulationYear}). Update the date input or the Year field.`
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

function readConfig() {
  const year = parseInt(document.getElementById("year").value, 10);
  const fcLatDeg = parseFloat(document.getElementById("fc-lat").value);
  const fcLonDeg = parseFloat(document.getElementById("fc-lon").value);
  if (fetchRows.length > 2) throw new Error("At most two fetches are allowed.");
  const fetches = fetchRows.map((r) => {
    const { im, id, ih } = parseUtcFetchDateParts(r.fetchDate, r.fetchHour, year);
    const corners = expandSimpleFetchCornersDeg(
      r.frontLat,
      r.frontLon,
      r.rearLat,
      r.rearLon,
      r.widthNm
    );
    const itf = Math.min(100, Math.max(0, Math.round(Number(r.itf) || 100)));
    const primary = {
      im,
      id,
      ih,
      u: r.u,
      itd: r.itd,
      ...corners,
      wd1: r.widthNm,
      wd2: r.widthNm,
      itf,
    };
    return { primary, continuation: null };
  });
  const { firstFc, lastFc, startHourUtc, endHourUtc } = computeForecastWindowFromFetches(
    year,
    fcLatDeg,
    fcLonDeg,
    fetches
  );
  return { year, fcLatDeg, fcLonDeg, firstFc, lastFc, startHourUtc, endHourUtc, fetches };
}

function fmtFcUtc(fc, year) {
  return formatUtcMonthDayHour(year, fc.month, fc.day, fc.hour);
}

function renderSummary(summary) {
  const geo = document.getElementById("summary-geo");
  geo.replaceChildren();

  const es = summary.eventSummary;
  if (es) {
    const grid = el("div", { class: "event-summary-grid" });

    const hero = el("div", { class: "event-summary-hero" });
    hero.appendChild(el("div", { class: "event-summary-kicker" }, ["Sea at final fetch front (estimate)"]));
    hero.appendChild(
      el("div", { class: "event-summary-hs" }, [`${es.seaHsFtEst.toFixed(1)} ft`])
    );
    hero.appendChild(
      el("div", { class: "event-summary-sub" }, [es.limitingShort])
    );
    hero.appendChild(
      el("p", { class: "muted", style: "margin:0.5rem 0 0;font-size:0.82rem;line-height:1.45;max-width:40rem" }, [
        es.limitingDetail,
      ])
    );
    grid.appendChild(hero);

    const dir = el("div", { class: "event-summary-card" });
    dir.appendChild(el("div", { class: "event-summary-label" }, ["Swell direction (from)"]));
    dir.appendChild(
      el("div", { class: "event-summary-value" }, [
        `${es.directionLabel} · ${es.directionDeg}°`,
      ])
    );
    grid.appendChild(dir);

    const sp = el("div", { class: "event-summary-card" });
    sp.appendChild(el("div", { class: "event-summary-label" }, ["Directional spread"]));
    sp.appendChild(
      el("div", { class: "event-summary-value" }, [
        `${es.spreadFrom}°–${es.spreadTo}°`,
      ])
    );
    grid.appendChild(sp);

    const dec = el("div", { class: "event-summary-card" });
    dec.appendChild(el("div", { class: "event-summary-label" }, ["Decay distance to forecast point"]));
    dec.appendChild(
      el("div", { class: "event-summary-value" }, [`${es.decayFinalNm} NM`])
    );
    grid.appendChild(dec);

    const eff = el("div", { class: "event-summary-card" });
    eff.appendChild(el("div", { class: "event-summary-label" }, ["Effective fetch"]));
    eff.appendChild(
      el("div", { class: "event-summary-value" }, [`${es.effectiveFetchNm} NM`])
    );
    grid.appendChild(eff);

    const mode = el("div", { class: "event-summary-card event-summary-card-wide" });
    mode.appendChild(el("div", { class: "event-summary-label" }, ["Setup"]));
    mode.appendChild(
      el("div", { class: "event-summary-value" }, [
        es.fetchMode === "continuation"
          ? "Two-part event: second fetch continues the first (decayed energy carries forward)."
          : "Single fetch.",
      ])
    );
    grid.appendChild(mode);

    geo.appendChild(grid);
  }

  const foot = el("p", {
    class: "muted",
    style: "margin:1rem 0 0;font-size:0.82rem;max-width:42rem",
  });
  foot.appendChild(
    document.createTextNode(
      `Simulation window ${fmtFcUtc(summary.firstFc, summary.year)} → ${fmtFcUtc(summary.lastFc, summary.year)} · hourly UTC. `
    )
  );
  const se = summary.swellEventAtSite;
  if (
    se &&
    se.completeBelowHsFt != null &&
    se.peakHsFt != null &&
    se.energyFracOfPeak != null
  ) {
    foot.appendChild(
      document.createTextNode(
        `Series ends when swell at the site falls below ${(100 * se.energyFracOfPeak).toFixed(0)}% of peak energy (≈ ${se.completeBelowHsFt.toFixed(2)} ft Hₛ).`
      )
    );
  }
  geo.appendChild(foot);
}

function renderCharts(timeSteps, year) {
  lastChartPayload = { timeSteps, year };
  const fb = document.getElementById("chart-fallback");
  const chartHsEl = document.getElementById("chart-hs");
  if (typeof Chart === "undefined") {
    if (fb) fb.classList.remove("hidden");
    return;
  }
  if (fb) fb.classList.add("hidden");

  const labels = timeSteps.map((s) => fmtChartTimeLabel(year, s));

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

  if (chartHsInstance) chartHsInstance.destroy();

  chartHsInstance = new Chart(chartHsEl, {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "Swell height (decayed, hourly)",
          data: totalHs,
          borderColor: CHART_COLOR,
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
              if (!items || !items.length) return "";
              const s = timeSteps[items[0].dataIndex];
              if (!s) return "";
              return fmtChartTooltipTitle(year, s);
            },
            label: (item) => {
              const v = item.raw;
              if (v == null || !Number.isFinite(v)) return "";
              return `Swell height: ${Number(v).toFixed(2)} ft`;
            },
            afterLabel: (item) => {
              const s = timeSteps[item.dataIndex];
              if (!s || !s.total) return "";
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
}

function renderTables(timeSteps, year) {
  const wrap = document.getElementById("tables");
  wrap.replaceChildren();
  const fetchNums = new Set();
  timeSteps.forEach((s) => s.byFetch.forEach((b) => fetchNums.add(b.fetchNum)));
  const sortedFetches = [...fetchNums].sort((a, b) => a - b);

  const headCells = [
    el("th", {}, ["UTC"]),
    ...sortedFetches.map((fn) => el("th", {}, [`F${fn} Hs`])),
    el("th", {}, ["Total Hs"]),
    el("th", {}, ["Hs arr"]),
    el("th", {}, ["T₀"]),
    el("th", {}, ["Tₘₒd"]),
    ...BAND_HEAD.map((b) => el("th", {}, [b])),
  ];
  const table = el("table");
  const thead = el("thead");
  thead.appendChild(el("tr", {}, headCells));
  table.appendChild(thead);
  const tb = el("tbody");

  timeSteps.forEach((step) => {
    const utc = formatUtcMonthDayHour(year, step.month, step.day, step.hour);
    const tr = el("tr");
    tr.appendChild(el("td", {}, [utc]));
    sortedFetches.forEach((fn) => {
      const row = step.byFetch.find((x) => x.fetchNum === fn);
      tr.appendChild(el("td", {}, [row ? row.sigh.toFixed(1) : "—"]));
    });
    if (step.total) {
      tr.appendChild(el("td", {}, [step.total.sigh.toFixed(1)]));
      tr.appendChild(
        el("td", {}, [
          step.total.sighArrival != null ? step.total.sighArrival.toFixed(1) : "—",
        ])
      );
      tr.appendChild(el("td", {}, [step.total.t0.toFixed(1)]));
      tr.appendChild(el("td", {}, [step.total.tmod.toFixed(1)]));
      step.total.bands.forEach((v) => tr.appendChild(el("td", {}, [String(v)])));
    } else {
      tr.appendChild(el("td", {}, ["—"]));
      tr.appendChild(el("td", {}, ["—"]));
      tr.appendChild(el("td", {}, ["—"]));
      tr.appendChild(el("td", {}, ["—"]));
      BAND_HEAD.forEach(() => tr.appendChild(el("td", {}, ["—"])));
    }
    tb.appendChild(tr);
  });
  table.appendChild(tb);
  const tw = el("div", { class: "table-wrap" });
  tw.appendChild(table);
  wrap.appendChild(tw);
}

function initDefaults() {
  const now = new Date();
  const y = now.getUTCFullYear();
  document.getElementById("year").value = String(y);
  document.getElementById("fc-lat").value = "33.9";
  document.getElementById("fc-lon").value = "-118.4";
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  fetchRows[0].fetchDate = `${y}-${m}-${d}`;
}

document.getElementById("add-fetch").addEventListener("click", () => {
  if (fetchRows.length >= 2) return;
  fetchRows.push(defaultFetch());
  renderFetchForm();
});

document.getElementById("run-btn").addEventListener("click", () => {
  const err = document.getElementById("form-error");
  err.classList.add("hidden");
  try {
    const cfg = readConfig();
    if (cfg.fetches.length < 1) throw new Error("Add at least one fetch.");
    const out = runSwellModel(cfg);
    document.getElementById("results").classList.remove("hidden");
    renderSummary(out.summary);
    renderCharts(out.timeSteps, out.summary.year);
    renderTables(out.timeSteps, out.summary.year);
    const hourlyWrap = document.getElementById("hourly-wrap");
    const toggle = document.getElementById("toggle-hourly");
    if (hourlyWrap) {
      hourlyWrap.classList.add("hidden");
    }
    if (toggle) toggle.textContent = "Show hourly spectral table";
  } catch (e) {
    err.textContent = e.message || String(e);
    err.classList.remove("hidden");
  }
});

document.getElementById("toggle-hourly")?.addEventListener("click", () => {
  const hourlyWrap = document.getElementById("hourly-wrap");
  const toggle = document.getElementById("toggle-hourly");
  if (!hourlyWrap || !toggle) return;
  hourlyWrap.classList.toggle("hidden");
  const hidden = hourlyWrap.classList.contains("hidden");
  toggle.textContent = hidden ? "Show hourly spectral table" : "Hide hourly spectral table";
});

document.getElementById("chart-timezone")?.addEventListener("change", () => {
  if (!lastChartPayload) return;
  renderCharts(lastChartPayload.timeSteps, lastChartPayload.year);
});

initDefaults();
renderFetchForm();
