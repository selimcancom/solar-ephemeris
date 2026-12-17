/**
 * Pure numerical root-finding, extremum-finding, and 1D interval set algebra
 * used for sub-10ms solar crossing, transit, twilight, and light-window searches.
 */

const GOLDEN_RATIO_CONJUGATE = (3 - Math.sqrt(5)) / 2;

export interface NumericInterval {
  readonly start: number;
  readonly end: number;
}

export interface CrossingPoint {
  readonly offsetSeconds: number;
  readonly direction: "rise" | "set";
}

export interface ExtremumPoint {
  readonly offsetSeconds: number;
  readonly value: number;
  readonly kind: "max" | "min";
}

export interface CrossingScanOptions {
  /** Desired root accuracy in seconds. Default 1e-4 s (0.1 ms). */
  readonly rootTolSeconds?: number;
  /** Coarse scan step in seconds when omitted: 300 s (<= 14d) or 900 s (> 14d). */
  readonly coarseStepSeconds?: number;
  /**
   * Optional predicate indicating a bracket `[tA, tB]` should be recursively
   * subdivided (for example during rapid near-zenith azimuth sweeps).
   */
  readonly needsSubdivision?: (tA: number, tB: number, fA: number, fB: number) => boolean;
  /** Minimum subdivided bracket width in seconds when `needsSubdivision` triggers. Default 5 s. */
  readonly minSubdivisionStepSeconds?: number;
}

export interface CrossingScanResult {
  readonly crossings: readonly CrossingPoint[];
  readonly aboveIntervals: readonly NumericInterval[];
  readonly aboveSeconds: number;
}

/**
 * Brent-Dekker root finder on a bracket `[a, b]` with `fa * fb <= 0`.
 * Guaranteed superlinear convergence with bisection fallback to `tolX`.
 */
export function brentRoot(
  fn: (x: number) => number,
  aInit: number,
  bInit: number,
  faInit: number,
  fbInit: number,
  tolX = 1e-4,
  maxIterations = 100,
): number {
  let a = aInit;
  let b = bInit;
  let fa = faInit;
  let fb = fbInit;

  if (fa === 0) {
    return a;
  }
  if (fb === 0) {
    return b;
  }

  let c = a;
  let fc = fa;
  let d = b - a;
  let e = d;

  for (let iter = 0; iter < maxIterations; iter++) {
    if ((fb > 0 && fc > 0) || (fb < 0 && fc < 0)) {
      c = a;
      fc = fa;
      d = b - a;
      e = d;
    }

    if (Math.abs(fc) < Math.abs(fb)) {
      a = b;
      b = c;
      c = a;
      fa = fb;
      fb = fc;
      fc = fa;
    }

    const tol1 = 2 * Number.EPSILON * Math.abs(b) + 0.5 * tolX;
    const xm = 0.5 * (c - b);

    if (Math.abs(xm) <= tol1 || fb === 0) {
      return b;
    }

    if (Math.abs(e) >= tol1 && Math.abs(fa) > Math.abs(fb)) {
      const s = fb / fa;
      let p: number;
      let q: number;

      if (a === c) {
        p = 2 * xm * s;
        q = 1 - s;
      } else {
        const qRatio = fa / fc;
        const rRatio = fb / fc;
        p = s * (2 * xm * qRatio * (qRatio - rRatio) - (b - a) * (rRatio - 1));
        q = (qRatio - 1) * (rRatio - 1) * (s - 1);
      }

      if (p > 0) {
        q = -q;
      }
      p = Math.abs(p);

      const min1 = 3 * xm * q - Math.abs(tol1 * q);
      const min2 = Math.abs(e * q);
      if (2 * p < Math.min(min1, min2)) {
        e = d;
        d = p / q;
      } else {
        d = xm;
        e = d;
      }
    } else {
      d = xm;
      e = d;
    }

    a = b;
    fa = fb;
    if (Math.abs(d) > tol1) {
      b += d;
    } else {
      b += xm >= 0 ? tol1 : -tol1;
    }
    fb = fn(b);
  }

  return b;
}

