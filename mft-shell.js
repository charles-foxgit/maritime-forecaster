/**
 * Maritime Forecaster Toolbox — show one tool at a time (home vs workspace).
 * Does not alter model scripts; only toggles layout visibility.
 */
(function () {
  const TOOL_TITLES = {
    "spectral-swell": "Spectral Swell Model",
    nearshore: "Nearshore",
    "wind-wave-forecast": "Wind Wave",
    "hurricane-wave-forecast": "Hurricane Model",
    "sand-transport": "Sand Transport",
    "drift-module": "Drift Module",
    "wave-orbitals": "Wave Orbitals",
  };

  function openTool(toolId) {
    const home = document.querySelector(".mft-home");
    const ws = document.getElementById("mft-workspace");
    if (!home || !ws) return;

    document.querySelectorAll(".mft-tool-pane").forEach((pane) => {
      pane.classList.toggle("is-active", pane.id === toolId);
    });

    const lab = document.getElementById("mft-workspace-label");
    if (lab) lab.textContent = TOOL_TITLES[toolId] || "";

    ws.classList.remove("hidden");
    ws.setAttribute("aria-hidden", "false");
    home.classList.add("hidden");
    home.setAttribute("aria-hidden", "true");

    window.scrollTo(0, 0);

    const target = document.getElementById(toolId);
    if (target && typeof target.focus === "function") {
      try {
        target.focus({ preventScroll: true });
      } catch {
        target.focus();
      }
    }
  }

  function goHome() {
    const home = document.querySelector(".mft-home");
    const ws = document.getElementById("mft-workspace");
    if (!home || !ws) return;

    document.querySelectorAll(".mft-tool-pane").forEach((pane) => pane.classList.remove("is-active"));

    const lab = document.getElementById("mft-workspace-label");
    if (lab) lab.textContent = "";

    ws.classList.add("hidden");
    ws.setAttribute("aria-hidden", "true");
    home.classList.remove("hidden");
    home.setAttribute("aria-hidden", "false");

    window.scrollTo(0, 0);
  }

  function bind() {
    document.querySelectorAll("[data-mft-tool]").forEach((el) => {
      el.addEventListener("click", () => {
        const id = el.getAttribute("data-mft-tool");
        if (id) openTool(id);
      });
    });

    document.querySelectorAll("[data-mft-home]").forEach((el) => {
      el.addEventListener("click", goHome);
    });

    document.getElementById("mft-back-home")?.addEventListener("click", goHome);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bind);
  } else {
    bind();
  }
})();
