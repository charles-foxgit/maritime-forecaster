/**
 * Nearshore Image Analyzer — drop/drag/paste/import an image and annotate it
 * with lines and arrows to map the surf zone. Includes an Angle tool that
 * reads the relative angle from a reference line — useful for picking
 * "wave angle to bathymetry" and "breaking angle" values for the Nearshore inputs.
 *
 * All shape coordinates are stored in **image-pixel space** (canvas.width /
 * canvas.height). The canvas is then scaled by CSS for display, so hit tests
 * and rendering remain consistent regardless of viewport size.
 */
(function () {
  const DEFAULT_W = 1100;
  const DEFAULT_H = 620;
  const SHAPE_HIT_PX_CSS = 8; // distance in CSS pixels to count as "hit on line"
  const HANDLE_HIT_PX_CSS = 12;

  const state = {
    img: null,
    shapes: [],
    tool: "select",
    color: "#ffcc33",
    width: 3,
    selectedIdx: -1,
    referenceIdx: -1,
    drawing: null, // shape being drawn
    drag: null, // { kind:'move'|'endpoint', idx, handle, lastX, lastY }
    pendingAngle: null, // { from, to, angle } ghost preview for Angle tool
    zoom: 1, // user zoom factor (1 = fit to view)
    panX: 0, // pan offset in stage CSS pixels, applied on top of fit + center
    panY: 0,
    spaceHeld: false,
    panDrag: null, // { lastClientX, lastClientY }
  };

  const ZOOM_MIN = 0.1;
  const ZOOM_MAX = 12;
  const ZOOM_STEP = 1.25;

  function $(id) {
    return document.getElementById(id);
  }

  function getImgPoint(evt) {
    const canvas = $("nia-canvas");
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return { x: 0, y: 0 };
    const sx = (evt.clientX - rect.left) / rect.width;
    const sy = (evt.clientY - rect.top) / rect.height;
    return { x: sx * canvas.width, y: sy * canvas.height };
  }

  function cssToImgScale() {
    const canvas = $("nia-canvas");
    const rect = canvas.getBoundingClientRect();
    return rect.width > 0 ? canvas.width / rect.width : 1;
  }

  // ---------- Viewport (fit + zoom + pan) ----------

  // Compute the fit scale that would make the canvas exactly fit the stage at zoom = 1.
  function computeFitScale() {
    const canvas = $("nia-canvas");
    const stage = $("nia-stage");
    if (!canvas || !stage) return 1;
    const sw = stage.clientWidth;
    const sh = stage.clientHeight;
    if (sw <= 0 || sh <= 0 || canvas.width <= 0 || canvas.height <= 0) return 1;
    return Math.min(sw / canvas.width, sh / canvas.height);
  }

  // Apply current zoom + pan to the canvas element's CSS size & position.
  function applyViewport() {
    const canvas = $("nia-canvas");
    const stage = $("nia-stage");
    if (!canvas || !stage) return;
    const sw = stage.clientWidth;
    const sh = stage.clientHeight;
    const fit = computeFitScale();
    const dispW = canvas.width * fit * state.zoom;
    const dispH = canvas.height * fit * state.zoom;
    const left = (sw - dispW) / 2 + state.panX;
    const top = (sh - dispH) / 2 + state.panY;
    canvas.style.width = `${dispW}px`;
    canvas.style.height = `${dispH}px`;
    canvas.style.left = `${left}px`;
    canvas.style.top = `${top}px`;
    const readout = $("nia-zoom-readout");
    if (readout) readout.textContent = `${Math.round(state.zoom * 100)}%`;
    if (typeof updateScaleCalibrationUI === "function" && getFtPerPixel() != null) {
      updateScaleCalibrationUI();
    }
  }

  // Set zoom while keeping a given stage-relative point under the cursor stationary.
  function setZoomAt(newZoom, stageX, stageY) {
    newZoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, newZoom));
    if (newZoom === state.zoom) return;
    const canvas = $("nia-canvas");
    const stage = $("nia-stage");
    if (!canvas || !stage) {
      state.zoom = newZoom;
      applyViewport();
      return;
    }
    const sw = stage.clientWidth;
    const sh = stage.clientHeight;
    const fit = computeFitScale();
    const oldDispW = canvas.width * fit * state.zoom;
    const oldDispH = canvas.height * fit * state.zoom;
    const oldLeft = (sw - oldDispW) / 2 + state.panX;
    const oldTop = (sh - oldDispH) / 2 + state.panY;
    // The point (stageX, stageY) on the canvas in image coords:
    // imgX = (stageX - oldLeft) / oldDispW * canvas.width  -- unchanged after zoom
    const k = newZoom / state.zoom;
    const newDispW = oldDispW * k;
    const newDispH = oldDispH * k;
    const newLeft = stageX - k * (stageX - oldLeft);
    const newTop = stageY - k * (stageY - oldTop);
    state.zoom = newZoom;
    state.panX = newLeft - (sw - newDispW) / 2;
    state.panY = newTop - (sh - newDispH) / 2;
    applyViewport();
  }

  function fitToView() {
    state.zoom = 1;
    state.panX = 0;
    state.panY = 0;
    applyViewport();
  }

  function distPointToSegment(p, a, b) {
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const wx = p.x - a.x;
    const wy = p.y - a.y;
    const c1 = vx * wx + vy * wy;
    if (c1 <= 0) return Math.hypot(wx, wy);
    const c2 = vx * vx + vy * vy;
    if (c2 <= c1) return Math.hypot(p.x - b.x, p.y - b.y);
    const t = c1 / c2;
    return Math.hypot(p.x - (a.x + t * vx), p.y - (a.y + t * vy));
  }

  function hitTest(p) {
    const s = cssToImgScale();
    const handleHit = HANDLE_HIT_PX_CSS * s;
    const lineHit = SHAPE_HIT_PX_CSS * s;
    for (let i = state.shapes.length - 1; i >= 0; i--) {
      const sh = state.shapes[i];
      const d1 = Math.hypot(p.x - sh.x1, p.y - sh.y1);
      const d2 = Math.hypot(p.x - sh.x2, p.y - sh.y2);
      if (d1 <= handleHit && d1 <= d2) return { idx: i, handle: 1 };
      if (d2 <= handleHit) return { idx: i, handle: 2 };
    }
    for (let i = state.shapes.length - 1; i >= 0; i--) {
      const sh = state.shapes[i];
      if (
        distPointToSegment(p, { x: sh.x1, y: sh.y1 }, { x: sh.x2, y: sh.y2 }) <=
        lineHit
      )
        return { idx: i, handle: 0 };
    }
    return null;
  }

  // ---------- Endpoint snapping & angle constraint (image pixel space) ----------
  //
  // When refining a scale reference on the same object at a different zoom,
  // people instinctively click "near" the previous endpoint. Snapping makes
  // that intent exact and zoom-independent: the snap radius is specified in
  // CSS pixels, converted to image pixels via cssToImgScale(), so a 10 px
  // visual gap behaves the same at 50% zoom and 800% zoom.

  const SNAP_RADIUS_CSS = 10;

  /**
   * Returns a point snapped to the nearest endpoint of an existing shape
   * within SNAP_RADIUS_CSS (in CSS pixels), or the original point if none
   * are close enough. Optionally skips a particular shape index (e.g. the
   * shape currently being drawn).
   */
  function snapToEndpoint(p, opts = {}) {
    const skipIdx = opts.skipIdx ?? -1;
    const onlyTypes = opts.onlyTypes || null; // array of shape.type strings, or null = all
    const radiusImg = SNAP_RADIUS_CSS * cssToImgScale();
    let best = null;
    let bestD = radiusImg;
    for (let i = 0; i < state.shapes.length; i++) {
      if (i === skipIdx) continue;
      const sh = state.shapes[i];
      if (onlyTypes && !onlyTypes.includes(sh.type)) continue;
      const d1 = Math.hypot(p.x - sh.x1, p.y - sh.y1);
      if (d1 < bestD) {
        bestD = d1;
        best = { x: sh.x1, y: sh.y1 };
      }
      const d2 = Math.hypot(p.x - sh.x2, p.y - sh.y2);
      if (d2 < bestD) {
        bestD = d2;
        best = { x: sh.x2, y: sh.y2 };
      }
    }
    return best || p;
  }

  /**
   * Constrains the end point of a segment to multiples of 45° from the start,
   * preserving the cursor's distance. Used while the user holds Shift.
   */
  function constrainTo45(x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 0.0001) return { x: x2, y: y2 };
    const ang = Math.atan2(dy, dx);
    const step = Math.PI / 4;
    const snap = Math.round(ang / step) * step;
    return { x: x1 + Math.cos(snap) * len, y: y1 + Math.sin(snap) * len };
  }

  // ---------- Scale reference + relative measure (image pixel space; zoom-independent) ----------

  function pixelDistance(sh) {
    return Math.hypot(sh.x2 - sh.x1, sh.y2 - sh.y1);
  }

  /** Feet per image pixel from the most recently defined valid scale reference, or null. */
  function getFtPerPixel() {
    for (let i = state.shapes.length - 1; i >= 0; i--) {
      const s = state.shapes[i];
      if (s.type !== "scaleRef") continue;
      const px = pixelDistance(s);
      if (px < 1e-6) continue;
      const L = Number(s.lengthFt);
      if (Number.isFinite(L) && L > 0) return L / px;
    }
    return null;
  }

  function formatScaleRefLabel(sh) {
    const px = pixelDistance(sh);
    const L = Number(sh.lengthFt);
    if (!Number.isFinite(L) || L <= 0) return `${px.toFixed(0)} px → set ft`;
    return `${L.toFixed(1)} ft / ${px.toFixed(0)} px`;
  }

  function formatMeasureLabel(sh) {
    const px = pixelDistance(sh);
    const fpp = getFtPerPixel();
    if (fpp == null) return `${px.toFixed(0)} px (no scale)`;
    return `${(px * fpp).toFixed(1)} ft`;
  }

  function activeScaleRefIndex() {
    if (state.selectedIdx >= 0 && state.shapes[state.selectedIdx]?.type === "scaleRef") {
      return state.selectedIdx;
    }
    for (let i = state.shapes.length - 1; i >= 0; i--) {
      if (state.shapes[i].type === "scaleRef") return i;
    }
    return -1;
  }

  function syncScaleRefInput() {
    const inp = $("nia-ref-length");
    const btn = $("nia-apply-scale-cal");
    if (!inp || !btn) return;
    inp.disabled = false;
    const idx = activeScaleRefIndex();
    const typed = parseFloat(inp.value);
    const typedValid = Number.isFinite(typed) && typed > 0;
    if (idx < 0) {
      if (document.activeElement !== inp) inp.value = inp.value || "";
      btn.disabled = true;
      return;
    }
    const sh = state.shapes[idx];
    const L = Number(sh.lengthFt);
    if (document.activeElement !== inp) {
      inp.value = Number.isFinite(L) && L > 0 ? String(L) : (inp.value || "");
    }
    btn.disabled = !typedValid && !(Number.isFinite(L) && L > 0);
  }

  function updateScaleCalibrationUI() {
    syncScaleRefInput();
    const readout = $("nia-scale-readout");
    if (!readout) return;
    const fpp = getFtPerPixel();
    if (fpp == null) {
      readout.textContent =
        activeScaleRefIndex() >= 0
          ? "Enter the real-world length of the cyan reference segment (feet), then Apply scale. Then use Measure for other spans."
          : "No scale yet: draw Scale cal on a known distance, enter feet, Apply scale — then Measure (lengths stay correct when zooming).";
      return;
    }
    const idx = activeScaleRefIndex();
    const sh = idx >= 0 ? state.shapes[idx] : null;
    const pxPerFt = 1 / fpp;
    const cssPerImg = 1 / cssToImgScale(); // CSS pixels per image pixel at current zoom
    const cssPxPerFt = pxPerFt * cssPerImg;
    const refTxt = sh
      ? ` (ref: ${Number(sh.lengthFt).toFixed(2)} ft / ${pixelDistance(sh).toFixed(1)} img px)`
      : "";
    readout.textContent =
      `Scale active: 1 ft = ${pxPerFt.toFixed(2)} image px  ·  ${cssPxPerFt.toFixed(1)} screen px @ ${Math.round(state.zoom * 100)}%${refTxt}. Measurements use image pixels — they don’t change with zoom.`;
  }

  function applyScaleRef() {
    const v = parseFloat($("nia-ref-length")?.value);
    if (!Number.isFinite(v) || v <= 0) {
      setStatus("Enter a positive reference length in feet.");
      return;
    }
    const idx = activeScaleRefIndex();
    if (idx < 0) {
      setStatus("Draw a Scale cal line on the image first, then Apply scale.");
      return;
    }
    state.shapes[idx].lengthFt = v;
    setStatus(`Scale set: reference = ${v.toFixed(1)} ft. Draw Measure lines for other distances.`);
    updateScaleCalibrationUI();
    render();
  }

  function clearScaleCalibration() {
    state.shapes = state.shapes.filter((s) => s.type !== "scaleRef" && s.type !== "measure");
    state.selectedIdx = -1;
    state.referenceIdx = -1;
    setStatus("Scale reference and measure lines cleared.");
    updateScaleCalibrationUI();
    render();
  }

  function setStatus(msg) {
    const el = $("nia-status");
    if (el) el.textContent = msg;
  }

  // ---------- Slope helpers (calibrated by user-entered distance + depths) ----------
  //
  // Image pixels carry no real-world scale unless the image is georeferenced,
  // so every slope shape stores three user-supplied numbers:
  //   shape.run     = real-world horizontal distance between endpoints A and B
  //   shape.depthA  = depth at endpoint A
  //   shape.depthB  = depth at endpoint B
  // Slope = |depthB − depthA| / run. Units must be consistent (e.g., feet).

  function computeSlope(shape) {
    const run = Number(shape.run);
    const dA = Number(shape.depthA);
    const dB = Number(shape.depthB);
    if (
      !Number.isFinite(run) ||
      run <= 0 ||
      !Number.isFinite(dA) ||
      !Number.isFinite(dB)
    ) {
      return { ratio: null, angleDeg: null, rise: null };
    }
    const rise = Math.abs(dB - dA);
    const ratio = rise / run;
    const angleDeg = (Math.atan(ratio) * 180) / Math.PI;
    return { ratio, angleDeg, rise };
  }

  function fmtSlopeLabel(shape) {
    const { ratio, angleDeg } = computeSlope(shape);
    if (ratio == null) return "rise/run ?";
    return `${ratio.toFixed(3)} (${angleDeg.toFixed(1)}°)`;
  }

  function activeSlopeIndex() {
    if (
      state.selectedIdx >= 0 &&
      state.shapes[state.selectedIdx]?.type === "slope"
    ) {
      return state.selectedIdx;
    }
    for (let i = state.shapes.length - 1; i >= 0; i--) {
      if (state.shapes[i].type === "slope") return i;
    }
    return -1;
  }

  function syncSlopeInputsFromShape() {
    const dEl = $("nia-slope-distance");
    const aEl = $("nia-slope-depthA");
    const bEl = $("nia-slope-depthB");
    if (!dEl || !aEl || !bEl) return;
    const idx = activeSlopeIndex();
    if (idx < 0) {
      dEl.value = "";
      aEl.value = "";
      bEl.value = "";
      dEl.disabled = aEl.disabled = bEl.disabled = true;
      return;
    }
    const sh = state.shapes[idx];
    dEl.value = Number.isFinite(sh.run) ? String(sh.run) : "";
    aEl.value = Number.isFinite(sh.depthA) ? String(sh.depthA) : "";
    bEl.value = Number.isFinite(sh.depthB) ? String(sh.depthB) : "";
    dEl.disabled = aEl.disabled = bEl.disabled = false;
  }

  function writeInputsToActiveShape() {
    const idx = activeSlopeIndex();
    if (idx < 0) return;
    const sh = state.shapes[idx];
    const parse = (id) => {
      const el = $(id);
      const v = parseFloat(el && el.value);
      return Number.isFinite(v) ? v : NaN;
    };
    sh.run = parse("nia-slope-distance");
    sh.depthA = parse("nia-slope-depthA");
    sh.depthB = parse("nia-slope-depthB");
    sh.angleLabel = fmtSlopeLabel(sh);
  }

  function updateSlopeRowUI() {
    syncSlopeInputsFromShape();
    const btn = $("nia-apply-slope");
    const readout = $("nia-slope-readout");
    if (!btn || !readout) return;
    const idx = activeSlopeIndex();
    if (idx < 0) {
      btn.disabled = true;
      readout.textContent =
        "Draw a Slope line between two points on the image, then enter the real-world distance and the depth at each endpoint.";
      return;
    }
    const sh = state.shapes[idx];
    const which = state.selectedIdx === idx ? "Selected slope" : "Latest slope";
    const { ratio, angleDeg, rise } = computeSlope(sh);
    if (ratio == null) {
      btn.disabled = true;
      readout.textContent = `${which}: enter Distance, Depth A, and Depth B to compute slope.`;
      return;
    }
    btn.disabled = false;
    readout.textContent =
      `${which}: rise ${rise.toFixed(2)} / run ${sh.run.toFixed(2)} = ` +
      `${ratio.toFixed(3)}  (${angleDeg.toFixed(1)}° from horizontal)`;
  }

  function applySlopeToBeachInput() {
    const idx = activeSlopeIndex();
    if (idx < 0) return;
    const sh = state.shapes[idx];
    const { ratio } = computeSlope(sh);
    if (ratio == null) return;
    // Beach Slope is constrained to 0.01–0.1 in nearshore.js; clamp loudly so the user knows.
    const clamped = Math.max(0.01, Math.min(0.1, ratio));
    const input = document.getElementById("ns-beach-slope");
    if (input) {
      input.value = clamped.toFixed(3);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      if (Math.abs(clamped - ratio) > 1e-6) {
        setStatus(
          `Beach slope set to ${clamped.toFixed(3)} (clamped from ${ratio.toFixed(3)} to the 0.01–0.1 valid range).`
        );
      } else {
        setStatus(`Beach slope set to ${clamped.toFixed(3)} from the slope line.`);
      }
      input.focus();
    }
  }

  /** Prefer a plain Line/Arrow as angle reference; else last Slope; else top-most segment on stack. */
  function defaultAngleReferenceIndex() {
    const n = state.shapes.length;
    if (n === 0) return -1;
    for (let i = n - 1; i >= 0; i--) {
      const ty = state.shapes[i].type;
      if (ty === "line" || ty === "arrow") return i;
    }
    for (let i = n - 1; i >= 0; i--) {
      if (state.shapes[i].type === "slope") return i;
    }
    return n - 1;
  }

  function setTool(t) {
    state.tool = t;
    state.drawing = null;
    state.pendingAngle = null;
    document.querySelectorAll(".nia-tool").forEach((b) => {
      b.classList.toggle("is-active", b.getAttribute("data-tool") === t);
    });
    const stage = $("nia-stage");
    if (stage) stage.style.cursor = t === "select" ? "default" : "crosshair";
    if (t === "angle") {
      if (state.referenceIdx < 0 && state.shapes.length > 0) {
        state.referenceIdx = defaultAngleReferenceIndex();
        setStatus(
          "Angle tool: reference is the latest Line/Arrow if any, otherwise the top segment. " +
            "Hover to read angles; click any segment to change reference."
        );
      } else if (state.referenceIdx >= 0) {
        setStatus("Angle tool: hover to read angles from the reference. Click a segment to change reference.");
      } else {
        setStatus("Angle tool: draw a Line/Arrow first, then it will be used as the reference.");
      }
    } else if (t === "line" || t === "arrow") {
      setStatus(`${t === "line" ? "Line" : "Arrow"} tool: click and drag to draw.`);
    } else if (t === "slope") {
      setStatus(
        "Slope tool: drag along a beach face or contour. Rise/run is computed live; " +
          "click \u201CUse as Beach Slope\u201D to apply it above."
      );
    } else if (t === "scalecal") {
      setStatus(
        "Scale cal: drag along something with a known real-world length (jetty, scale bar, chart grid). " +
          "Zoom in first for the best precision. Hold Shift to lock to 0/45/90°; snaps to existing endpoints. " +
          "Enter the length in feet and Apply scale."
      );
    } else if (t === "measure") {
      setStatus(
        getFtPerPixel() != null
          ? "Measure: drag a line; distance in feet shows from the scale reference. Hold Shift to lock to 0/45/90°; snaps to existing endpoints. Zoom changes nothing."
          : "Measure: set a Scale cal line and Apply scale first."
      );
    } else {
      setStatus("Select tool: click a shape to select; drag body to move; drag endpoint to reshape; Delete removes.");
    }
    render();
  }

  // ---------- Image loading ----------

  function loadImageFromBlobOrUrl(src) {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const hadShapes = state.shapes.length > 0;
      state.img = img;
      state.shapes = [];
      state.selectedIdx = -1;
      state.referenceIdx = -1;
      state.pendingAngle = null;
      const canvas = $("nia-canvas");
      canvas.width = img.naturalWidth || DEFAULT_W;
      canvas.height = img.naturalHeight || DEFAULT_H;
      $("nia-stage").classList.add("has-image");
      setStatus(
        `Loaded ${img.naturalWidth}×${img.naturalHeight}px image.` +
          (hadShapes ? " Previous shapes cleared." : " Pick a tool to start drawing.")
      );
      fitToView();
      updateSlopeRowUI();
      updateScaleCalibrationUI();
      render();
    };
    img.onerror = () => setStatus("Could not load that image.");
    img.src = src;
  }

  function loadFile(file) {
    if (!file) return;
    if (!file.type || !file.type.startsWith("image/")) {
      setStatus("That file is not an image.");
      return;
    }
    const url = URL.createObjectURL(file);
    loadImageFromBlobOrUrl(url);
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  function removeImage() {
    state.img = null;
    $("nia-stage").classList.remove("has-image");
    const canvas = $("nia-canvas");
    canvas.width = DEFAULT_W;
    canvas.height = DEFAULT_H;
    setStatus("Image removed. Shapes preserved on the blank canvas.");
    fitToView();
    updateScaleCalibrationUI();
    render();
  }

  // ---------- Rendering ----------

  function render() {
    const canvas = $("nia-canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (state.img) {
      ctx.drawImage(state.img, 0, 0, canvas.width, canvas.height);
    } else {
      ctx.fillStyle = "#0a1726";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    state.placedBoxes = [];
    state.shapes.forEach((s) => {
      if (s.type === "slope") {
        state.placedBoxes.push(endpointPillRect(s, "A"));
        state.placedBoxes.push(endpointPillRect(s, "B"));
      }
    });

    state.shapes.forEach((s, i) =>
      drawShape(ctx, s, i === state.selectedIdx, i === state.referenceIdx, false)
    );
    if (state.drawing) drawShape(ctx, state.drawing, false, false, true);
    if (state.tool === "angle" && state.pendingAngle && state.referenceIdx >= 0) {
      drawAngleGhost(ctx, state.pendingAngle);
    }
  }

  function chipMetrics(ctx, text) {
    ctx.save();
    ctx.font = "600 16px DM Sans, sans-serif";
    const tw = ctx.measureText(text).width;
    ctx.restore();
    return { w: tw + 12, h: 22 };
  }

  function rectsOverlap(a, b, pad = 3) {
    return !(
      a.x + a.w + pad < b.x ||
      b.x + b.w + pad < a.x ||
      a.y + a.h + pad < b.y ||
      b.y + b.h + pad < a.y
    );
  }

  function clampBoxToCanvas(box) {
    const canvas = $("nia-canvas");
    if (!canvas) return box;
    const cw = canvas.width;
    const ch = canvas.height;
    return {
      x: Math.max(2, Math.min(cw - box.w - 2, box.x)),
      y: Math.max(2, Math.min(ch - box.h - 2, box.y)),
      w: box.w,
      h: box.h,
    };
  }

  function endpointPillRect(s, which) {
    const isA = which === "A";
    const ax = isA ? s.x1 : s.x2;
    const ay = isA ? s.y1 : s.y2;
    const ox = isA ? s.x2 : s.x1;
    const oy = isA ? s.y2 : s.y1;
    const dx = ax - ox;
    const dy = ay - oy;
    const len = Math.hypot(dx, dy);
    const off = 16 + Math.max(0, s.width * 1.2);
    const lx = len > 0.001 ? ax + (dx / len) * off : ax;
    const ly = len > 0.001 ? ay + (dy / len) * off : ay;
    const r = Math.max(10, s.width * 2 + 6);
    return { x: lx - r, y: ly - r, w: r * 2, h: r * 2 };
  }

  /**
   * Place a chip near a segment so it (a) doesn't collide with anything already drawn,
   * (b) sits perpendicular to the segment, and (c) stays inside the canvas.
   * Returns { box, anchor } in image coordinates.
   */
  function placeChipNearLine(ctx, s, text, opts = {}) {
    const m = chipMetrics(ctx, text);
    const dx = s.x2 - s.x1;
    const dy = s.y2 - s.y1;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;

    const ts = [0.5, 0.4, 0.6, 0.3, 0.7, 0.22, 0.78];
    const offsets = [14, 22, 32, 46, 64, 90, 120];
    const preferSide = opts.preferSide || -1;
    const signs = [preferSide, -preferSide];

    for (const off of offsets) {
      for (const t of ts) {
        const bx = s.x1 + dx * t;
        const by = s.y1 + dy * t;
        for (const sign of signs) {
          const cx = bx + nx * off * sign;
          const cy = by + ny * off * sign;
          const box = clampBoxToCanvas({
            x: cx - m.w / 2,
            y: cy - m.h / 2,
            w: m.w,
            h: m.h,
          });
          const collide = state.placedBoxes.some((o) => rectsOverlap(box, o));
          if (!collide) return { box, anchor: { x: bx, y: by } };
        }
      }
    }
    const mx = (s.x1 + s.x2) / 2;
    const my = (s.y1 + s.y2) / 2;
    return {
      box: clampBoxToCanvas({ x: mx + 8, y: my - m.h - 4, w: m.w, h: m.h }),
      anchor: { x: mx, y: my },
    };
  }

  function drawChipAtBox(ctx, text, box, color, anchor) {
    if (anchor) {
      const cx = box.x + box.w / 2;
      const cy = box.y + box.h / 2;
      const d = Math.hypot(cx - anchor.x, cy - anchor.y);
      if (d > 24) {
        ctx.save();
        ctx.globalAlpha = 0.6;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(anchor.x, anchor.y);
        ctx.lineTo(cx, cy);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        ctx.restore();
      }
    }
    ctx.save();
    ctx.font = "600 16px DM Sans, sans-serif";
    ctx.fillStyle = color;
    ctx.strokeStyle = "rgba(0,0,0,0.55)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.w, box.h);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#1a1200";
    ctx.textBaseline = "middle";
    ctx.fillText(text, box.x + 6, box.y + box.h / 2);
    ctx.textBaseline = "alphabetic";
    ctx.restore();
  }

  function drawShape(ctx, s, selected, isRef, isPreview) {
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (isRef) {
      ctx.strokeStyle = "rgba(255,255,255,0.35)";
      ctx.lineWidth = s.width + 6;
      ctx.beginPath();
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
      ctx.stroke();
    }

    ctx.strokeStyle = s.color;
    ctx.lineWidth = s.width;
    if (isPreview) ctx.setLineDash([s.width * 2.5, s.width * 1.5]);

    if (s.type === "scaleRef") {
      ctx.save();
      ctx.setLineDash(isPreview ? [5, 4] : [8, 5]);
      ctx.strokeStyle = "#38f9d7";
      ctx.lineWidth = Math.max(s.width || 2, 2);
      ctx.beginPath();
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    } else if (s.type === "line" || s.type === "arrow" || s.type === "slope" || s.type === "measure") {
      ctx.beginPath();
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
      ctx.stroke();
      if (s.type === "arrow") drawArrowHead(ctx, s.x1, s.y1, s.x2, s.y2, s.width, s.color);
    }
    ctx.setLineDash([]);

    if (s.type === "slope") {
      // Auxiliary rise/run right-triangle indicator
      ctx.save();
      ctx.strokeStyle = s.color;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = Math.max(1, s.width * 0.5);
      ctx.setLineDash([8, 5]);
      ctx.beginPath();
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y1);
      ctx.lineTo(s.x2, s.y2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      // Small right-angle marker at the corner
      const sgnX = Math.sign(s.x2 - s.x1) || 1;
      const sgnY = Math.sign(s.y2 - s.y1) || 1;
      const m = Math.max(6, s.width * 2);
      ctx.beginPath();
      ctx.moveTo(s.x2 - sgnX * m, s.y1);
      ctx.lineTo(s.x2 - sgnX * m, s.y1 + sgnY * m);
      ctx.lineTo(s.x2, s.y1 + sgnY * m);
      ctx.stroke();
      // "Δdepth" and "distance" mini-labels along the legs of the triangle
      ctx.font = "500 11px DM Sans, sans-serif";
      ctx.fillStyle = s.color;
      ctx.globalAlpha = 0.85;
      const runMidX = (s.x1 + s.x2) / 2;
      ctx.textAlign = "center";
      ctx.fillText("distance", runMidX, s.y1 - 4 * sgnY);
      const riseMidY = (s.y1 + s.y2) / 2;
      ctx.textAlign = sgnX > 0 ? "left" : "right";
      ctx.fillText("Δdepth", s.x2 + 4 * sgnX, riseMidY);
      ctx.textAlign = "left";
      ctx.globalAlpha = 1;
      ctx.restore();
    }

    let chipText = null;
    let chipColor = s.color;
    let chipPreferSide = -1;
    if (s.type === "scaleRef") {
      chipText = formatScaleRefLabel(s);
      chipColor = "#38f9d7";
      chipPreferSide = 1;
    } else if (s.type === "measure") {
      chipText = formatMeasureLabel(s);
    } else if (s.angleLabel) {
      chipText = s.angleLabel;
    }
    if (chipText) {
      const { box, anchor } = placeChipNearLine(ctx, s, chipText, {
        preferSide: chipPreferSide,
      });
      drawChipAtBox(ctx, chipText, box, chipColor, anchor);
      state.placedBoxes.push(box);
    }

    if (selected) {
      [
        [s.x1, s.y1],
        [s.x2, s.y2],
      ].forEach(([x, y]) => {
        ctx.fillStyle = "#fff";
        ctx.strokeStyle = "#000";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(5, s.width * 1.5), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      });
    }

    if (s.type === "slope") {
      // Draw A / B endpoint pills last so they remain visible above selection handles.
      drawEndpointPill(ctx, s, "A");
      drawEndpointPill(ctx, s, "B");
    }
    ctx.restore();
  }

  function drawEndpointPill(ctx, s, which) {
    const isA = which === "A";
    const ax = isA ? s.x1 : s.x2;
    const ay = isA ? s.y1 : s.y2;
    const ox = isA ? s.x2 : s.x1;
    const oy = isA ? s.y2 : s.y1;
    const dx = ax - ox;
    const dy = ay - oy;
    const len = Math.hypot(dx, dy);
    const off = 16 + Math.max(0, s.width * 1.2);
    const lx = len > 0.001 ? ax + (dx / len) * off : ax;
    const ly = len > 0.001 ? ay + (dy / len) * off : ay;
    ctx.save();
    ctx.font = "700 13px DM Sans, sans-serif";
    const r = Math.max(10, s.width * 2 + 6);
    ctx.fillStyle = s.color;
    ctx.beginPath();
    ctx.arc(lx, ly, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,0.45)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = "#1a1200";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(which, lx, ly);
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    ctx.restore();
  }

  function drawArrowHead(ctx, x1, y1, x2, y2, w, color) {
    const len = Math.max(12, w * 4);
    const a = Math.atan2(y2 - y1, x2 - x1);
    const headAng = Math.PI / 7;
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - len * Math.cos(a - headAng), y2 - len * Math.sin(a - headAng));
    ctx.lineTo(x2 - len * Math.cos(a + headAng), y2 - len * Math.sin(a + headAng));
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  function drawTextChip(ctx, text, x, y, color) {
    ctx.save();
    ctx.font = "600 16px DM Sans, sans-serif";
    const tw = ctx.measureText(text).width;
    const padX = 6;
    const h = 22;
    ctx.fillStyle = color;
    ctx.strokeStyle = "rgba(0,0,0,0.5)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.rect(x, y - h, tw + padX * 2, h);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#1a1200";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x + padX, y - h / 2);
    ctx.textBaseline = "alphabetic";
    ctx.restore();
  }

  function nearestEndpoint(ref, p) {
    const d1 = Math.hypot(p.x - ref.x1, p.y - ref.y1);
    const d2 = Math.hypot(p.x - ref.x2, p.y - ref.y2);
    return d1 <= d2
      ? { x: ref.x1, y: ref.y1, otherX: ref.x2, otherY: ref.y2 }
      : { x: ref.x2, y: ref.y2, otherX: ref.x1, otherY: ref.y1 };
  }

  function angleBetween(refV, hoverV) {
    const m1 = Math.hypot(refV.x, refV.y);
    const m2 = Math.hypot(hoverV.x, hoverV.y);
    if (m1 < 0.0001 || m2 < 0.0001) return null;
    const cos = Math.max(-1, Math.min(1, (refV.x * hoverV.x + refV.y * hoverV.y) / (m1 * m2)));
    return (Math.acos(cos) * 180) / Math.PI;
  }

  function drawAngleGhost(ctx, ghost) {
    const ref = state.shapes[state.referenceIdx];
    if (!ref) return;
    const { from, to, angle } = ghost;
    ctx.save();
    ctx.strokeStyle = "#ffe066";
    ctx.lineWidth = Math.max(1.5, state.width * 0.6);
    ctx.setLineDash([8, 5]);
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    ctx.setLineDash([]);

    const refOther =
      ref.x1 === from.x && ref.y1 === from.y
        ? { x: ref.x2, y: ref.y2 }
        : { x: ref.x1, y: ref.y1 };
    const a1 = Math.atan2(refOther.y - from.y, refOther.x - from.x);
    const a2 = Math.atan2(to.y - from.y, to.x - from.x);
    let delta = a2 - a1;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    const arcR = Math.min(
      80,
      Math.max(24, Math.hypot(to.x - from.x, to.y - from.y) * 0.28)
    );
    ctx.strokeStyle = "#ffe066";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(from.x, from.y, arcR, a1, a1 + delta, delta < 0);
    ctx.stroke();

    const ghostSeg = { x1: from.x, y1: from.y, x2: to.x, y2: to.y, width: 2 };
    const ghostText = `${angle.toFixed(1)}°`;
    const { box, anchor } = placeChipNearLine(ctx, ghostSeg, ghostText, {
      preferSide: 1,
    });
    drawChipAtBox(ctx, ghostText, box, "#ffe066", anchor);
    state.placedBoxes.push(box);
    ctx.restore();
  }

  // ---------- Mouse handlers ----------

  function startPan(e) {
    state.panDrag = { lastClientX: e.clientX, lastClientY: e.clientY };
    $("nia-stage").classList.add("is-panning");
  }

  function onMouseDown(e) {
    // Middle-button or Space+left = pan
    if (e.button === 1 || (e.button === 0 && state.spaceHeld)) {
      e.preventDefault();
      startPan(e);
      return;
    }
    if (e.button !== 0) return;
    e.preventDefault();
    const p = getImgPoint(e);

    if (state.tool === "select") {
      const hit = hitTest(p);
      if (hit) {
        state.selectedIdx = hit.idx;
        state.drag = {
          kind: hit.handle ? "endpoint" : "move",
          idx: hit.idx,
          handle: hit.handle,
          lastX: p.x,
          lastY: p.y,
        };
      } else {
        state.selectedIdx = -1;
        state.drag = null;
      }
      updateSlopeRowUI();
      updateScaleCalibrationUI();
      render();
      return;
    }

    if (
      state.tool === "line" ||
      state.tool === "arrow" ||
      state.tool === "slope" ||
      state.tool === "scalecal" ||
      state.tool === "measure"
    ) {
      // Snap start to nearest existing endpoint so repeat measurements at
      // different zoom levels land on exactly the same image pixel.
      let start = p;
      if (state.tool === "scalecal" || state.tool === "measure") {
        start = snapToEndpoint(p);
      }
      if (state.tool === "scalecal") {
        state.drawing = {
          type: "scaleRef",
          x1: start.x,
          y1: start.y,
          x2: start.x,
          y2: start.y,
          width: state.width,
          lengthFt: NaN,
          color: "#38f9d7",
        };
      } else {
        state.drawing = {
          type: state.tool,
          x1: start.x,
          y1: start.y,
          x2: start.x,
          y2: start.y,
          color: state.color,
          width: state.width,
        };
      }
      if (state.tool === "slope") {
        state.drawing.run = NaN;
        state.drawing.depthA = NaN;
        state.drawing.depthB = NaN;
        state.drawing.angleLabel = fmtSlopeLabel(state.drawing);
      }
      return;
    }

    if (state.tool === "angle") {
      const hit = hitTest(p);
      if (hit) {
        state.referenceIdx = hit.idx;
        state.selectedIdx = hit.idx;
        setStatus("Reference line set. Hover to read angles; click in open space to lock a measurement.");
        render();
        return;
      }
      if (state.referenceIdx >= 0 && state.pendingAngle) {
        const g = state.pendingAngle;
        state.shapes.push({
          type: "arrow",
          x1: g.from.x,
          y1: g.from.y,
          x2: g.to.x,
          y2: g.to.y,
          color: state.color,
          width: state.width,
          angleLabel: `${g.angle.toFixed(1)}°`,
        });
        state.referenceIdx = state.shapes.length - 1;
        state.selectedIdx = state.referenceIdx;
        setStatus(`Locked angle ${g.angle.toFixed(1)}° from reference. Use this for the form input above.`);
        state.pendingAngle = null;
        render();
      } else {
        setStatus("Draw a Line/Arrow first, then click it to set as reference.");
      }
    }
  }

  function onMouseMove(e) {
    if (state.panDrag) {
      const dx = e.clientX - state.panDrag.lastClientX;
      const dy = e.clientY - state.panDrag.lastClientY;
      state.panDrag.lastClientX = e.clientX;
      state.panDrag.lastClientY = e.clientY;
      state.panX += dx;
      state.panY += dy;
      applyViewport();
      return;
    }

    const p = getImgPoint(e);

    if (state.drag && state.tool === "select") {
      const sh = state.shapes[state.drag.idx];
      if (sh) {
        const dx = p.x - state.drag.lastX;
        const dy = p.y - state.drag.lastY;
        if (state.drag.kind === "move") {
          sh.x1 += dx;
          sh.y1 += dy;
          sh.x2 += dx;
          sh.y2 += dy;
        } else if (state.drag.kind === "endpoint") {
          let target = p;
          if (sh.type === "scaleRef" || sh.type === "measure") {
            target = snapToEndpoint(p, { skipIdx: state.drag.idx });
          }
          if (e.shiftKey) {
            if (state.drag.handle === 1) {
              const c = constrainTo45(sh.x2, sh.y2, target.x, target.y);
              target = c;
            } else {
              const c = constrainTo45(sh.x1, sh.y1, target.x, target.y);
              target = c;
            }
          }
          if (state.drag.handle === 1) {
            sh.x1 = target.x;
            sh.y1 = target.y;
          } else {
            sh.x2 = target.x;
            sh.y2 = target.y;
          }
        }
        if (sh.type === "slope") {
          sh.angleLabel = fmtSlopeLabel(sh);
          updateSlopeRowUI();
        }
        if (sh.type === "scaleRef") {
          updateScaleCalibrationUI();
        }
        state.drag.lastX = p.x;
        state.drag.lastY = p.y;
        render();
      }
      return;
    }

    if (state.drawing) {
      let endP = p;
      if (
        state.drawing.type === "scaleRef" ||
        state.drawing.type === "measure"
      ) {
        endP = snapToEndpoint(p);
      }
      if (e.shiftKey) {
        endP = constrainTo45(state.drawing.x1, state.drawing.y1, endP.x, endP.y);
      }
      state.drawing.x2 = endP.x;
      state.drawing.y2 = endP.y;
      if (state.drawing.type === "slope") {
        state.drawing.angleLabel = fmtSlopeLabel(state.drawing);
      }
      render();
      return;
    }

    if (state.tool === "angle" && state.referenceIdx >= 0) {
      const ref = state.shapes[state.referenceIdx];
      if (ref) {
        const endp = nearestEndpoint(ref, p);
        const refV = { x: endp.otherX - endp.x, y: endp.otherY - endp.y };
        const hoverV = { x: p.x - endp.x, y: p.y - endp.y };
        const a = angleBetween(refV, hoverV);
        if (a != null) {
          state.pendingAngle = { from: { x: endp.x, y: endp.y }, to: p, angle: a };
          render();
        }
      }
    }
  }

  function onMouseUp() {
    if (state.panDrag) {
      state.panDrag = null;
      $("nia-stage").classList.remove("is-panning");
      return;
    }
    if (state.drawing) {
      const len = Math.hypot(
        state.drawing.x2 - state.drawing.x1,
        state.drawing.y2 - state.drawing.y1
      );
      // Allow finer scale/measure refinement at high zoom (2 image pixels).
      const minLen =
        state.drawing.type === "scaleRef" || state.drawing.type === "measure"
          ? 2
          : 3;
      if (len >= minLen) {
        const dType = state.drawing.type;
        if (dType === "slope") {
          state.drawing.angleLabel = fmtSlopeLabel(state.drawing);
        }
        if (dType === "scaleRef") {
          state.shapes = state.shapes.filter((s) => s.type !== "scaleRef");
          state.referenceIdx = -1;
        }
        state.shapes.push(state.drawing);
        state.selectedIdx = state.shapes.length - 1;
        const newIdx = state.shapes.length - 1;
        // New Line/Arrow is almost always the intended angle reference; do not keep an older Slope ref.
        if (dType === "line" || dType === "arrow") {
          state.referenceIdx = newIdx;
        }
        let kind = "Line";
        if (dType === "arrow") kind = "Arrow";
        else if (dType === "slope") kind = "Slope line";
        else if (dType === "scaleRef") kind = "Scale reference";
        else if (dType === "measure") kind = "Measure line";
        let tail = "";
        if (dType === "slope") {
          tail =
            " Enter Distance, Depth A, and Depth B in the row below, then click \u201CUse as Beach Slope\u201D.";
        } else if (dType === "scaleRef") {
          tail = " Enter reference length (ft) and Apply scale.";
        } else if (dType === "measure" && getFtPerPixel() == null) {
          tail = " Set scale (Scale cal + Apply) to show distance in feet.";
        } else if (state.referenceIdx === state.shapes.length - 1 && dType !== "measure") {
          tail = " Set as reference for Angle tool.";
        }
        setStatus(`${kind} drawn.${tail}`);
        updateSlopeRowUI();
        updateScaleCalibrationUI();
      }
      state.drawing = null;
      render();
    }
    state.drag = null;
  }

  function onMouseLeave() {
    state.pendingAngle = null;
    if (state.drawing) {
      state.drawing = null;
    }
    state.drag = null;
    if (state.panDrag) {
      state.panDrag = null;
      $("nia-stage").classList.remove("is-panning");
    }
    render();
  }

  function onWheel(e) {
    const section = document.getElementById("nearshore");
    if (!section || !section.classList.contains("is-active")) return;
    e.preventDefault();
    const stage = $("nia-stage");
    const rect = stage.getBoundingClientRect();
    const stageX = e.clientX - rect.left;
    const stageY = e.clientY - rect.top;
    // deltaY < 0 = scroll up = zoom in. Use exponential step so trackpads feel right too.
    const factor = Math.exp(-e.deltaY * 0.0015);
    setZoomAt(state.zoom * factor, stageX, stageY);
  }

  function onKey(e) {
    const section = document.getElementById("nearshore");
    if (!section || !section.classList.contains("is-active")) return;
    const tag = (e.target && e.target.tagName) || "";
    const inField = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
    if (e.key === "Escape") {
      state.drawing = null;
      state.pendingAngle = null;
      state.drag = null;
      render();
    } else if ((e.key === "Delete" || e.key === "Backspace") && state.selectedIdx >= 0) {
      if (inField) return;
      const idx = state.selectedIdx;
      state.shapes.splice(idx, 1);
      if (state.referenceIdx === idx) state.referenceIdx = -1;
      else if (state.referenceIdx > idx) state.referenceIdx -= 1;
      state.selectedIdx = -1;
      updateSlopeRowUI();
      updateScaleCalibrationUI();
      render();
      e.preventDefault();
    } else if (e.code === "Space" && !inField) {
      if (!state.spaceHeld) {
        state.spaceHeld = true;
        $("nia-stage").classList.add("space-held");
      }
      e.preventDefault();
    } else if ((e.key === "+" || e.key === "=") && !inField) {
      const stage = $("nia-stage");
      setZoomAt(state.zoom * ZOOM_STEP, stage.clientWidth / 2, stage.clientHeight / 2);
      e.preventDefault();
    } else if ((e.key === "-" || e.key === "_") && !inField) {
      const stage = $("nia-stage");
      setZoomAt(state.zoom / ZOOM_STEP, stage.clientWidth / 2, stage.clientHeight / 2);
      e.preventDefault();
    } else if ((e.key === "0" || e.key === "f" || e.key === "F") && !inField) {
      fitToView();
      e.preventDefault();
    }
  }

  function onKeyUp(e) {
    if (e.code === "Space") {
      state.spaceHeld = false;
      $("nia-stage").classList.remove("space-held");
    }
  }

  // ---------- Export ----------

  function exportPng() {
    const canvas = $("nia-canvas");
    if (!state.img && state.shapes.length === 0) {
      setStatus("Nothing to export yet — load an image or draw something first.");
      return;
    }
    try {
      canvas.toBlob((blob) => {
        if (!blob) {
          setStatus("Export failed.");
          return;
        }
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
        a.download = `surfzone-${ts}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        setStatus("Exported PNG.");
      }, "image/png");
    } catch (err) {
      setStatus("Export failed: " + (err && err.message ? err.message : err));
    }
  }

  // ---------- Wiring ----------

  function bind() {
    const canvas = $("nia-canvas");
    if (!canvas) return;
    canvas.width = DEFAULT_W;
    canvas.height = DEFAULT_H;

    $("nia-load").addEventListener("click", () => $("nia-file").click());
    $("nia-file").addEventListener("change", (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) loadFile(f);
      e.target.value = "";
    });

    document.querySelectorAll(".nia-tool").forEach((b) => {
      b.addEventListener("click", () => setTool(b.getAttribute("data-tool")));
    });

    $("nia-color").addEventListener("input", (e) => {
      state.color = e.target.value;
    });
    const strokeEl = $("nia-stroke");
    strokeEl.addEventListener("input", (e) => {
      state.width = parseFloat(e.target.value) || 3;
      $("nia-stroke-val").textContent = String(state.width);
    });

    $("nia-zoom-in").addEventListener("click", () => {
      const stage = $("nia-stage");
      setZoomAt(state.zoom * ZOOM_STEP, stage.clientWidth / 2, stage.clientHeight / 2);
    });
    $("nia-zoom-out").addEventListener("click", () => {
      const stage = $("nia-stage");
      setZoomAt(state.zoom / ZOOM_STEP, stage.clientWidth / 2, stage.clientHeight / 2);
    });
    $("nia-zoom-fit").addEventListener("click", fitToView);

    $("nia-undo").addEventListener("click", () => {
      if (state.shapes.length === 0) return;
      const lastIdx = state.shapes.length - 1;
      state.shapes.pop();
      if (state.selectedIdx === lastIdx) state.selectedIdx = -1;
      if (state.referenceIdx === lastIdx) state.referenceIdx = -1;
      updateSlopeRowUI();
      updateScaleCalibrationUI();
      render();
    });
    $("nia-clear").addEventListener("click", () => {
      const before = state.shapes.slice();
      const prevSelected = state.selectedIdx >= 0 ? before[state.selectedIdx] : null;
      const prevRef = state.referenceIdx >= 0 ? before[state.referenceIdx] : null;
      state.shapes = before.filter((s) => s.type === "scaleRef" || s.type === "measure");
      const removed = before.length - state.shapes.length;
      if (prevSelected && (prevSelected.type === "scaleRef" || prevSelected.type === "measure")) {
        state.selectedIdx = state.shapes.indexOf(prevSelected);
      } else {
        state.selectedIdx = -1;
      }
      if (prevRef && state.shapes.includes(prevRef)) {
        state.referenceIdx = state.shapes.indexOf(prevRef);
      } else {
        state.referenceIdx = -1;
      }
      state.pendingAngle = null;
      if (removed === 0 && state.shapes.length === 0) {
        setStatus("No shapes to clear.");
      } else if (removed === 0) {
        setStatus("No annotation shapes to clear (scale and measure lines kept).");
      } else {
        setStatus(
          `Cleared ${removed} shape(s). Scale reference and measure lines kept — use "Clear scale & measures" to remove those.`
        );
      }
      updateSlopeRowUI();
      updateScaleCalibrationUI();
      render();
    });
    $("nia-remove-image").addEventListener("click", removeImage);
    $("nia-export").addEventListener("click", exportPng);
    $("nia-apply-slope").addEventListener("click", applySlopeToBeachInput);
    const applyScaleBtn = $("nia-apply-scale-cal");
    if (applyScaleBtn) applyScaleBtn.addEventListener("click", applyScaleRef);
    const clearScaleBtn = $("nia-clear-scale-cal");
    if (clearScaleBtn) clearScaleBtn.addEventListener("click", clearScaleCalibration);
    const refLenEl = $("nia-ref-length");
    if (refLenEl) {
      refLenEl.addEventListener("input", () => {
        updateScaleCalibrationUI();
        render();
      });
    }
    ["nia-slope-distance", "nia-slope-depthA", "nia-slope-depthB"].forEach((id) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener("input", () => {
        writeInputsToActiveShape();
        updateSlopeRowUI();
        render();
      });
    });

    canvas.addEventListener("mousedown", onMouseDown);
    canvas.addEventListener("mousemove", onMouseMove);
    canvas.addEventListener("mouseup", onMouseUp);
    canvas.addEventListener("mouseleave", onMouseLeave);
    // Pan can start outside the canvas, so attach wheel + pan-release to the stage as well.
    $("nia-stage").addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("mouseup", () => {
      if (state.panDrag) {
        state.panDrag = null;
        $("nia-stage").classList.remove("is-panning");
      }
    });
    canvas.addEventListener("contextmenu", (e) => {
      // Prevent browser context menu so middle-click drag isn't interrupted on some platforms.
      if (state.spaceHeld) e.preventDefault();
    });
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("resize", () => applyViewport());
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(() => applyViewport());
      ro.observe($("nia-stage"));
    }

    const stage = $("nia-stage");
    ["dragenter", "dragover"].forEach((ev) =>
      stage.addEventListener(ev, (e) => {
        e.preventDefault();
        stage.classList.add("is-dragover");
      })
    );
    ["dragleave", "dragend"].forEach((ev) =>
      stage.addEventListener(ev, (e) => {
        if (e.target === stage) stage.classList.remove("is-dragover");
      })
    );
    stage.addEventListener("drop", (e) => {
      e.preventDefault();
      stage.classList.remove("is-dragover");
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) loadFile(f);
    });

    document.addEventListener("paste", (e) => {
      const section = document.getElementById("nearshore");
      if (!section || !section.classList.contains("is-active")) return;
      const items = (e.clipboardData && e.clipboardData.items) || [];
      for (const it of items) {
        if (it.type && it.type.startsWith("image/")) {
          const blob = it.getAsFile();
          if (blob) {
            const url = URL.createObjectURL(blob);
            loadImageFromBlobOrUrl(url);
            setStatus("Image pasted from clipboard.");
            setTimeout(() => URL.revokeObjectURL(url), 30000);
            e.preventDefault();
            return;
          }
        }
      }
    });

    applyViewport();
    updateSlopeRowUI();
    updateScaleCalibrationUI();
    render();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bind);
  } else {
    bind();
  }
})();