/**
 * Golden-section search for a local maximum (`findMax = true`) or minimum (`findMax = false`)
 * of a unimodal function on `[a, b]`.
 */
export function goldenSectionExtremum(
  fn: (x: number) => number,
  aInit: number,
  bInit: number,
  findMax: boolean,
  tolX = 1e-3,
  maxIterations = 120,
): { readonly x: number; readonly value: number } {
  const sign = findMax ? 1 : -1;
  let a = aInit;
  let b = bInit;
  let x1 = a + GOLDEN_RATIO_CONJUGATE * (b - a);
  let x2 = b - GOLDEN_RATIO_CONJUGATE * (b - a);
  let f1 = sign * fn(x1);
  let f2 = sign * fn(x2);

  for (let iter = 0; iter < maxIterations && b - a > tolX; iter++) {
    if (f1 < f2) {
      a = x1;
      x1 = x2;
      f1 = f2;
      x2 = b - GOLDEN_RATIO_CONJUGATE * (b - a);
      f2 = sign * fn(x2);
    } else {
      b = x2;
      x2 = x1;
      f2 = f1;
      x1 = a + GOLDEN_RATIO_CONJUGATE * (b - a);
      f1 = sign * fn(x1);
    }
  }

  const xMid = 0.5 * (a + b);
  return { x: xMid, value: fn(xMid) };
}

/**
 * Refines a local maximum or minimum inside `[a, b]` using bracketed golden-section
 * narrowing followed by Brent root-finding on the central-difference derivative `df/dt = 0`.
 * Achieves sub-millisecond accuracy (`< 0.005 s`) on smooth solar altitude curves.
 */
export function refineExtremumWithDerivativeBrent(
  fn: (x: number) => number,
  a: number,
  b: number,
  findMax: boolean,
  tolX = 1e-3,
): { readonly x: number; readonly value: number } {
  // Stage 1: Golden-section search down to a tight bracket around the extremum
  const stage1Tol = Math.max(tolX * 20, Math.min(20, (b - a) * 0.05));
  const gs = goldenSectionExtremum(fn, a, b, findMax, stage1Tol);

  // Stage 2: Derivative Brent root-finding around the golden-section estimate
  const h = Math.min(0.5, Math.max(0.05, stage1Tol * 0.05));
  const lo = Math.max(a + h, gs.x - stage1Tol);
  const hi = Math.min(b - h, gs.x + stage1Tol);

  if (hi - lo > tolX) {
    const df = (t: number): number => (fn(t + h) - fn(t - h)) / (2 * h);
    const dLo = df(lo);
    const dHi = df(hi);

    // For a maximum, df goes + -> -; for a minimum, df goes - -> +
    const bracketed = findMax ? dLo > 0 && dHi < 0 : dLo < 0 && dHi > 0;
    if (bracketed) {
      const xRoot = brentRoot(df, lo, hi, dLo, dHi, tolX);
      const valRoot = fn(xRoot);
      const better = findMax ? valRoot >= gs.value : valRoot <= gs.value;
      if (better) {
        return { x: xRoot, value: valRoot };
      }
    }
  }

  // Fallback: tighten golden-section directly to tolX
  return goldenSectionExtremum(fn, Math.max(a, gs.x - stage1Tol), Math.min(b, gs.x + stage1Tol), findMax, tolX);
}

/**
 * Scans `[0, durationSeconds]` for all interior local maxima and minima of a smooth
 * function `fn` (such as `sin(altitude(t))`), refined with golden-section + derivative Brent.
 */
