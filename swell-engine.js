/**
 * Spectral swell model — JavaScript port of SWELL.FOR (WSFO LAX).
 */

const PI = Math.PI;
const R_EARTH = 3484.0;

/** SWELL.FOR stores lat/lon as degrees ÷ this value (not full-precision rad). */
const DEG_PER_FORTRAN_RAD = 57.29;

const NB = [1, 15, 23, 27, 31, 35, 39, 43, 47];
const NE = [14, 22, 26, 30, 34, 38, 42, 46, 50];

/**
 * Matches SWELL.FOR LEAP: divisible by 4. Differs from pure Gregorian for e.g. 2100
 * (non-leap in Gregorian, leap here). Fetch dates are validated with Date.UTC in the UI.
 */
function leap(iy) {
  return iy % 4 === 0 ? 1 : 0;
}

function daysPerMonth(ileap) {
  return ileap === 1
    ? [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    : [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
}

/** Hours since 00 UTC 1 Jan (0 … 8759 or 0 … 8783), matching SUBROUTINE JULH. */
function julh(im, id, ih, ileap) {
  const dim = daysPerMonth(ileap);
  let doy = id;
  for (let m = 0; m < im - 1; m++) doy += dim[m];
  return (doy - 1) * 24 + ih;
}

/** Inverse of julh: MDH from hour index (wraps past year end like SUBROUTINE MDH). */
function mdh(ihnew, ileap) {
  let ihn = ihnew;
  if (ileap === 0 && ihnew >= 8760) ihn = ihnew - 8760;
  if (ileap === 1 && ihnew >= 8784) ihn = ihnew - 8784;
  const idays = Math.floor(ihn / 24) + 1;
  const nmh = ihn - (idays - 1) * 24;
  const dim = daysPerMonth(ileap);
  let rem = idays;
  let mi = 0;
  while (mi < 12 && rem > dim[mi]) {
    rem -= dim[mi];
    mi++;
  }
  return { month: mi + 1, day: rem, hour: nmh };
}

/**
 * Simulation UTC window (same year). Starts at first long-period arrival at the site.
 * Ends far enough after the last wind hour to allow swell decay in the hourly time loop; the
 * displayed series is trimmed afterward to when waves are “complete” at the site.
 */
function computeForecastWindowFromFetches(year, fcLatDeg, fcLonDeg, fetches) {
  const ileap = leap(year);
  const hYear = ileap === 1 ? 8784 : 8760;
  const T_LONG_PERIOD_SEC = 29.5;
  const cgNmPerH = 1.515 * T_LONG_PERIOD_SEC;
  const rfp = fcLatDeg / DEG_PER_FORTRAN_RAD;
  const gfp = fcLonDeg / DEG_PER_FORTRAN_RAD;

  let maxH = -Infinity;
  let arrivalMin = Infinity;

  for (let k = 0; k < fetches.length; k++) {
    const F = fetches[k];
    const p = F.primary;
    const h0 = julh(p.im, p.id, p.ih, ileap);
    maxH = Math.max(maxH, h0 + p.itd);
    const r3 = p.rlt3 / DEG_PER_FORTRAN_RAD;
    const g3 = p.rlg3 / DEG_PER_FORTRAN_RAD;
    const { dist: dNm } = sphere(rfp, gfp, r3, g3);
    const travelH = dNm / cgNmPerH;
    const arr = h0 + travelH;
    arrivalMin = Math.min(arrivalMin, arr);

  }

  if (!Number.isFinite(maxH) || !Number.isFinite(arrivalMin)) {
    const first = mdh(0, ileap);
    const last = mdh(Math.min(24 * 14, hYear - 1), ileap);
    return {
      firstFc: { month: first.month, day: first.day, hour: first.hour },
      lastFc: { month: last.month, day: last.day, hour: last.hour },
      startHourUtc: 0,
      endHourUtc: Math.min(24 * 14, hYear - 1),
    };
  }

  let startH = Math.max(0, Math.floor(arrivalMin));
  let endH = Math.max(maxH, startH) + POST_WIND_DECAY_SIM_H;
  endH = Math.min(endH, hYear - 1);
  if (endH <= startH) endH = Math.min(startH + 1, hYear - 1);
  const first = mdh(startH, ileap);
  const last = mdh(endH, ileap);
  return {
    firstFc: { month: first.month, day: first.day, hour: first.hour },
    lastFc: { month: last.month, day: last.day, hour: last.hour },
    startHourUtc: startH,
    endHourUtc: endH,
  };
}

function sphere(r0, g0, r1, g1) {
  const r = R_EARTH;
  const xo = r * Math.cos(r0) * Math.cos(g0);
  const yo = r * Math.cos(r0) * Math.sin(g0);
  const zo = r * Math.sin(r0);
  const x1 = r * Math.cos(r1) * Math.cos(g1);
  const y1 = r * Math.cos(r1) * Math.sin(g1);
  const z1 = r * Math.sin(r1);
  const dsq = (xo - x1) ** 2 + (yo - y1) ** 2 + (zo - z1) ** 2;
  const d2 = 0.5 * Math.sqrt(dsq);
  const sidesq = r ** 2 - d2 ** 2;
  const side = Math.sqrt(sidesq);
  const arg = d2 / side;
  const arg1 = Math.atan(arg);
  const ang = 2.0 * arg1;
  const dist = r * ang;
  return { dist, ang };
}

function angleSpherical(a, b, c) {
  const s = (a + b + c) / 2.0;
  const sma = s - a;
  if (Math.abs(sma) < 0.001) return PI;
  const smb = s - b;
  const smc = s - c;
  const rad = (Math.sin(smb) * Math.sin(smc)) / (Math.sin(s) * Math.sin(sma));
  const arg = Math.sqrt(rad);
  const arg1 = Math.atan(arg);
  return 2.0 * arg1;
}

function dtheta(rlt, rlg, ifr, irr, j, width) {
  const RLAT = 0.0;
  const { ang: angc } = sphere(rlt[ifr][j], rlg[ifr][j], rlt[irr][j], rlg[irr][j]);
  const { ang: anga } = sphere(rlt[ifr][j], rlg[ifr][j], RLAT, rlg[ifr][j]);
  const { ang: angb } = sphere(rlt[irr][j], rlg[irr][j], RLAT, rlg[ifr][j]);
  const beta = angleSpherical(angb, anga, angc);
  const pin = -PI;
  const pi2 = PI / 2.0;
  const pi2n = -PI / 2.0;
  const r = R_EARTH;
  let alpha = pi2 - beta;
  const lat = rlt[ifr][j];
  const lng = rlg[ifr][j];
  const dlat = (Math.cos(alpha) / r) * width / 2.0;
  let dlong;
  if (alpha === pi2 || alpha === pi2n) dlong = width / (2.0 * r * Math.cos(lat));
  else dlong = (Math.tan(alpha) * dlat) / Math.cos(lat);
  let long1 = lng + dlong;
  let long2 = lng - dlong;
  let test = rlg[ifr][j];
  let test1 = rlg[irr][j];
  if (rlg[ifr][j] < 0) test = 2 * PI + rlg[ifr][j];
  if (rlg[irr][j] < 0) test1 = 2 * PI + rlg[irr][j];
  let lat1;
  let lat2;
  if ((test < test1 && lat < 0) || (test > test1 && lat > 0)) {
    lat1 = lat - dlat;
    lat2 = lat + dlat;
  } else {
    lat1 = lat + dlat;
    lat2 = lat - dlat;
  }
  if (long1 > PI) long1 -= 2 * PI;
  if (long2 > PI) long2 -= 2 * PI;
  if (long1 < pin) long1 = 2 * PI + long1;
  if (long2 < pin) long2 = 2 * PI + long2;
  return { lat1, long1, lat2, long2 };
}

function sdataSlot(rlt, rlg, wd, j) {
  const pi2 = PI / 2.0;
  let { lat1, long1, lat2, long2 } = dtheta(rlt, rlg, 1, 0, j, wd[0][j]);
  let { dist: c } = sphere(rlt[0][j], rlg[0][j], rlt[1][j], rlg[1][j]);
  let { dist: a, ang: anga } = sphere(rlt[1][j], rlg[1][j], rlt[4][j], rlg[4][j]);
  let { dist: b, ang: angb } = sphere(rlt[4][j], rlg[4][j], rlt[0][j], rlg[0][j]);
  const idf1 = b;
  const ifl1 = c;
  let { ang: angd } = sphere(rlt[4][j], rlg[4][j], lat1, long1);
  let { ang: ange } = sphere(rlt[1][j], rlg[1][j], lat1, long1);
  const eata = angleSpherical(anga, angd, ange);
  const ai1 = pi2 - eata;
  ({ ang: angd } = sphere(rlt[4][j], rlg[4][j], lat2, long2));
  ({ ang: ange } = sphere(rlt[1][j], rlg[1][j], lat2, long2));
  const fata = angleSpherical(anga, angd, ange);
  const ai2 = fata - pi2;
  ({ lat1, long1, lat2, long2 } = dtheta(rlt, rlg, 2, 3, j, wd[1][j]));
  ({ dist: c } = sphere(rlt[2][j], rlg[2][j], rlt[3][j], rlg[3][j]));
  ({ dist: a, ang: anga } = sphere(rlt[3][j], rlg[3][j], rlt[4][j], rlg[4][j]));
  ({ dist: b, ang: angb } = sphere(rlt[4][j], rlg[4][j], rlt[2][j], rlg[2][j]));
  const idf2 = b;
  const ifl2 = c;
  let af1;
  let af2;
  if (angb === 0.0 || b === 0.0) {
    af1 = pi2;
    af2 = -pi2;
  } else {
    ({ ang: angd } = sphere(rlt[4][j], rlg[4][j], lat1, long1));
    ({ ang: ange } = sphere(rlt[2][j], rlg[2][j], lat1, long1));
    const eata2 = angleSpherical(angb, angd, ange);
    af1 = pi2 - eata2;
    ({ ang: angd } = sphere(rlt[4][j], rlg[4][j], lat2, long2));
    ({ ang: ange } = sphere(rlt[2][j], rlg[2][j], lat2, long2));
    const fata2 = angleSpherical(angb, angd, ange);
    af2 = fata2 - pi2;
  }
  const itt = Math.abs(Math.trunc((af1 - af2) * DEG_PER_FORTRAN_RAD + 0.5));
  return {
    ai1,
    ai2,
    af1,
    af2,
    idf1: Math.trunc(idf1),
    idf2: Math.trunc(idf2),
    ifl1: Math.trunc(ifl1),
    ifl2: Math.trunc(ifl2),
    idt: itt,
  };
}

/**
 * Great-circle initial bearing (°) from forecast point to the final fetch *leading*
 * edge (front of the sea). This is the direction from the beach toward the storm
 * — swell “comes from” this compass bearing (met convention).
 * r*, g* in pseudo-radians (deg / DEG_PER_FORTRAN_RAD) like the Fortran arrays.
 */
function swellFromFrontBearingDeg(rForecast, gForecast, rFrontLead, gFrontLead) {
  const dLon = gFrontLead - gForecast;
  const y = Math.sin(dLon) * Math.cos(rFrontLead);
  const x =
    Math.cos(rForecast) * Math.sin(rFrontLead) -
    Math.sin(rForecast) * Math.cos(rFrontLead) * Math.cos(dLon);
  let deg = (Math.atan2(y, x) * 180.0) / PI;
  if (deg < 0) deg += 360.0;
  return deg;
}

function compassLabelFromDeg(alpha) {
  let label = "N";
  if (alpha > 22.5 && alpha <= 67.5) label = "NE";
  if (alpha > 67.5 && alpha <= 112.5) label = "E";
  if (alpha > 112.5 && alpha <= 157.5) label = "SE";
  if (alpha > 157.5 && alpha <= 202.5) label = "S";
  if (alpha > 202.5 && alpha <= 247.5) label = "SW";
  if (alpha > 247.5 && alpha <= 292.5) label = "W";
  if (alpha > 292.5 && alpha <= 337.5) label = "NW";
  return label;
}

/** Ft; Fortran uses 0.5 — lower here so small swells still show in charts. */
const MIN_HS_DISPLAY_FT = 0.05;

/**
 * Swell at the forecast site is “complete” once total spectral energy (variance ∝ Hₛ²)
 * at the target falls below this fraction of the run’s peak energy.
 */
const SWELL_COMPLETE_ENERGY_FRAC_OF_PEAK = 0.1;

/** Simulate at least this many hours after last wind so decay at the site is resolved. */
const POST_WIND_DECAY_SIM_H = 45 * 24;

/** Seconds past modal period: arrival Hₛ uses only bins with T ≥ Tₘₒd + this. */
const ARRIVAL_AFTER_PEAK_SEC = 5.0;

function binPeriod(i) {
  return 29.5 - (i + 1) * 0.5;
}

function modalPeriodFromE(e) {
  let emax = 0.0;
  let tmod = 0.0;
  for (let i = 0; i < 50; i++) {
    if (e[i] > emax) {
      emax = e[i];
      tmod = binPeriod(i);
    }
  }
  return { tmod, emax };
}

/** Hₛ from variance in bins with period ≥ tmod + ARRIVAL_AFTER_PEAK_SEC (longer-period / later-arriving tail). */
function arrivalHsFromE(e, tmod) {
  const thresh = tmod + ARRIVAL_AFTER_PEAK_SEC;
  let sum = 0.0;
  for (let i = 0; i < 50; i++) {
    if (binPeriod(i) >= thresh) sum += e[i];
  }
  if (sum < 0.001) return null;
  const sigh = 4.0 * Math.sqrt(sum);
  if (sigh < MIN_HS_DISPLAY_FT) return null;
  return sigh;
}

/**
 * Trim forecast rows so the series ends at the last time total energy at the site is still
 * ≥ SWELL_COMPLETE_ENERGY_FRAC_OF_PEAK × peak energy (E ∝ Hₛ²).
 */
function trimTimeStepsToSwellCompleteAtSite(timeSteps) {
  let peakHs = -Infinity;
  for (let i = 0; i < timeSteps.length; i++) {
    const t = timeSteps[i].total;
    if (t && Number.isFinite(t.sigh) && t.sigh > peakHs) peakHs = t.sigh;
  }
  if (!Number.isFinite(peakHs) || peakHs < 0) {
    return {
      timeSteps,
      peakHsFt: null,
      completeBelowHsFt: null,
      energyFracOfPeak: SWELL_COMPLETE_ENERGY_FRAC_OF_PEAK,
    };
  }
  const hsAtEnergyFrac = Math.sqrt(SWELL_COMPLETE_ENERGY_FRAC_OF_PEAK) * peakHs;
  const thr = Math.max(MIN_HS_DISPLAY_FT, hsAtEnergyFrac);
  let lastIdx = -1;
  for (let i = timeSteps.length - 1; i >= 0; i--) {
    const t = timeSteps[i].total;
    if (t && t.sigh >= thr) {
      lastIdx = i;
      break;
    }
  }
  if (lastIdx < 0) lastIdx = timeSteps.length - 1;
  const trimmed = timeSteps.slice(0, lastIdx + 1);
  return {
    timeSteps: trimmed,
    peakHsFt: peakHs,
    completeBelowHsFt: thr,
    energyFracOfPeak: SWELL_COMPLETE_ENERGY_FRAC_OF_PEAK,
  };
}

/** Drop leading hours before swell energy is reported at the site (noise floor). */
function trimTimeStepsFromEnergyOnset(timeSteps) {
  let start = -1;
  for (let i = 0; i < timeSteps.length; i++) {
    const t = timeSteps[i].total;
    if (t && Number.isFinite(t.sigh) && t.sigh >= MIN_HS_DISPLAY_FT) {
      start = i;
      break;
    }
  }
  if (start < 0) return timeSteps;
  return timeSteps.slice(start);
}

function fact(jj) {
  let ii = jj;
  let rout = 1.0;
  if (ii === 0) return rout;
  for (let i = 1; i <= 80; i++) {
    rout *= ii;
    ii -= 1;
    if (ii === 0) break;
  }
  return rout;
}

function cosf(m, angle) {
  const theta = angle / 2.0;
  let n = m * 2;
  let a = 1.0;
  let b = 0.0;
  const pi2 = PI / 2.0;
  for (;;) {
    if (n === 1) {
      b += a * (Math.sin(theta) + 1);
      break;
    }
    if (n === 0) {
      b += a * (theta + pi2);
      break;
    }
    b += (a / n) * Math.sin(theta) * Math.cos(theta) ** (n - 1);
    a = a * ((n - 1) / n);
    n -= 2;
  }
  return b;
}

function spec(f, efl, ru) {
  const tpi = 2.0 * PI;
  const g = 32.0;
  const fl = efl * 6000.0;
  const x = (g * fl) / ru ** 2;
  const sm = 2.2e-5 * (ru ** 5 / g ** 3) * x ** 0.8;
  const fm = 1.3 * (g / ru) * x ** -0.24;
  const amp = sm * (f / fm) ** -5;
  let arg = -1.0 * ((f / fm) ** -4 - 1.0);
  if (f < fm) arg = -1.75 * ((f / fm) ** -5 - 1.0);
  if (arg < -121.3) arg = -121.3;
  const s = amp * Math.exp(arg);
  const fbar = (tpi * f * ru) / g;
  const fmbar = (tpi * fm * ru) / g;
  let ifact;
  if (f >= fm) ifact = 11.5 / fbar ** 2.5;
  else ifact = (11.5 * fbar ** 5) / fmbar ** 7.5;
  if (ifact <= 0) ifact = 1;
  if (ifact > 20) ifact = 20;
  return { s, ifact: Math.trunc(ifact) };
}

function spread(ifact, th1, th2) {
  const pi2 = PI / 2.0;
  const two = 2.0;
  const tsm1 = two * ifact - 1;
  const tsp1 = two * ifact;
  const sp1 = ifact;
  const temp = fact(sp1);
  const temp1 = fact(tsp1);
  const temp2 = two ** tsm1 * (temp ** 2) / temp1;
  const temp3 = cosf(ifact, th1);
  const temp4 = cosf(ifact, th2);
  const sfact1 = (temp2 * temp3) / pi2;
  const sfact2 = (temp2 * temp4) / pi2;
  return Math.abs(sfact2 - sfact1);
}

function link(uu1, uu2, frq, dIn) {
  let d = dIn;
  if (d < 1) return d;
  d *= 6000.0;
  const g = 32.0;
  const u1 = uu1 * 1.67;
  const u1sq = u1 ** 2;
  const u2 = uu2 * 1.67;
  const u2sq = u2 ** 2;
  const f4 = frq ** 4;
  const u2u14 = (u2 / u1) ** 4;
  const u2g4 = (u2 / g) ** 4;
  let x1 = (g * d) / u1sq;
  let x2 = (x1 * u1sq) / (u2u14 * u2sq);
  const x888 = 1.0 / x1 ** 0.888;
  for (let iter = 0; iter < 200; iter++) {
    const x22 =
      1.0 / (u2u14 * x888 - 0.1165 * f4 * u2g4 * Math.log(x2 / x1)) ** 1.125;
    const quot = Math.abs((x22 - x2) / x2);
    if (quot <= 0.01) {
      d = (x22 * u2sq) / g;
      return d / 6000.0;
    }
    x2 = x22;
  }
  return dIn;
}

function fetchSub(energyState, idf1, idf2, ifl1, ifl2, ai1, ai2, af1, af2, ti, tf, u, ist, itf, ik, e, et) {
  const ikIdx = ik - 1;
  for (let idx = 0; idx < 50; idx++) {
    e[idx] = 0;
    if (ist[ikIdx] === 1) energyState.d[idx] = 0;
  }

  function label105() {
    if (ik === 8 || ist[ikIdx] === 2) {
      for (let idx = 0; idx < 50; idx++) {
        const t = 29.5 - (idx + 1) * 0.5;
        const f = 1 / t;
        let ev = energyState.eo[idx] * (itf[ikIdx] / 100);
        ev *= 1 - 35.0 * f ** 4 * tf;
        if (ev < 0.0) ev = 0.0;
        et[idx] += ev;
      }
      return;
    }
    if (ik < 8 && ist[ikIdx + 1] === 2) {
      for (let idx = 0; idx < 50; idx++) {
        energyState.d[idx] = 0;
        energyState.eo[idx] = 0;
      }
      energyState.iuold = u;
      energyState.otf = tf;
    }
  }

  if (ik !== 8) {
    if (ti <= 0 && ist[ikIdx] === 1) {
      label105();
      return;
    }
  }
  if (ti <= 0 && ist[ikIdx] === 2) {
    label105();
    return;
  }

  let dir = idf1 + ifl1;
  let dfr = idf2 + ifl2;
  if (dfr === dir) dfr += 5;
  const dif = idf1;
  let dff = idf2;
  if (dff === dif) dff += 5;
  const dtfmx = tf * 1.515 * 29.0;
  const dtimx = ti * 1.515 * 29.0;
  const dtfmn = tf * 1.515 * 4.0;
  const dtimn = ti * 1.515 * 4.0;
  if (dtfmx < dif && dtimx < dff) {
    label105();
    return;
  }
  if (dtfmn > dir && dtimn > dfr) {
    label105();
    return;
  }
  const q = (ti - tf) / (dir - dfr);
  const s = (ti - tf) / (dif - dff);
  const ru = u * (5.0 / 3.0);

  for (let I = 1; I <= 50; I++) {
    const i = I - 1;
    let tff = tf;
    let di = 0.0;
    let df = 0.0;
    let efl = 0.0;
    const t = 29.5 - I * 0.5;
    const f = 1.0 / t;
    const tp1 = 29.5 - (I + 1) * 0.5;
    const tm1 = 29.5 - (I - 1) * 0.5;
    const fp1 = 1.0 / tp1;
    const fm1 = 1.0 / tm1;
    const deltaf = (fp1 - fm1) / 2.0;
    const cg = 1.515 * t;
    const dtf = cg * tf;
    const dti = cg * ti;

    if (dtf < dff && dti < dif) continue;
    if (dtf > dfr && dti > dir) continue;

    if (dtf >= dff && dtf <= dfr) {
      df = dtf;
      if (dti >= dif && dti <= dir) di = dti;
      else if (dti < dif) di = (tf - s * dff) / (1.0 / cg - s);
      else if (dti > dir) di = (tf - q * dfr) / (1.0 / cg - q);
    } else if (dtf < dff && dti > dif) {
      df = (tf - s * dff) / (1.0 / cg - s);
      if (dti <= dir) di = dti;
      else di = (tf - q * dfr) / (1.0 / cg - q);
    } else {
      df = (tf - q * dfr) / (1.0 / cg - q);
      if (dti >= dif) di = dti;
      else di = (tf - s * dff) / (1.0 / cg - s);
    }

    efl = di - df;
    if (efl <= 1) continue;

    if (ist[ikIdx] === 2 && u > energyState.iuold) {
      energyState.d[i] = link(energyState.iuold, u, f, energyState.d[i]);
    }
    if (ist[ikIdx] === 2) {
      efl += energyState.d[i];
      if (efl <= 0.0) continue;
    }

    const fmin = 0.0125 * u * u * u;
    if (efl > fmin) efl = fmin;
    const { s: sp, ifact } = spec(f, efl, ru);
    const si = spread(ifact, ai1, ai2);
    const sf = spread(ifact, af1, af2);
    let ae;
    // SWELL.FOR: AE=SF+(SF-SI)/(DFF-DIR)*(DF-DFF). Same as linear blend from SF at DFF to SI at DIR.
    // Only skip when DIR≈DFF (true degeneracy). A 1 NM guard was wrong: narrow but valid corridors
    // often have |DFF-DIR| < 1 and must keep the (SF-SI) term or swell is over-decayed.
    const spreadSpan = dir - dff;
    if (Math.abs(spreadSpan) < 1e-9) ae = sf;
    else ae = sf + ((si - sf) * (df - dff)) / spreadSpan;
    e[i] = sp * deltaf * ae;
    if (!Number.isFinite(e[i]) || Number.isNaN(e[i])) e[i] = 0.0;

    if (e[i] <= 0.0 || efl <= 1) e[i] = 0.0;

    if (ik === 8 || ist[ikIdx] === 2) {
      if (energyState.eo[i] > e[i]) tff = energyState.otf;
      if (energyState.eo[i] > e[i]) e[i] = energyState.eo[i];
    } else if (ik < 8 && ist[ikIdx + 1] === 2) {
      energyState.eo[i] = e[i];
      energyState.d[i] = efl;
      energyState.iuold = u;
      energyState.otf = tf;
      continue;
    }
    e[i] = (e[i] * itf[ikIdx]) / 100.0;
    e[i] *= 1.0 - 35.0 * f ** 4 * tff;
    if (e[i] < 0.0) e[i] = 0.0;
    et[i] += e[i];
  }
}

function outSpectrum(e) {
  let sum = 0.0;
  let fsum = 0.0;
  for (let i = 0; i < 50; i++) {
    sum += e[i];
    const t = 29.5 - (i + 1) * 0.5;
    const f = 1.0 / t;
    fsum += e[i] * f * f;
  }
  if (fsum <= 0 || sum < 0.001) return null;
  const sigh = 4.0 * Math.sqrt(sum);
  const tbar = Math.sqrt(sum / fsum);
  if (sigh < MIN_HS_DISPLAY_FT) return null;
  const { tmod } = modalPeriodFromE(e);
  const sighArrival = arrivalHsFromE(e, tmod);
  const bands = [];
  for (let k = 0; k < 9; k++) {
    let psum = 0.0;
    for (let j = NB[k] - 1; j < NE[k]; j++) psum += e[j];
    bands.push(Math.round(929.0 * psum));
  }
  return { sigh, tbar, tmod, sighArrival, bands };
}

function outTotal(et) {
  let sumt = 0.0;
  let fsum0 = 0.0;
  for (let i = 0; i < 50; i++) {
    sumt += et[i];
    const t = 29.5 - (i + 1) * 0.5;
    const f = 1.0 / t;
    fsum0 += et[i] * f * f;
  }
  if (fsum0 <= 0 || sumt < 0.001) return null;
  const sigh = 4.0 * Math.sqrt(sumt);
  const t0 = Math.sqrt(sumt / fsum0);
  if (sigh < MIN_HS_DISPLAY_FT) return null;
  const { tmod } = modalPeriodFromE(et);
  const sighArrival = arrivalHsFromE(et, tmod);
  const bands = [];
  for (let k = 0; k < 9; k++) {
    let psumt = 0.0;
    for (let j = NB[k] - 1; j < NE[k]; j++) psumt += et[j];
    bands.push(Math.round(929.0 * psumt));
  }
  return { sigh, t0, tmod, sighArrival, bands };
}

function degToRL(latDeg, lonDeg) {
  return { r: latDeg / DEG_PER_FORTRAN_RAD, g: lonDeg / DEG_PER_FORTRAN_RAD };
}

/**
 * Maps UI “front / rear of fetch” midpoints into RLT/RLG the way SWELL.FOR SDATA expects:
 * RLT(1),RLG(1) = front of initial sea, RLT(2),RLG(2) = rear of initial sea,
 * RLT(3),RLG(3) = front of final sea, RLT(4),RLG(4) = rear of final sea.
 * SUBROUTINE SPHERE then uses distance(1,2) as fetch length and distance(5,3) as final
 * decay distance — those chords must be between **midpoints along fetch**, not perpendicular
 * corners. Across-fetch width is applied inside SUBROUTINE DTHETA via WD(*), not by offsetting
 * these points to Fa/Ra/Fb/Rb (doing so corrupted IFL* / IDF* and blew up swell at the site).
 *
 * Single-rectangle UI: initial and final sea share the same box (1=3, 2=4).
 */
function expandSimpleFetchCornersDeg(frontLat, frontLon, rearLat, rearLon, _widthNm) {
  return {
    rlt1: frontLat,
    rlg1: frontLon,
    rlt2: rearLat,
    rlg2: rearLon,
    rlt3: frontLat,
    rlg3: frontLon,
    rlt4: rearLat,
    rlg4: rearLon,
  };
}

const FT_PER_M = 3.28084;
const KNOT_TO_MS = 0.514444;

/**
 * Order-of-magnitude Hₛ at the generating area (summary only). The coefficient form
 * 0.016·U(kt)·√F(NM) returns **meters** in standard references; we convert to feet and
 * cap at a Pierson–Moskowitz style fully-developed limit so the line isn’t below
 * physically consistent decayed swell at the target.
 */
function estimateSignificantHeightFetchFrontFt(windKt, fetchLengthNm) {
  const U = Math.max(0, windKt);
  const F = Math.max(1, fetchLengthNm);
  const hsFetchLimitedM = 0.016 * U * Math.sqrt(F);
  const uMs = U * KNOT_TO_MS;
  const hsPmM = 0.0246 * uMs * uMs;
  const hsM = Math.min(hsFetchLimitedM, hsPmM);
  return hsM * FT_PER_M;
}

/**
 * Modal period (s) at the fetch: scans SUBROUTINE SPEC on the same 50 bands as FETCH,
 * using representative effective fetch EFL = min(geometric NM, FMIN cap). This matches
 * the spectral peak better than the closed-form fm alone (fixes misleading labels when
 * wind increases on a continuation fetch).
 */
function estimateModalPeriodSecondsFromSpec(windKt, effectiveFetchNm) {
  const ru = Math.max(0.01, windKt) * (5.0 / 3.0);
  let efl = Math.max(1, effectiveFetchNm);
  const fminCap = 0.0125 * windKt ** 3;
  if (efl > fminCap) efl = fminCap;
  let smax = -1;
  let tAtPeak = 12.0;
  for (let I = 1; I <= 50; I++) {
    const t = 29.5 - I * 0.5;
    const f = 1.0 / t;
    const { s } = spec(f, efl, ru);
    if (s > smax) {
      smax = s;
      tAtPeak = t;
    }
  }
  return tAtPeak;
}

function fminCapNm(windKt) {
  return 0.0125 * windKt ** 3;
}

/**
 * Representative effective fetch (NM) passed into SPEC after the Fortran FMIN cap:
 * min(geometric final-side length, 0.0125·U³). Per-frequency efl in FETCH also uses
 * space–time intersection before this cap.
 */
function representativeEffectiveFetchNm(geometricFetchNm, windKt) {
  const g = Math.max(1, geometricFetchNm);
  const cap = fminCapNm(windKt);
  return Math.min(g, cap);
}

function limitingFactorFetchSea(windKt, geometricFetchNm, durationH, modalPeriodSec) {
  const U = Math.max(0, windKt);
  const F = Math.max(1, geometricFetchNm);
  const hsFetchLimitedM = 0.016 * U * Math.sqrt(F);
  const uMs = U * KNOT_TO_MS;
  const hsPmM = 0.0246 * uMs * uMs;
  if (hsFetchLimitedM >= hsPmM) {
    return {
      shortLabel: "Fully Developed Sea",
      detail:
        "Hs is capped by the Pierson–Moskowitz wind-sea limit; more fetch does not increase source height in this estimate.",
    };
  }
  const Tm = modalPeriodSec > 0 ? modalPeriodSec : 12;
  const hoursCross = F / (1.515 * Math.max(3, Tm));
  if (durationH < Math.max(4, hoursCross * 0.82)) {
    return {
      shortLabel: "Fetch duration",
      detail:
        "Wind duration is shorter than the time for wave energy to cross the fetch at the modal period (~group speed).",
    };
  }
  return {
    shortLabel: "Fetch length",
    detail: "Geometric fetch distance limits growth before duration or the PM cap binds.",
  };
}

function runSwellModel(cfg) {
  const year = cfg.year;
  const ileap = leap(year);
  const rlt = Array.from({ length: 5 }, () => new Array(8).fill(0));
  const rlg = Array.from({ length: 5 }, () => new Array(8).fill(0));
  const im = new Array(8).fill(0);
  const id = new Array(8).fill(0);
  const ih = new Array(8).fill(0);
  const u = new Array(8).fill(0);
  const itd = new Array(8).fill(0);
  const wd = Array.from({ length: 2 }, () => new Array(8).fill(0));
  const itf = new Array(8).fill(100);
  const ist = new Array(8).fill(-1);

  const fc = degToRL(cfg.fcLatDeg, cfg.fcLonDeg);
  for (let jj = 0; jj < 8; jj++) {
    rlt[4][jj] = fc.r;
    rlg[4][jj] = fc.g;
  }

  let j = 0;
  const nCfg = cfg.fetches.length;
  for (let n = 0; n < nCfg && j < 8; n++) {
    const F = cfg.fetches[n];
    const p = F.primary;
    if (n === 0) {
      ist[j] = 1;
      im[j] = p.im;
      id[j] = p.id;
      ih[j] = p.ih;
      u[j] = p.u;
      itd[j] = p.itd;
      const pa = degToRL(p.rlt1, p.rlg1);
      const pb = degToRL(p.rlt2, p.rlg2);
      const pc = degToRL(p.rlt3, p.rlg3);
      const pd = degToRL(p.rlt4, p.rlg4);
      rlt[0][j] = pa.r;
      rlg[0][j] = pa.g;
      rlt[1][j] = pb.r;
      rlg[1][j] = pb.g;
      rlt[2][j] = pc.r;
      rlg[2][j] = pc.g;
      rlt[3][j] = pd.r;
      rlg[3][j] = pd.g;
      wd[0][j] = p.wd1;
      wd[1][j] = p.wd2;
      itf[j] = Number.isFinite(p.itf) ? Math.min(100, Math.max(0, Math.round(p.itf))) : 100;
      j += 1;
    } else {
      if (n !== 1) break;
      /* Continuation fetch (Fortran IST=2): initial sea = previous slot’s final leading/trailing. */
      const prev = j - 1;
      ist[j] = 2;
      rlt[0][j] = rlt[2][prev];
      rlg[0][j] = rlg[2][prev];
      rlt[1][j] = rlt[3][prev];
      rlg[1][j] = rlg[3][prev];
      im[j] = p.im;
      id[j] = p.id;
      ih[j] = p.ih;
      u[j] = p.u;
      itd[j] = p.itd;
      const pc = degToRL(p.rlt3, p.rlg3);
      const pd = degToRL(p.rlt4, p.rlg4);
      rlt[2][j] = pc.r;
      rlg[2][j] = pc.g;
      rlt[3][j] = pd.r;
      rlg[3][j] = pd.g;
      wd[0][j] = wd[0][prev];
      wd[1][j] = p.wd2;
      itf[j] = itf[prev];
      j += 1;
    }
  }

  const imf = cfg.firstFc.month;
  const idf = cfg.firstFc.day;
  const ihf = cfg.firstFc.hour;
  const iml = cfg.lastFc.month;

  /* Canonical 0…hYear−1 timeline from computeForecastWindowFromFetches (avoids mdh/julh month mismatch). */
  let ifirh = cfg.startHourUtc;
  let ilash = cfg.endHourUtc;
  if (ifirh == null || ilash == null) {
    const ihl = cfg.lastFc.hour;
    let iflag = 0;
    for (let i = 0; i < 8; i++) {
      if (ist[i] === -1) continue;
      if (im[i] === 12 && iml === 1) iflag = 1;
    }
    const ity = 24 * 365;
    ifirh = julh(imf, idf, ihf, ileap);
    ilash = julh(iml, cfg.lastFc.day, ihl, ileap);
    if (iflag !== 0) {
      ilash += ity;
      if (ileap === 1) ilash += 24;
      if (imf === 1) {
        ifirh += ity;
        if (ileap === 1) ifirh += 24;
      }
    }
  }
  /* Hourly steps for chart/table; SWELL.FOR listing uses 6 h — finer TI/TF here. */
  const stepH = 1;
  const rmax = (ilash - ifirh) / stepH;
  let imax = Math.trunc(rmax);
  const check = rmax - imax;
  if (check > 0.1) imax += 1;

  const ai = Array.from({ length: 8 }, () => [0, 0]);
  const af = Array.from({ length: 8 }, () => [0, 0]);
  const idf1 = new Array(8).fill(0);
  const idf2 = new Array(8).fill(0);
  const ifl1 = new Array(8).fill(0);
  const ifl2 = new Array(8).fill(0);
  const idt = new Array(8).fill(0);
  const idirc = new Array(8).fill("");
  const icompa = new Array(8).fill(0);
  const ihour = new Array(8).fill(0);

  for (let i = 0; i < 8; i++) {
    if (ist[i] === -1) continue;
    let jh = julh(im[i], id[i], ih[i], ileap);
    if (ifirh >= 8760 && im[i] < 12) jh += 8760;
    if (ifirh >= 8760 && im[i] < 12 && ileap === 1) jh += 24;
    ihour[i] = jh;
    const sd = sdataSlot(rlt, rlg, wd, i);
    ai[i][0] = sd.ai1;
    ai[i][1] = sd.ai2;
    af[i][0] = sd.af1;
    af[i][1] = sd.af2;
    idf1[i] = sd.idf1;
    idf2[i] = sd.idf2;
    ifl1[i] = sd.ifl1;
    ifl2[i] = sd.ifl2;
    idt[i] = sd.idt;
    const br = swellFromFrontBearingDeg(
      rlt[4][i],
      rlg[4][i],
      rlt[2][i],
      rlg[2][i]
    );
    icompa[i] = br;
    idirc[i] = compassLabelFromDeg(br);
  }

  const summary = {
    forecastPoint: { lat: cfg.fcLatDeg, lon: cfg.fcLonDeg },
    firstFc: cfg.firstFc,
    lastFc: cfg.lastFc,
    year,
    fetches: [],
  };

  for (let i = 0; i < 8; i++) {
    if (ist[i] === -1) continue;
    const fn = i + 1;
    const spreadFrom = Math.round(icompa[i] - idt[i] / 2);
    let sf = spreadFrom;
    let st = Math.round(icompa[i] + idt[i] / 2);
    if (st > 360) st -= 360;
    if (sf > 360) sf -= 360;
    summary.fetches.push({
      slot: i + 1,
      fetchNumber: fn,
      isContinuation: ist[i] === 2,
      start: { m: im[i], d: id[i], h: ih[i] },
      windKt: u[i],
      durationH: itd[i],
      idf1: idf1[i],
      idf2: idf2[i],
      ifl1: ifl1[i],
      ifl2: ifl2[i],
      frontSeaHsFtEst: estimateSignificantHeightFetchFrontFt(u[i], ifl1[i]),
      directionLabel: idirc[i],
      directionDeg: Math.round(icompa[i]),
      spreadDeg: idt[i],
      spreadFrom: sf,
      spreadTo: st,
      coordsDeg: {
        initLead: [rlt[0][i] * DEG_PER_FORTRAN_RAD, rlg[0][i] * DEG_PER_FORTRAN_RAD],
        initTrail: [rlt[1][i] * DEG_PER_FORTRAN_RAD, rlg[1][i] * DEG_PER_FORTRAN_RAD],
        finalLead: [rlt[2][i] * DEG_PER_FORTRAN_RAD, rlg[2][i] * DEG_PER_FORTRAN_RAD],
        finalTrail: [rlt[3][i] * DEG_PER_FORTRAN_RAD, rlg[3][i] * DEG_PER_FORTRAN_RAD],
      },
    });
  }

  let lastActive = -1;
  for (let i = 0; i < 8; i++) {
    if (ist[i] !== -1) lastActive = i;
  }
  if (lastActive >= 0) {
    const sfa = Math.round(icompa[lastActive] - idt[lastActive] / 2);
    let sta = Math.round(icompa[lastActive] + idt[lastActive] / 2);
    if (sta > 360) sta -= 360;
    if (sfa > 360) sfa -= 360;
    const uL = u[lastActive];
    const geomNm = ifl2[lastActive];
    const capNm = fminCapNm(uL);
    const effNm = representativeEffectiveFetchNm(geomNm, uL);
    const peakPeriodSec = estimateModalPeriodSecondsFromSpec(uL, effNm);
    const lim = limitingFactorFetchSea(uL, geomNm, itd[lastActive], peakPeriodSec);
    summary.eventSummary = {
      seaHsFtEst: estimateSignificantHeightFetchFrontFt(uL, geomNm),
      peakPeriodSec,
      limitingShort: lim.shortLabel,
      limitingDetail: lim.detail,
      geometricFetchNm: geomNm,
      fminCapNm: Math.round(capNm * 10) / 10,
      effectiveFetchNm: Math.round(effNm * 10) / 10,
      decayFinalNm: idf2[lastActive],
      directionLabel: idirc[lastActive],
      directionDeg: Math.round(icompa[lastActive]),
      spreadFrom: sfa,
      spreadTo: sta,
      fetchMode: nCfg === 2 ? "continuation" : "single",
    };
  }

  const energyState = {
    eo: new Array(50).fill(0),
    d: new Array(50).fill(0),
    iuold: 0,
    otf: 0,
  };

  const timeSteps = [];
  for (let icnt = 0; icnt <= imax; icnt++) {
    const ifhour = ifirh + icnt * stepH;
    const et = new Array(50).fill(0);
    const tiArr = new Array(8);
    const tfArr = new Array(8);
    for (let idx = 0; idx < 8; idx++) {
      if (ist[idx] === -1) continue;
      tiArr[idx] = ifhour - ihour[idx];
      tfArr[idx] = tiArr[idx] - itd[idx];
      if (tfArr[idx] <= 0) tfArr[idx] = 0;
    }

    const md = mdh(ifhour, ileap);
    const row = {
      month: md.month,
      day: md.day,
      hour: md.hour,
      byFetch: [],
      total: null,
    };

    for (let I = 1; I <= 8; I++) {
      const i = I - 1;
      if (ist[i] === -1) continue;
      const II = I;
      const ti = tiArr[i];
      let tf = tfArr[i];
      let shouldFetch = false;
      if (ti > 0) shouldFetch = true;
      else if (I === 1) shouldFetch = false;
      else if (ist[i] === 2 && tiArr[i - 1] <= 0) shouldFetch = false;
      else if (ist[i] === 2) shouldFetch = true;
      else shouldFetch = false;

      if (!shouldFetch) continue;

      const e = new Array(50).fill(0);
      fetchSub(
        energyState,
        idf1[i],
        idf2[i],
        ifl1[i],
        ifl2[i],
        ai[i][0],
        ai[i][1],
        af[i][0],
        af[i][1],
        ti,
        tf,
        u[i],
        ist,
        itf,
        I,
        e,
        et
      );

      if (I !== 8 && ist[i + 1] === 2) {
        /* skip per-fetch OUT */
      } else {
        const o = outSpectrum(e);
        if (o) row.byFetch.push({ fetchNum: II, ...o });
      }
    }
    row.total = outTotal(et);
    timeSteps.push(row);
  }

  const trimmedOnset = trimTimeStepsFromEnergyOnset(timeSteps);
  const trimmed = trimTimeStepsToSwellCompleteAtSite(trimmedOnset);
  const outSteps = trimmed.timeSteps;
  const lastRow = outSteps[outSteps.length - 1];
  if (lastRow) {
    summary.lastFc = { month: lastRow.month, day: lastRow.day, hour: lastRow.hour };
  }
  summary.swellEventAtSite = {
    peakHsFt: trimmed.peakHsFt,
    completeBelowHsFt: trimmed.completeBelowHsFt,
    energyFracOfPeak: trimmed.energyFracOfPeak,
  };

  return { summary, timeSteps: outSteps, imax: outSteps.length - 1 };
}
