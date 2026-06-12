/**
 * Drift Module — browser version (Canvas).
 * Recreates the provided Tkinter/Matplotlib behavior:
 * - choose object coefficients
 * - click to drop object
 * - render particle trajectories, mean track, heatmap, and final arrow
 */
(function () {
  const OBJECTS = {
    "Person in Water (PIW)": { Cd: 0.012, Cc: 0.004 },
    Kayak: { Cd: 0.03, Cc: 0.01 },
    "Small Open Boat": { Cd: 0.045, Cc: 0.015 },
    "Capsized Vessel": { Cd: 0.02, Cc: 0.02 },
    "Debris (Low Profile)": { Cd: 0.015, Cc: 0.006 },
    "Container / High Freeboard": { Cd: 0.06, Cc: 0.02 },
  };

  function windField(t, env) {
    if (env && env.mode === "manual") {
      return { speed: env.windSpeed, directionFrom: env.windDirFrom };
    }
    const speed = 8 + 2 * Math.sin(t / 6);
    const directionFrom = 270 + 20 * Math.sin(t / 12);
    return { speed, directionFrom };
  }

  function currentField(t, env) {
    if (env && env.mode === "manual") {
      return { speed: env.currentSpeed, directionTo: env.currentDirTo };
    }
    const speed = 0.5 + 0.1 * Math.cos(t / 8);
    const directionTo = 90 + 10 * Math.sin(t / 10);
    return { speed, directionTo };
  }

  function windToDir(directionFrom) {
    return (directionFrom + 180) % 360;
  }

  function toVector(speed, directionDeg) {
    const rad = (directionDeg * Math.PI) / 180;
    return [speed * Math.sin(rad), speed * Math.cos(rad)];
  }

  function rotate(vec, deg) {
    const rad = (deg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    return [c * vec[0] - s * vec[1], s * vec[0] + c * vec[1]];
  }

  function randn() {
    // Box–Muller transform
    let u = 0;
    let v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  function clamp(n, a, b) {
    return Math.max(a, Math.min(b, n));
  }

  // Units note:
  // - wind/current speeds are expected in knots (nautical miles per hour)
  // - positions are tracked in nautical miles (nm)
  function runSim(start, objName, hours, particles, env) {
    const obj = OBJECTS[objName];
    const Cd = obj.Cd;
    const Cc = obj.Cc;

    const traj = new Array(particles);

    for (let p = 0; p < particles; p++) {
      let x = start[0];
      let y = start[1];
      const track = new Array(hours);

      for (let t = 0; t < hours; t++) {
        const w = windField(t, env);
        const c = currentField(t, env);
        const wdTo = windToDir(w.directionFrom);

        const windVec = toVector(w.speed * (1 + randn() * 0.1), wdTo);
        const currentScale = env && env.mode === "manual" ? 1 : 0.9;
        const currentVec = toVector(c.speed * currentScale, c.directionTo);

        const downwind = [Cd * windVec[0], Cd * windVec[1]];
        const cross = rotate(windVec, 90 * (Math.random() < 0.5 ? -1 : 1));
        const crosswind = [Cc * cross[0], Cc * cross[1]];
        const stokes = [0.02 * windVec[0], 0.02 * windVec[1]];
        const noise = [randn() * 0.2, randn() * 0.2];

        const vx = currentVec[0] + downwind[0] + crosswind[0] + stokes[0] + noise[0];
        const vy = currentVec[1] + downwind[1] + crosswind[1] + stokes[1] + noise[1];

        // 1 hour timestep, speeds in knots => delta in nm
        x += vx;
        y += vy;
        track[t] = [x, y];
      }
      traj[p] = track;
    }

    return traj;
  }

  function computeMeanTrack(traj) {
    const particles = traj.length;
    const hours = traj[0]?.length ?? 0;
    const mean = new Array(hours);
    for (let t = 0; t < hours; t++) {
      let sx = 0;
      let sy = 0;
      for (let p = 0; p < particles; p++) {
        sx += traj[p][t][0];
        sy += traj[p][t][1];
      }
      mean[t] = [sx / particles, sy / particles];
    }
    return mean;
  }

  function boundsFromTraj(traj, start) {
    let minX = start[0];
    let maxX = start[0];
    let minY = start[1];
    let maxY = start[1];
    for (let p = 0; p < traj.length; p++) {
      const track = traj[p];
      for (let t = 0; t < track.length; t++) {
        const x = track[t][0];
        const y = track[t][1];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    const dx = maxX - minX || 1;
    const dy = maxY - minY || 1;
    const padX = dx * 0.08;
    const padY = dy * 0.08;
    return { minX: minX - padX, maxX: maxX + padX, minY: minY - padY, maxY: maxY + padY };
  }

  function makeHeatmap(traj, bins, b) {
    // heat[y][x]
    const heat = Array.from({ length: bins }, () => new Array(bins).fill(0));
    const w = b.maxX - b.minX;
    const h = b.maxY - b.minY;
    if (w <= 0 || h <= 0) return { heat, max: 0 };

    let max = 0;
    for (let p = 0; p < traj.length; p++) {
      const track = traj[p];
      for (let t = 0; t < track.length; t++) {
        const x = track[t][0];
        const y = track[t][1];
        const ix = clamp(Math.floor(((x - b.minX) / w) * bins), 0, bins - 1);
        const iy = clamp(Math.floor(((y - b.minY) / h) * bins), 0, bins - 1);
        const v = (heat[iy][ix] += 1);
        if (v > max) max = v;
      }
    }
    return { heat, max };
  }

  function drawLabelChip(ctx, text, x, y) {
    const padX = 10;
    const padY = 6;
    const m = ctx.measureText(text);
    const w = m.width + padX * 2;
    const h = 28 + padY; // approx
    const r = 8;

    ctx.save();
    ctx.fillStyle = "rgba(15, 20, 25, 0.78)";
    ctx.strokeStyle = "rgba(45, 58, 79, 0.9)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + r, y - h);
    ctx.arcTo(x + w, y - h, x + w, y, r);
    ctx.arcTo(x + w, y, x, y, r);
    ctx.arcTo(x, y, x, y - h, r);
    ctx.arcTo(x, y - h, x + w, y - h, r);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(15, 20, 25, 0.95)";
    ctx.strokeText(text, x + padX, y - padY);
    ctx.fillStyle = "rgba(232, 238, 247, 0.98)";
    ctx.fillText(text, x + padX, y - padY);
    ctx.restore();
  }

  function drawMultiLineChip(ctx, lines, x, y) {
    if (!Array.isArray(lines) || !lines.length) return;
    const padX = 10;
    const padY = 8;
    const lineH = 18;
    const maxWidth = lines.reduce((m, line) => Math.max(m, ctx.measureText(line).width), 0);
    const w = maxWidth + padX * 2;
    const h = lines.length * lineH + padY * 2;
    const r = 8;

    ctx.save();
    ctx.fillStyle = "rgba(15, 20, 25, 0.86)";
    ctx.strokeStyle = "rgba(45, 58, 79, 0.95)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + r, y - h);
    ctx.arcTo(x + w, y - h, x + w, y, r);
    ctx.arcTo(x + w, y, x, y, r);
    ctx.arcTo(x, y, x, y - h, r);
    ctx.arcTo(x, y - h, x + w, y - h, r);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "rgba(232, 238, 247, 0.98)";
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], x + padX, y - h + padY + 14 + i * lineH);
    }
    ctx.restore();
  }

  function drawArrow(ctx, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;

    const headLen = 14;
    const left = [-uy, ux];
    const hx = x2 - ux * headLen;
    const hy = y2 - uy * headLen;

    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(hx + left[0] * (headLen * 0.55), hy + left[1] * (headLen * 0.55));
    ctx.lineTo(hx - left[0] * (headLen * 0.55), hy - left[1] * (headLen * 0.55));
    ctx.closePath();
    ctx.fill();
  }

  function createProjector(canvas, b, zoom = 1) {
    const pad = 24;
    const w = canvas.width;
    const h = canvas.height;
    const sx = (w - pad * 2) / (b.maxX - b.minX);
    const sy = (h - pad * 2) / (b.maxY - b.minY);
    const s = Math.min(sx, sy) * zoom;
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    const ox = w / 2 - cx * s;
    const oy = h / 2 + cy * s; // y inverted

    return {
      worldToPx([x, y]) {
        return [ox + x * s, oy - y * s];
      },
      pxToWorld([px, py]) {
        return [(px - ox) / s, (oy - py) / s];
      },
      scale: s,
      ox,
      oy,
      pad,
    };
  }

  /** World nm from origin: x east, y north. Small-area approximation at origin latitude. */
  function nmToLatLon(wx, wy, originLat, originLon) {
    const phi = (originLat * Math.PI) / 180;
    const cosPhi = Math.max(1e-6, Math.cos(phi));
    const lat = originLat + wy / 60;
    const lon = originLon + wx / (60 * cosPhi);
    return { lat, lon };
  }

  function niceGeoStep(spanDeg) {
    if (!(spanDeg > 0) || !Number.isFinite(spanDeg)) return 0.05;
    const target = spanDeg / 6;
    const pow10 = 10 ** Math.floor(Math.log10(Math.max(target, 1e-9)));
    const n = target / pow10;
    let f = 1;
    if (n > 5) f = 10;
    else if (n > 2) f = 5;
    else if (n > 1) f = 2;
    return f * pow10;
  }

  function decimalsForStep(step) {
    if (!(step > 0)) return 4;
    const o = -Math.floor(Math.log10(step));
    return clamp(Number.isFinite(o) ? o + 1 : 4, 2, 6);
  }

  function formatLatLonPair(lat, lon) {
    const ns = lat >= 0 ? "N" : "S";
    const ew = lon >= 0 ? "E" : "W";
    const d = Math.max(4, decimalsForStep(0.0001));
    return `${Math.abs(lat).toFixed(d)}° ${ns}, ${Math.abs(lon).toFixed(d)}° ${ew}`;
  }

  function drawLatLonGrid(ctx, proj, b, geo) {
    const oLat = geo.lat;
    const oLon = geo.lon;
    const phi = (oLat * Math.PI) / 180;
    const cosPhi = Math.max(1e-6, Math.cos(phi));

    const corners = [
      nmToLatLon(b.minX, b.minY, oLat, oLon),
      nmToLatLon(b.maxX, b.minY, oLat, oLon),
      nmToLatLon(b.minX, b.maxY, oLat, oLon),
      nmToLatLon(b.maxX, b.maxY, oLat, oLon),
    ];
    let minLat = corners[0].lat;
    let maxLat = corners[0].lat;
    let minLon = corners[0].lon;
    let maxLon = corners[0].lon;
    for (let i = 1; i < 4; i++) {
      minLat = Math.min(minLat, corners[i].lat);
      maxLat = Math.max(maxLat, corners[i].lat);
      minLon = Math.min(minLon, corners[i].lon);
      maxLon = Math.max(maxLon, corners[i].lon);
    }

    const latSpan = maxLat - minLat;
    const lonSpan = maxLon - minLon;
    const step = niceGeoStep(Math.max(latSpan, lonSpan, 1e-6));
    const dec = decimalsForStep(step);

    ctx.save();
    ctx.strokeStyle = "rgba(61, 158, 255, 0.28)";
    ctx.lineWidth = 1;
    ctx.font = "12px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
    ctx.fillStyle = "rgba(160, 182, 210, 0.92)";

    const latStart = Math.ceil(minLat / step - 1e-9) * step;
    for (let lat = latStart; lat <= maxLat + step * 0.5; lat += step) {
      const wy = (lat - oLat) * 60;
      if (wy < b.minY || wy > b.maxY) continue;
      const p1 = proj.worldToPx([b.minX, wy]);
      const p2 = proj.worldToPx([b.maxX, wy]);
      ctx.beginPath();
      ctx.moveTo(p1[0], p1[1]);
      ctx.lineTo(p2[0], p2[1]);
      ctx.stroke();
      const label = `${lat.toFixed(dec)}°`;
      ctx.fillText(label, Math.min(p1[0], p2[0]) + 6, p1[1] - 5);
    }

    const lonStart = Math.ceil(minLon / step - 1e-9) * step;
    for (let lon = lonStart; lon <= maxLon + step * 0.5; lon += step) {
      const wx = (lon - oLon) * 60 * cosPhi;
      if (wx < b.minX || wx > b.maxX) continue;
      const p1 = proj.worldToPx([wx, b.minY]);
      const p2 = proj.worldToPx([wx, b.maxY]);
      ctx.beginPath();
      ctx.moveTo(p1[0], p1[1]);
      ctx.lineTo(p2[0], p2[1]);
      ctx.stroke();
      const label = `${lon.toFixed(dec)}°`;
      ctx.fillText(label, p1[0] + 5, Math.min(p1[1], p2[1]) + 16);
    }
    ctx.restore();
  }

  function clearCanvas(ctx, canvas) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#0f1419";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  function formatHM(d, tz) {
    const isUtc = tz === "utc";
    const hh = String(isUtc ? d.getUTCHours() : d.getHours()).padStart(2, "0");
    const mm = String(isUtc ? d.getUTCMinutes() : d.getMinutes()).padStart(2, "0");
    return `${hh}:${mm}${isUtc ? "Z" : ""}`;
  }

  function formatDateHM(d, tz) {
    const isUtc = tz === "utc";
    const y = isUtc ? d.getUTCFullYear() : d.getFullYear();
    const mo = String((isUtc ? d.getUTCMonth() : d.getMonth()) + 1).padStart(2, "0");
    const da = String(isUtc ? d.getUTCDate() : d.getDate()).padStart(2, "0");
    return `${y}-${mo}-${da} ${formatHM(d, tz)}`;
  }

  function drawRingsNm(ctx, proj, origin, maxRadiusNm) {
    const o = proj.worldToPx(origin);
    ctx.save();
    ctx.fillStyle = "rgba(139, 156, 179, 0.75)";
    ctx.font = "24px system-ui, -apple-system, Segoe UI, sans-serif";

    const maxR = Math.max(1, Math.floor(maxRadiusNm));
    for (let r = 1; r <= maxR; r++) {
      const pr = r * proj.scale;
      const isMajor = r % 5 === 0;
      ctx.strokeStyle = isMajor ? "rgba(139, 156, 179, 0.34)" : "rgba(139, 156, 179, 0.16)";
      ctx.lineWidth = isMajor ? 2.5 : 1.25;
      ctx.beginPath();
      ctx.arc(o[0], o[1], pr, 0, Math.PI * 2);
      ctx.stroke();

      if (isMajor) {
        ctx.fillText(`${r} nm`, o[0] + pr + 10, o[1] + 8);
      }
    }
    ctx.restore();
  }

  function drawHourMarkers(ctx, proj, mean, originTime, tz) {
    if (!originTime || !Number.isFinite(originTime.getTime())) return;

    ctx.save();
    ctx.fillStyle = "rgba(232, 238, 247, 0.95)";
    ctx.strokeStyle = "rgba(232, 238, 247, 0.7)";
    ctx.lineWidth = 1;
    ctx.font = "24px system-ui, -apple-system, Segoe UI, sans-serif";

    for (let t = 0; t < mean.length; t++) {
      const pt = proj.worldToPx(mean[t]);
      ctx.beginPath();
      ctx.arc(pt[0], pt[1], 4.4, 0, Math.PI * 2);
      ctx.fill();

      // label every 6 hours to reduce clutter
      if ((t + 1) % 6 === 0) {
        const ts = new Date(originTime.getTime() + (t + 1) * 3600 * 1000);
        const label = `${t + 1}h ${formatHM(ts, tz)}`;
        drawLabelChip(ctx, label, pt[0] + 14, pt[1] - 14);
      }
    }
    ctx.restore();
  }

  function drawScene({ canvas, ctx, traj, mean, origin, bins, originTime, zoom, tz, geoOrigin, hover }) {
    const b = boundsFromTraj(traj, origin);
    const proj = createProjector(canvas, b, zoom);

    clearCanvas(ctx, canvas);

    // grid: geographic (lat/lon) when origin lat/lon provided; otherwise screen pixel grid
    if (geoOrigin) {
      drawLatLonGrid(ctx, proj, b, geoOrigin);
    } else {
      ctx.save();
      ctx.globalAlpha = 0.18;
      ctx.strokeStyle = "#2d3a4f";
      ctx.lineWidth = 1;
      const step = 80;
      for (let x = 0; x <= canvas.width; x += step) {
        ctx.beginPath();
        ctx.moveTo(x + 0.5, 0);
        ctx.lineTo(x + 0.5, canvas.height);
        ctx.stroke();
      }
      for (let y = 0; y <= canvas.height; y += step) {
        ctx.beginPath();
        ctx.moveTo(0, y + 0.5);
        ctx.lineTo(canvas.width, y + 0.5);
        ctx.stroke();
      }
      ctx.restore();
    }

    // rings: 1 nm increments around origin
    const maxR = Math.max(b.maxX - origin[0], origin[0] - b.minX, b.maxY - origin[1], origin[1] - b.minY);
    drawRingsNm(ctx, proj, origin, maxR);

    // heatmap
    const hm = makeHeatmap(traj, bins, b);
    if (hm.max > 0) {
      const w = b.maxX - b.minX;
      const h = b.maxY - b.minY;
      for (let iy = 0; iy < bins; iy++) {
        const y0 = b.minY + (iy / bins) * h;
        const y1 = b.minY + ((iy + 1) / bins) * h;
        for (let ix = 0; ix < bins; ix++) {
          const v = hm.heat[iy][ix];
          if (!v) continue;
          const a = Math.min(0.6, 0.07 + 0.53 * (v / hm.max) ** 0.6);
          ctx.fillStyle = `rgba(61, 158, 255, ${a})`;
          const x0 = b.minX + (ix / bins) * w;
          const x1 = b.minX + ((ix + 1) / bins) * w;
          const p0 = proj.worldToPx([x0, y0]);
          const p1 = proj.worldToPx([x1, y1]);
          const rx = Math.min(p0[0], p1[0]);
          const ry = Math.min(p0[1], p1[1]);
          const rw = Math.abs(p1[0] - p0[0]);
          const rh = Math.abs(p1[1] - p0[1]);
          ctx.fillRect(rx, ry, rw, rh);
        }
      }
    }

    // particle trajectories
    ctx.save();
    ctx.strokeStyle = "rgba(232, 238, 247, 0.12)";
    ctx.lineWidth = 1.25;
    for (let p = 0; p < traj.length; p++) {
      const track = traj[p];
      ctx.beginPath();
      const p0 = proj.worldToPx(track[0]);
      ctx.moveTo(p0[0], p0[1]);
      for (let t = 1; t < track.length; t++) {
        const pt = proj.worldToPx(track[t]);
        ctx.lineTo(pt[0], pt[1]);
      }
      ctx.stroke();
    }
    ctx.restore();

    // mean track
    ctx.save();
    ctx.strokeStyle = "#e8eef7";
    ctx.lineWidth = 4;
    ctx.beginPath();
    const m0 = proj.worldToPx(mean[0]);
    ctx.moveTo(m0[0], m0[1]);
    for (let t = 1; t < mean.length; t++) {
      const pt = proj.worldToPx(mean[t]);
      ctx.lineTo(pt[0], pt[1]);
    }
    ctx.stroke();
    ctx.restore();

    // hour markers along mean track
    drawHourMarkers(ctx, proj, mean, originTime, tz);

    // origin marker
    ctx.save();
    const sp = proj.worldToPx(origin);
    ctx.fillStyle = "#34d399";
    ctx.beginPath();
    ctx.arc(sp[0], sp[1], 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // final arrow (last mean segment)
    if (mean.length >= 2) {
      const a = proj.worldToPx(mean[mean.length - 2]);
      const b2 = proj.worldToPx(mean[mean.length - 1]);
      ctx.save();
      ctx.strokeStyle = "#e8eef7";
      ctx.fillStyle = "#e8eef7";
      ctx.lineWidth = 3;
      drawArrow(ctx, a[0], a[1], b2[0], b2[1]);
      ctx.restore();
    }

    // axes label (simple)
    ctx.save();
    ctx.fillStyle = "rgba(139, 156, 179, 0.9)";
    ctx.font = "24px system-ui, -apple-system, Segoe UI, sans-serif";
    const geoBit = geoOrigin ? "Lat/lon grid • " : "";
    ctx.fillText(
      `${geoBit}1 nm rings • Hour markers on mean track${tz === "utc" ? " (UTC)" : ""}`,
      18,
      26
    );
    ctx.restore();

    // cursor readout chip near pointer
    if (hover && Number.isFinite(hover.px) && Number.isFinite(hover.py) && Array.isArray(hover.lines)) {
      // crosshair at cursor
      ctx.save();
      ctx.strokeStyle = "rgba(232, 238, 247, 0.45)";
      ctx.lineWidth = 1;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(hover.px, 0);
      ctx.lineTo(hover.px, canvas.height);
      ctx.moveTo(0, hover.py);
      ctx.lineTo(canvas.width, hover.py);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = "rgba(61, 158, 255, 0.9)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(hover.px - 10, hover.py);
      ctx.lineTo(hover.px + 10, hover.py);
      ctx.moveTo(hover.px, hover.py - 10);
      ctx.lineTo(hover.px, hover.py + 10);
      ctx.stroke();
      ctx.fillStyle = "rgba(61, 158, 255, 0.95)";
      ctx.beginPath();
      ctx.arc(hover.px, hover.py, 2.75, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.font = "14px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
      const x = clamp(hover.px + 16, 8, canvas.width - 280);
      const y = clamp(hover.py - 12, 52, canvas.height - 8);
      drawMultiLineChip(ctx, hover.lines, x, y);
      ctx.restore();
    }
  }

  function init() {
    const pane = document.getElementById("drift-module");
    if (!pane) return;

    const canvas = document.getElementById("dm-canvas");
    const status = document.getElementById("dm-status");
    const diagnostics = document.getElementById("dm-diagnostics");
    const objSel = document.getElementById("dm-object");
    const hoursEl = document.getElementById("dm-hours");
    const particlesEl = document.getElementById("dm-particles");
    const binsEl = document.getElementById("dm-bins");
    const currentSpeedEl = document.getElementById("dm-current-speed");
    const currentDirEl = document.getElementById("dm-current-dir-to");
    const windSpeedEl = document.getElementById("dm-wind-speed");
    const windDirEl = document.getElementById("dm-wind-dir-from");
    const originTimeEl = document.getElementById("dm-origin-time");
    const latEl = document.getElementById("dm-origin-lat");
    const lonEl = document.getElementById("dm-origin-lon");
    const geoReadoutEl = document.getElementById("dm-geo-readout");
    const tzEl = document.getElementById("dm-timezone");
    const runBtn = document.getElementById("dm-run");
    const zoomInBtn = document.getElementById("dm-zoom-in");
    const zoomOutBtn = document.getElementById("dm-zoom-out");
    const clearBtn = document.getElementById("dm-clear");
    if (!canvas || !objSel || !hoursEl || !particlesEl || !binsEl) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // populate objects
    objSel.innerHTML = "";
    for (const name of Object.keys(OBJECTS)) {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = name;
      objSel.appendChild(opt);
    }

    let lastOrigin = [0, 0];
    let selectedOrigin = null;
    let lastTraj = null;
    let lastMean = null;
    let lastOriginTime = null;
    let lastTz = "local";
    let zoom = 1;
    let hoverInfo = null;

    function parseGeoOrigin() {
      const lat = Number.parseFloat(String(latEl?.value ?? "").trim());
      const lon = Number.parseFloat(String(lonEl?.value ?? "").trim());
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
      if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
      return { lat, lon };
    }

    function setGeoReadout(text) {
      if (geoReadoutEl) geoReadoutEl.textContent = text || "";
    }

    function setStatus(text) {
      if (status) status.textContent = text;
    }

    function setDiagnostics(text) {
      if (diagnostics) diagnostics.textContent = text || "";
    }

    function resizeToDisplay() {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(320, Math.floor(rect.width * dpr));
      const h = Math.max(320, Math.floor(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    }

    function renderIdle() {
      resizeToDisplay();
      clearCanvas(ctx, canvas);
      if (parseGeoOrigin()) {
        setGeoReadout("Optional: lat/lon enables a geographic grid and cursor position after you Run.");
      } else {
        setGeoReadout("");
      }
      ctx.save();
      ctx.fillStyle = "rgba(139, 156, 179, 0.9)";
      ctx.font = "14px system-ui, -apple-system, Segoe UI, sans-serif";
      ctx.fillText("Click anywhere to drop the object and simulate drift.", 18, 26);
      ctx.restore();
    }

    function renderLast() {
      if (!lastTraj || !lastMean) return renderIdle();
      resizeToDisplay();
      const geo = parseGeoOrigin();
      drawScene({
        canvas,
        ctx,
        traj: lastTraj,
        mean: lastMean,
        origin: lastOrigin,
        bins: clamp(Number.parseInt(binsEl.value, 10) || 60, 10, 200),
        originTime: lastOriginTime,
        zoom,
        tz: lastTz,
        geoOrigin: geo,
        hover: hoverInfo,
      });
      if (geo) {
        setGeoReadout("Move over the map for lat/lon and Δ nm from origin.");
      } else {
        setGeoReadout("");
      }
    }

    renderIdle();

    window.addEventListener("resize", () => {
      renderLast();
    });

    clearBtn?.addEventListener("click", () => {
      lastTraj = null;
      lastMean = null;
      selectedOrigin = null;
      hoverInfo = null;
      setGeoReadout("");
      setStatus("Click anywhere in the plot to start.");
      updateDiagnostics();
      renderIdle();
    });

    function setZoom(next) {
      zoom = clamp(next, 0.25, 8);
      renderLast();
    }

    zoomInBtn?.addEventListener("click", () => setZoom(zoom * 1.25));
    zoomOutBtn?.addEventListener("click", () => setZoom(zoom / 1.25));

    function getEnv() {
      return {
        mode: "manual",
        currentSpeed: Math.max(0, Number.parseFloat(currentSpeedEl?.value ?? "0.5") || 0),
        currentDirTo: ((Number.parseFloat(currentDirEl?.value ?? "90") || 0) % 360 + 360) % 360,
        windSpeed: Math.max(0, Number.parseFloat(windSpeedEl?.value ?? "8") || 0),
        windDirFrom: ((Number.parseFloat(windDirEl?.value ?? "270") || 0) % 360 + 360) % 360,
      };
    }

    function updateDiagnostics() {
      const env = getEnv();
      const objName = objSel.value;
      const obj = OBJECTS[objName];
      const hours = clamp(Number.parseInt(hoursEl.value, 10) || 24, 1, 240);

      // Expected mean drift (crosswind/noise average ~0).
      // Units: knots => nm/hour, so nm after N hours = speed * hours.
      const wdTo = windToDir(env.windDirFrom);
      const windVec = toVector(env.windSpeed, wdTo);
      const currentVec = toVector(env.currentSpeed, env.currentDirTo);
      const leewayVec = [(obj.Cd + 0.02) * windVec[0], (obj.Cd + 0.02) * windVec[1]];
      const meanVec = [currentVec[0] + leewayVec[0], currentVec[1] + leewayVec[1]];
      const meanSpeed = Math.hypot(meanVec[0], meanVec[1]);
      const dist = meanSpeed * hours;

      const fmt = (n) => (Number.isFinite(n) ? n.toFixed(2) : "—");
      setDiagnostics(
        `Sanity check (mean): ~${fmt(meanSpeed)} kt ⇒ ~${fmt(dist)} nm after ${hours} h (before dispersion)`
      );
    }

    function getTz() {
      return (tzEl?.value ?? "local") === "utc" ? "utc" : "local";
    }

    function parseDatetimeLocalAsUTC(raw) {
      // raw format from <input type="datetime-local">: YYYY-MM-DDTHH:mm (no timezone)
      // Interpret it as UTC clock time.
      const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(raw);
      if (!m) return null;
      const y = Number(m[1]);
      const mo = Number(m[2]) - 1;
      const da = Number(m[3]);
      const hh = Number(m[4]);
      const mi = Number(m[5]);
      const t = Date.UTC(y, mo, da, hh, mi, 0, 0);
      const d = new Date(t);
      return Number.isFinite(d.getTime()) ? d : null;
    }

    function getOriginTime(tz) {
      const raw = String(originTimeEl?.value ?? "").trim();
      if (!raw) return new Date();
      if (tz === "utc") {
        return parseDatetimeLocalAsUTC(raw) ?? new Date();
      }
      const d = new Date(raw);
      return Number.isFinite(d.getTime()) ? d : new Date();
    }

    function runFromOrigin(originWorld) {
      const hours = clamp(Number.parseInt(hoursEl.value, 10) || 24, 1, 240);
      const particles = clamp(Number.parseInt(particlesEl.value, 10) || 300, 10, 2000);
      const objName = objSel.value;
      const env = getEnv();
      const tz = getTz();
      const originTime = getOriginTime(tz);

      setStatus(`Running ${particles} particles for ${hours} hours…`);

      setTimeout(() => {
        const traj = runSim(originWorld, objName, hours, particles, env);
        const mean = computeMeanTrack(traj);
        lastOrigin = originWorld;
        lastTraj = traj;
        lastMean = mean;
        lastOriginTime = originTime;
        lastTz = tz;
        setStatus(`Drift: ${objName} (origin set; click to move origin, then Run)`);
        renderLast();
      }, 0);
    }

    function updateHoverReadout(e) {
      if (!lastTraj || !lastMean) {
        return;
      }
      resizeToDisplay();
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const px = (e.clientX - rect.left) * dpr;
      const py = (e.clientY - rect.top) * dpr;
      const b = boundsFromTraj(lastTraj, lastOrigin);
      const proj = createProjector(canvas, b, zoom);
      const w = proj.pxToWorld([px, py]);
      const [wx, wy] = w;
      const dist = Math.hypot(wx, wy);
      const nmLine = `ΔE ${wx.toFixed(2)} nm · ΔN ${wy.toFixed(2)} nm · ${dist.toFixed(2)} nm from origin`;
      const geo = parseGeoOrigin();
      const lines = [];

      // Nearest modeled hour marker to cursor position
      let nearestIdx = -1;
      let nearestDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < lastMean.length; i++) {
        const dx = wx - lastMean[i][0];
        const dy = wy - lastMean[i][1];
        const d = Math.hypot(dx, dy);
        if (d < nearestDist) {
          nearestDist = d;
          nearestIdx = i;
        }
      }

      if (nearestIdx >= 0 && lastOriginTime && Number.isFinite(lastOriginTime.getTime())) {
        const ts = new Date(lastOriginTime.getTime() + (nearestIdx + 1) * 3600 * 1000);
        lines.push(`Nearest model time: ${nearestIdx + 1}h (${formatDateHM(ts, lastTz)})`);
      }

      if (geo) {
        const { lat, lon } = nmToLatLon(wx, wy, geo.lat, geo.lon);
        const latLonLine = formatLatLonPair(lat, lon);
        setGeoReadout(
          `${latLonLine}\n${nmLine}${
            nearestIdx >= 0 && lastOriginTime && Number.isFinite(lastOriginTime.getTime())
              ? `\nNearest model time: ${nearestIdx + 1}h`
              : ""
          }`
        );
        lines.push(latLonLine, nmLine);
      } else {
        setGeoReadout(
          `${nmLine}${
            nearestIdx >= 0 && lastOriginTime && Number.isFinite(lastOriginTime.getTime())
              ? `\nNearest model time: ${nearestIdx + 1}h`
              : ""
          }`
        );
        lines.push(nmLine);
      }
      hoverInfo = { px, py, lines };
      renderLast();
    }

    canvas.addEventListener("mousemove", updateHoverReadout);
    canvas.addEventListener("mouseleave", () => {
      hoverInfo = null;
      renderLast();
      if (lastTraj && lastMean && parseGeoOrigin()) {
        setGeoReadout("Move over the map for lat/lon and Δ nm from origin.");
      } else if (lastTraj && lastMean) {
        setGeoReadout("");
      }
    });

    canvas.addEventListener("click", (e) => {
      resizeToDisplay();
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const px = (e.clientX - rect.left) * dpr;
      const py = (e.clientY - rect.top) * dpr;

      // If we already have a scene, interpret click in current view; otherwise default to a simple view.
      let startWorld;
      if (lastTraj && lastMean) {
        const b = boundsFromTraj(lastTraj, lastOrigin);
        const proj = createProjector(canvas, b, zoom);
        startWorld = proj.pxToWorld([px, py]);
      } else {
        // Default world view: [-30, 30] nm square
        const b = { minX: -30, maxX: 30, minY: -30, maxY: 30 };
        const proj = createProjector(canvas, b, zoom);
        startWorld = proj.pxToWorld([px, py]);
      }
      selectedOrigin = startWorld;
      setStatus("Origin selected. Press Run to start the calculation.");
    });

    runBtn?.addEventListener("click", () => {
      const geo = parseGeoOrigin();
      const origin = selectedOrigin ?? (geo ? [0, 0] : null);
      if (!origin) {
        setStatus("Click on the plot to set an origin, or enter latitude and longitude and press Run.");
        return;
      }
      runFromOrigin(origin);
    });

    // default origin time to now (local)
    if (originTimeEl && !originTimeEl.value) {
      const d = new Date();
      const pad2 = (n) => String(n).padStart(2, "0");
      originTimeEl.value = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(
        d.getHours()
      )}:${pad2(d.getMinutes())}`;
    }

    for (const el of [objSel, hoursEl, currentSpeedEl, currentDirEl, windSpeedEl, windDirEl, tzEl]) {
      el?.addEventListener("change", updateDiagnostics);
      el?.addEventListener("input", updateDiagnostics);
    }
    latEl?.addEventListener("input", () => {
      renderLast();
    });
    lonEl?.addEventListener("input", () => {
      renderLast();
    });
    updateDiagnostics();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();