export function findLocalExtrema(
  fn: (t: number) => number,
  durationSeconds: number,
  coarseStepSeconds?: number,
  tolX = 1e-3,
): readonly ExtremumPoint[] {
  const defaultStep = durationSeconds <= 14 * 86_400 ? 300 : 900;
  const targetStep = coarseStepSeconds ?? defaultStep;
  const steps = Math.max(8, Math.ceil(durationSeconds / targetStep));
  const dt = durationSeconds / steps;

  const times: number[] = [];
  const values: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i === steps ? durationSeconds : i * dt;
    times.push(t);
    values.push(fn(t));
  }

  const extrema: ExtremumPoint[] = [];

  const pushUnique = (candidate: ExtremumPoint): void => {
    if (candidate.offsetSeconds < 0 || candidate.offsetSeconds >= durationSeconds) {
      return;
    }
    const prev = extrema[extrema.length - 1];
    if (prev !== undefined && Math.abs(prev.offsetSeconds - candidate.offsetSeconds) < 1.0 && prev.kind === candidate.kind) {
      return;
    }
    extrema.push(candidate);
  };

  // Check boundary bracket [t0, t1] via finite-difference slopes
  const hEdge = Math.min(0.5, dt * 0.05);
  if (hEdge > 0 && dt > 2 * hEdge) {
    const d0 = (fn(hEdge) - fn(0)) / hEdge;
    const d1 = (fn(dt) - fn(dt - hEdge)) / hEdge;
    if (d0 > 0 && d1 < 0) {
      const peak = refineExtremumWithDerivativeBrent(fn, 0, dt, true, tolX);
      pushUnique({ offsetSeconds: peak.x, value: peak.value, kind: "max" });
    } else if (d0 < 0 && d1 > 0) {
      const trough = refineExtremumWithDerivativeBrent(fn, 0, dt, false, tolX);
      pushUnique({ offsetSeconds: trough.x, value: trough.value, kind: "min" });
    }
  }

  // Check every interior 3-point stencil
  for (let i = 1; i < steps; i++) {
    const fPrev = values[i - 1]!;
    const fCurr = values[i]!;
    const fNext = values[i + 1]!;
    const tPrev = times[i - 1]!;
    const tNext = times[i + 1]!;

    if (fCurr >= fPrev && fCurr >= fNext && (fCurr > fPrev || fCurr > fNext)) {
      const peak = refineExtremumWithDerivativeBrent(fn, tPrev, tNext, true, tolX);
      pushUnique({ offsetSeconds: peak.x, value: peak.value, kind: "max" });
    } else if (fCurr <= fPrev && fCurr <= fNext && (fCurr < fPrev || fCurr < fNext)) {
      const trough = refineExtremumWithDerivativeBrent(fn, tPrev, tNext, false, tolX);
      pushUnique({ offsetSeconds: trough.x, value: trough.value, kind: "min" });
    }
  }

  // Check final boundary bracket [t_{n-1}, t_n]
  if (hEdge > 0 && dt > 2 * hEdge) {
    const tStartLast = times[steps - 1]!;
    const dA = (fn(tStartLast + hEdge) - fn(tStartLast)) / hEdge;
    const dB = (fn(durationSeconds) - fn(durationSeconds - hEdge)) / hEdge;
    if (dA > 0 && dB < 0) {
      const peak = refineExtremumWithDerivativeBrent(fn, tStartLast, durationSeconds, true, tolX);
      pushUnique({ offsetSeconds: peak.x, value: peak.value, kind: "max" });
    } else if (dA < 0 && dB > 0) {
      const trough = refineExtremumWithDerivativeBrent(fn, tStartLast, durationSeconds, false, tolX);
      pushUnique({ offsetSeconds: trough.x, value: trough.value, kind: "min" });
    }
  }

  extrema.sort((x, y) => x.offsetSeconds - y.offsetSeconds);
  return extrema;
}

/**
 * Scans `[0, durationSeconds)` for all upward ("rise") and downward ("set") crossings
 * of `fn(t) = 0`, using adaptive coarse steps, 3-point + boundary extremum refinement
 * (catching short grazing touches), optional adaptive subdivision, and Brent root-finding.
 */
export function findCrossingsAndAboveIntervals(
  fn: (t: number) => number,
  durationSeconds: number,
  options?: CrossingScanOptions,
): CrossingScanResult {
  const rootTol = options?.rootTolSeconds ?? 1e-4;
  const defaultStep = durationSeconds <= 14 * 86_400 ? 300 : 900;
  const targetStep = options?.coarseStepSeconds ?? defaultStep;
  const minSubStep = options?.minSubdivisionStepSeconds ?? 5;
  const needsSubdivision = options?.needsSubdivision;

  const initialSteps = Math.max(8, Math.ceil(durationSeconds / targetStep));
  const dt = durationSeconds / initialSteps;

  // Build adaptive grid of (t, f(t)) points
  const gridTimes: number[] = [];
  const gridVals: number[] = [];

  const appendSubdivided = (tA: number, fA: number, tB: number, fB: number, depth: number): void => {
    if (
      needsSubdivision !== undefined &&
      depth < 8 &&
      tB - tA > minSubStep &&
      needsSubdivision(tA, tB, fA, fB)
    ) {
      const tM = 0.5 * (tA + tB);
      const fM = fn(tM);
      appendSubdivided(tA, fA, tM, fM, depth + 1);
      appendSubdivided(tM, fM, tB, fB, depth + 1);
      return;
    }
    gridTimes.push(tB);
    gridVals.push(fB);
  };

  const f0 = fn(0);
  gridTimes.push(0);
  gridVals.push(f0);

  let prevT = 0;
  let prevF = f0;
  for (let i = 1; i <= initialSteps; i++) {
    const currT = i === initialSteps ? durationSeconds : i * dt;
    const currF = fn(currT);
    appendSubdivided(prevT, prevF, currT, currF, 0);
    prevT = currT;
    prevF = currF;
  }

  const rawCrossings: CrossingPoint[] = [];

  const addCrossing = (tRoot: number, direction: "rise" | "set"): void => {
    // Strictly half-open [0, durationSeconds)
    if (tRoot < 0 || tRoot >= durationSeconds) {
      return;
    }
    rawCrossings.push({ offsetSeconds: tRoot, direction });
  };

  // Helper to check for an exact zero crossing at a grid sample t_i
  const checkExactZero = (t: number): void => {
    const eps = Math.min(0.1, durationSeconds * 1e-4);
    if (t === 0) {
      const fBefore = fn(-eps);
      const fAfter = fn(eps);
      if (fBefore < 0 && fAfter > 0) {
        addCrossing(0, "rise");
      } else if (fBefore > 0 && fAfter < 0) {
        addCrossing(0, "set");
      }
      return;
    }
    if (t >= durationSeconds) {
      return;
    }
    const fBefore = fn(Math.max(0, t - eps));
    const fAfter = fn(Math.min(durationSeconds, t + eps));
    if (fBefore < 0 && fAfter > 0) {
      addCrossing(t, "rise");
    } else if (fBefore > 0 && fAfter < 0) {
      addCrossing(t, "set");
    }
  };

  if (gridVals[0] === 0) {
    checkExactZero(0);
  }

  // Pass 1: Direct sign-change brackets and exact grid zeroes
  const n = gridTimes.length - 1;
  for (let i = 0; i < n; i++) {
    const tA = gridTimes[i]!;
    const tB = gridTimes[i + 1]!;
    const fA = gridVals[i]!;
    const fB = gridVals[i + 1]!;

    if (fB === 0 && i + 1 < n) {
      checkExactZero(tB);
    } else if ((fA < 0 && fB > 0) || (fA > 0 && fB < 0)) {
      let tRoot = brentRoot(fn, tA, tB, fA, fB, rootTol);
      // Since fA and fB have strictly opposite non-zero signs, the true root lies
      // strictly inside (tA, tB); guard against floating-point rounding onto durationSeconds.
      if (tRoot >= durationSeconds) {
        tRoot = Math.max(tA, durationSeconds - 1e-6);
      }
      addCrossing(tRoot, fB > fA ? "rise" : "set");
    }
  }

  // Pass 2: Same-sign grazing extremum detection across every 3-point stencil and boundaries
  const inspectGrazingBracket = (tLo: number, fLo: number, tHi: number, fHi: number, findMax: boolean): void => {
    const ext = goldenSectionExtremum(fn, tLo, tHi, findMax, Math.max(rootTol, 1e-3));
    if (findMax && fLo < 0 && fHi < 0 && ext.value > 0) {
      const tRise = brentRoot(fn, tLo, ext.x, fLo, ext.value, rootTol);
      const tSet = brentRoot(fn, ext.x, tHi, ext.value, fHi, rootTol);
      addCrossing(tRise, "rise");
      addCrossing(tSet, "set");
    } else if (!findMax && fLo > 0 && fHi > 0 && ext.value < 0) {
      const tSet = brentRoot(fn, tLo, ext.x, fLo, ext.value, rootTol);
      const tRise = brentRoot(fn, ext.x, tHi, ext.value, fHi, rootTol);
      addCrossing(tSet, "set");
      addCrossing(tRise, "rise");
    }
  };

  for (let i = 1; i < n; i++) {
    const tPrev = gridTimes[i - 1]!;
    const tNext = gridTimes[i + 1]!;
    const fPrev = gridVals[i - 1]!;
    const fCurr = gridVals[i]!;
    const fNext = gridVals[i + 1]!;

    // All three strictly negative, with a discrete local peak (could rise above 0 inside [tPrev, tNext])
    if (fPrev < 0 && fCurr < 0 && fNext < 0 && fCurr >= fPrev && fCurr >= fNext) {
      inspectGrazingBracket(tPrev, fPrev, tNext, fNext, true);
    }
    // All three strictly positive, with a discrete local trough (could dip below 0 inside [tPrev, tNext])
    else if (fPrev > 0 && fCurr > 0 && fNext > 0 && fCurr <= fPrev && fCurr <= fNext) {
      inspectGrazingBracket(tPrev, fPrev, tNext, fNext, false);
    }
  }

  // Also check first and last brackets for grazing extrema near interval boundaries
  if (n >= 1) {
    const checkBoundaryGrazing = (tA: number, fA: number, tB: number, fB: number): void => {
      const span = tB - tA;
      const h = Math.min(0.5, span * 0.05);
      if (span <= 2 * h) {
        return;
      }
      if (fA < 0 && fB < 0) {
        const dA = (fn(tA + h) - fA) / h;
        const dB = (fB - fn(tB - h)) / h;
        if (dA > 0 && dB < 0) {
          inspectGrazingBracket(tA, fA, tB, fB, true);
        }
      } else if (fA > 0 && fB > 0) {
        const dA = (fn(tA + h) - fA) / h;
        const dB = (fB - fn(tB - h)) / h;
        if (dA < 0 && dB > 0) {
          inspectGrazingBracket(tA, fA, tB, fB, false);
        }
      }
    };

    checkBoundaryGrazing(gridTimes[0]!, gridVals[0]!, gridTimes[1]!, gridVals[1]!);
    if (n >= 2) {
      checkBoundaryGrazing(gridTimes[n - 1]!, gridVals[n - 1]!, gridTimes[n]!, gridVals[n]!);
    }
  }

  // Sort and deduplicate crossings within 0.05 s
  rawCrossings.sort((a, b) => a.offsetSeconds - b.offsetSeconds);
  const crossings: CrossingPoint[] = [];
  for (const c of rawCrossings) {
    const prev = crossings[crossings.length - 1];
    if (prev !== undefined && Math.abs(prev.offsetSeconds - c.offsetSeconds) < 0.05 && prev.direction === c.direction) {
      continue;
    }
    crossings.push(c);
  }

  // Partition [0, durationSeconds] at all crossings and identify "above" segments
  const cuts: number[] = [0];
  for (const c of crossings) {
    if (c.offsetSeconds > 0 && c.offsetSeconds < durationSeconds) {
      cuts.push(c.offsetSeconds);
    }
  }
  cuts.push(durationSeconds);

  const aboveIntervals: NumericInterval[] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const segStart = cuts[i]!;
    const segEnd = cuts[i + 1]!;
    if (segEnd - segStart <= 1e-9) {
      continue;
    }
    const mid = 0.5 * (segStart + segEnd);
    if (fn(mid) > 0) {
      const prev = aboveIntervals[aboveIntervals.length - 1];
      if (prev !== undefined && Math.abs(prev.end - segStart) <= 1e-6) {
        aboveIntervals[aboveIntervals.length - 1] = { start: prev.start, end: segEnd };
      } else {
        aboveIntervals.push({ start: segStart, end: segEnd });
      }
    }
  }

  let aboveSeconds = 0;
  for (const seg of aboveIntervals) {
    aboveSeconds += seg.end - seg.start;
  }

  return { crossings, aboveIntervals, aboveSeconds };
}

/**
 * Normalizes a list of 1D intervals by filtering empty spans, sorting, and merging overlaps.
 */
export function mergeIntervals(
  intervals: readonly NumericInterval[],
  touchTolerance = 1e-6,
): readonly NumericInterval[] {
  const valid = intervals
    .filter((iv) => Number.isFinite(iv.start) && Number.isFinite(iv.end) && iv.end > iv.start + 1e-9)
    .sort((a, b) => a.start - b.start);

  const merged: NumericInterval[] = [];
  for (const iv of valid) {
    const prev = merged[merged.length - 1];
    if (prev !== undefined && iv.start <= prev.end + touchTolerance) {
      merged[merged.length - 1] = { start: prev.start, end: Math.max(prev.end, iv.end) };
    } else {
      merged.push(iv);
    }
  }
  return merged;
}

/**
 * Intersects two sorted, non-overlapping lists of 1D intervals.
 */
export function intersectTwoIntervalSets(
  aList: readonly NumericInterval[],
  bList: readonly NumericInterval[],
): readonly NumericInterval[] {
  const a = mergeIntervals(aList);
  const b = mergeIntervals(bList);
  const out: NumericInterval[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const ivA = a[i]!;
    const ivB = b[j]!;
    const lo = Math.max(ivA.start, ivB.start);
    const hi = Math.min(ivA.end, ivB.end);
    if (hi > lo + 1e-9) {
      out.push({ start: lo, end: hi });
    }
    if (ivA.end < ivB.end) {
      i++;
    } else {
      j++;
    }
  }
  return mergeIntervals(out);
}

/**
 * Computes the set difference `base \ cut` for two lists of 1D intervals.
 */
export function subtractIntervalSets(
  baseList: readonly NumericInterval[],
  cutList: readonly NumericInterval[],
): readonly NumericInterval[] {
  const base = mergeIntervals(baseList);
  const cuts = mergeIntervals(cutList);
  if (cuts.length === 0) {
    return base;
  }

  const out: NumericInterval[] = [];
  for (const iv of base) {
    let cursor = iv.start;
    for (const cut of cuts) {
      if (cut.end <= cursor) {
        continue;
      }
      if (cut.start >= iv.end) {
        break;
      }
      if (cut.start > cursor + 1e-9) {
        out.push({ start: cursor, end: Math.min(iv.end, cut.start) });
      }
      cursor = Math.max(cursor, cut.end);
      if (cursor >= iv.end - 1e-9) {
        break;
      }
    }
    if (iv.end > cursor + 1e-9) {
      out.push({ start: cursor, end: iv.end });
    }
  }

  return mergeIntervals(out);
}
