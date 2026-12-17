import {
  apparentToTrueAltitudeDeg,
  degToRad,
  normalizeDegrees,
  signedDeltaDegrees,
} from "@selimcan/sky-geometry";
import {
  BLUE_HOUR_DEFAULT,
  computeElevationDipDeg,
  GOLDEN_HOUR_DEFAULT,
  SOLAR_THRESHOLDS,
  STANDARD_HORIZON_REFRACTION_DEG,
  STANDARD_SOLAR_SEMIDIAMETER_DEG,
} from "./constants.js";
import {
  buildSolarMetadata,
  evaluateTopocentricSun,
  type EvaluatedSolarState,
} from "./ephemeris.js";
import {
  findCrossingsAndAboveIntervals,
  findLocalExtrema,
  intersectTwoIntervalSets,
  mergeIntervals,
  subtractIntervalSets,
  type CrossingScanResult,
  type NumericInterval,
} from "./root-finding.js";
import {
  errorResult,
  resolveInterval,
  validateObserver,
  validateRefraction,
  type ResolvedIntervalContext,
  type ValidatedObserver,
  type ValidatedRefraction,
} from "./time-and-validation.js";
import type {
  AzimuthRange,
  CustomTwilightThreshold,
  IntervalInput,
  LightWindow,
  LightWindowPresetName,
  LightWindowQuery,
  LightWindowQueryInput,
  LightWindowsResult,
  ResolvedLightWindowQuery,
  SolarComputationOptions,
  SolarCrossingEvent,
  SolarCrossingStatus,
  SolarErrorResult,
  SolarNoonOptions,
  SolarNoonResult,
  SolarObserver,
  SolarStateProvider,
  SolarTransitEvent,
  SunEventsOptions,
  SunEventsResult,
  TimeWindow,
  TwilightBandResult,
  TwilightOptions,
  TwilightResult,
} from "./types.js";

class SolarStateEvalError extends Error {
  readonly errorResult: SolarErrorResult;

  constructor(res: SolarErrorResult) {
    super(res.message);
    this.errorResult = res;
  }
}

function makeOffsetEvaluator(
  intervalCtx: ResolvedIntervalContext,
  observer: ValidatedObserver,
  refraction: ValidatedRefraction,
  solarStateProvider?: SolarStateProvider,
): (offsetSeconds: number) => EvaluatedSolarState {
  return (offsetSeconds: number): EvaluatedSolarState => {
    const times = intervalCtx.evaluateTimesAtOffset(offsetSeconds);
    const res = evaluateTopocentricSun(
      {
        jdTt: times.jdTt,
        twoPartTt: times.twoPartTt,
        jdTdb: times.jdTdb,
        twoPartTdb: times.twoPartTdb,
      },
      times.jdUt1,
      observer,
      refraction,
      solarStateProvider,
    );
    if (!res.ok) {
      throw new SolarStateEvalError(res);
    }
    return res.value;
  };
}

function classifyCrossingStatus(
  riseCount: number,
  setCount: number,
  aboveSeconds: number,
): SolarCrossingStatus {
  if (riseCount > 0 && setCount > 0) {
    return "rises_and_sets";
  }
  if (riseCount > 0) {
    return "rises_only";
  }
  if (setCount > 0) {
    return "sets_only";
  }
  return aboveSeconds > 0 ? "always_above" : "always_below";
}

function toTimeWindows(
  intervals: readonly NumericInterval[],
  intervalCtx: ResolvedIntervalContext,
): readonly TimeWindow[] {
  return intervals.map((iv) => ({
    startUtcIso: intervalCtx.formatOffsetToUtcIso(iv.start, 3),
    endUtcIso: intervalCtx.formatOffsetToUtcIso(iv.end, 3),
    durationSeconds: iv.end - iv.start,
  }));
}

function totalSecondsOf(intervals: readonly NumericInterval[]): number {
  let total = 0;
  for (const iv of intervals) {
    total += iv.end - iv.start;
  }
  return total;
}

function computeTransits(
  intervalCtx: ResolvedIntervalContext,
  evalSun: (offsetSeconds: number) => EvaluatedSolarState,
  definition: "altitude_extremum" | "meridian",
): {
  readonly solarNoons: readonly SolarTransitEvent[];
  readonly solarNadirs: readonly SolarTransitEvent[];
} {
  const durationSeconds = intervalCtx.interval.durationSeconds;
  const solarNoons: SolarTransitEvent[] = [];
  const solarNadirs: SolarTransitEvent[] = [];

  const toTransitEvent = (
    offsetSeconds: number,
    kind: "upper_transit" | "lower_transit",
  ): SolarTransitEvent => {
    const state = evalSun(offsetSeconds);
    return {
      utcIso: intervalCtx.formatOffsetToUtcIso(offsetSeconds, 3),
      kind,
      geometricAltitudeDeg: state.geometricAltitudeDeg,
      apparentAltitudeDeg: state.apparentAltitudeDeg,
      azimuthDeg: state.azimuthDeg,
      hourAngleDeg: state.hourAngleDeg,
      declinationDeg: state.declinationDeg,
      rightAscensionDeg: state.rightAscensionDeg,
      distanceAu: state.distanceAu,
      equationOfTimeSeconds: state.equationOfTimeSeconds,
    };
  };

  if (definition === "meridian") {
    // sin(hourAngle) is C-infinity everywhere: rises through 0 at H = 0 (upper transit)
    // and falls through 0 at H = +/-180 (lower transit).
    const scan = findCrossingsAndAboveIntervals(
      (t) => Math.sin(degToRad(evalSun(t).hourAngleDeg)),
      durationSeconds,
      { rootTolSeconds: 1e-4 },
    );
    for (const c of scan.crossings) {
      if (c.direction === "rise") {
        solarNoons.push(toTransitEvent(c.offsetSeconds, "upper_transit"));
      } else {
        solarNadirs.push(toTransitEvent(c.offsetSeconds, "lower_transit"));
      }
    }
  } else {
    // Maximizing/minimizing sin(geometricAltitudeDeg) is mathematically identical to
    // maximizing/minimizing altitude while remaining C-infinity even right through zenith (90 deg).
    const extrema = findLocalExtrema(
      (t) => Math.sin(degToRad(evalSun(t).geometricAltitudeDeg)),
      durationSeconds,
      undefined,
      1e-3,
    );
    for (const ext of extrema) {
      if (ext.kind === "max") {
        solarNoons.push(toTransitEvent(ext.offsetSeconds, "upper_transit"));
      } else {
        solarNadirs.push(toTransitEvent(ext.offsetSeconds, "lower_transit"));
      }
    }
  }

  return { solarNoons, solarNadirs };
}

/**
 * Finds exact upper transits (solar noons) and lower transits (solar nadirs)
 * inside any half-open UTC interval `[startUtc, endUtc)` or UTC civil date.
 *
 * Uses bracketed golden-section search followed by derivative Brent root-finding
 * on `sin(geometricAltitude)` (or meridian hour-angle crossings when
 * `definition: "meridian"` is selected), achieving `< 0.05 s` precision.
 */
export function solarNoon(
  interval: IntervalInput,
  observer: SolarObserver,
  options?: SolarNoonOptions,
): SolarNoonResult {
  const obsRes = validateObserver(observer);
  if (!obsRes.ok) {
    return obsRes;
  }

  const refrRes = validateRefraction(options?.refraction);
  if (!refrRes.ok) {
    return refrRes;
  }

  const definition = options?.definition ?? "altitude_extremum";
  if (definition !== "altitude_extremum" && definition !== "meridian") {
    return errorResult(
      "invalid_query",
      `Unsupported transit definition "${String(definition)}". Expected "altitude_extremum" or "meridian".`,
    );
  }

  const intRes = resolveInterval(interval, options);
  if (!intRes.ok) {
    return intRes;
  }

  const intervalCtx = intRes.value;
  const evalSun = makeOffsetEvaluator(
    intervalCtx,
    obsRes.value,
    refrRes.value,
    options?.solarStateProvider,
  );

  try {
    const { solarNoons, solarNadirs } = computeTransits(intervalCtx, evalSun, definition);
    const metadata = buildSolarMetadata({
      customProvider: options?.solarStateProvider !== undefined,
      ut1PolicyLabel: intervalCtx.ut1PolicyLabel,
      refractionModel: refrRes.value.model,
      pressureHpa: refrRes.value.pressureHpa,
      temperatureC: refrRes.value.temperatureC,
      elevationMeters: obsRes.value.elevationMeters,
      includeElevationDip: false,
      elevationDipDeg: 0,
      semidiameterModel: "dynamic_asin",
      effectiveThresholdDeg: null,
      warnings: intervalCtx.warnings,
    });

    return {
      ok: true,
      interval: intervalCtx.interval,
      solarNoon: solarNoons[0] ?? null,
      solarNadir: solarNadirs[0] ?? null,
      solarNoons,
      solarNadirs,
      metadata,
    };
  } catch (err) {
    if (err instanceof SolarStateEvalError) {
      return err.errorResult;
    }
    throw err;
  }
}

interface HorizonThresholdEvaluator {
  readonly fn: (offsetSeconds: number) => number;
  readonly thresholdAt: (state: EvaluatedSolarState) => number;
  readonly effectiveThresholdDeg: number;
  readonly metadataRefractionModel: SolarNoonResult extends never
    ? never
    : "none" | "saemundsson" | "bennett" | "standard_almanac_34_arcmin";
  readonly semidiameterModel: "standard_16_arcmin" | "dynamic_asin";
  readonly includeElevationDip: boolean;
  readonly elevationDipDeg: number;
}

function buildSunEventsThreshold(
  evalSun: (offsetSeconds: number) => EvaluatedSolarState,
  observer: ValidatedObserver,
  refraction: ValidatedRefraction,
  options?: SunEventsOptions,
): { readonly ok: true; readonly value: HorizonThresholdEvaluator } | SolarErrorResult {
  const hasExplicitNumericThreshold = options?.thresholdDeg !== undefined;
  const thresholdMode = options?.threshold ?? "upper_limb";
  const thresholdAltitudeMode = options?.thresholdAltitudeMode ?? "geometric";
  const semidiameterMode = options?.semidiameterMode ?? "standard";

  if (thresholdMode !== "upper_limb" && thresholdMode !== "center") {
    return errorResult(
      "invalid_threshold",
      `Unsupported threshold "${String(thresholdMode)}". Expected "upper_limb" or "center".`,
    );
  }
  if (thresholdAltitudeMode !== "geometric" && thresholdAltitudeMode !== "apparent") {
    return errorResult(
      "invalid_threshold",
      `Unsupported thresholdAltitudeMode "${String(thresholdAltitudeMode)}". Expected "geometric" or "apparent".`,
    );
  }
  if (semidiameterMode !== "standard" && semidiameterMode !== "dynamic") {
    return errorResult(
      "invalid_threshold",
      `Unsupported semidiameterMode "${String(semidiameterMode)}". Expected "standard" or "dynamic".`,
    );
  }

  const includeElevationDip = options?.includeElevationDip ?? !hasExplicitNumericThreshold;
  const elevationDipDeg = includeElevationDip
    ? computeElevationDipDeg(observer.elevationMeters)
    : 0;

  if (hasExplicitNumericThreshold) {
    const rawThreshold = options.thresholdDeg!;
    if (
      typeof rawThreshold !== "number" ||
      !Number.isFinite(rawThreshold) ||
      rawThreshold < -90 ||
      rawThreshold > 90
    ) {
      return errorResult(
        "invalid_threshold",
        `thresholdDeg must be a finite number in [-90, 90]; received ${String(rawThreshold)}.`,
      );
    }
    const target = rawThreshold + elevationDipDeg;
    return {
      ok: true,
      value: {
        fn: (t) => {
          const s = evalSun(t);
          const alt =
            thresholdAltitudeMode === "apparent" ? s.apparentAltitudeDeg : s.geometricAltitudeDeg;
          return alt - target;
        },
        thresholdAt: () => target,
        effectiveThresholdDeg: target,
        metadataRefractionModel: refraction.model,
        semidiameterModel: "dynamic_asin",
        includeElevationDip,
        elevationDipDeg,
      },
    };
  }

  if (thresholdMode === "center") {
    const target = SOLAR_THRESHOLDS.geometricCenterDeg + elevationDipDeg;
    return {
      ok: true,
      value: {
        fn: (t) => evalSun(t).geometricAltitudeDeg - target,
        thresholdAt: () => target,
        effectiveThresholdDeg: target,
        metadataRefractionModel: refraction.model,
        semidiameterModel: "dynamic_asin",
        includeElevationDip,
        elevationDipDeg,
      },
    };
  }

  // Standard or refraction-adjusted upper-limb sunrise/sunset
  let horizonRefractionDeg: number;
  let metadataRefractionModel:
    | "none"
    | "saemundsson"
    | "bennett"
    | "standard_almanac_34_arcmin";

  if (!refraction.explicit) {
    horizonRefractionDeg = STANDARD_HORIZON_REFRACTION_DEG;
    metadataRefractionModel = "standard_almanac_34_arcmin";
  } else if (refraction.model === "none") {
    horizonRefractionDeg = 0;
    metadataRefractionModel = "none";
  } else {
    horizonRefractionDeg = -apparentToTrueAltitudeDeg(0, {
      model: refraction.model,
      pressureHpa: refraction.pressureHpa,
      temperatureC: refraction.temperatureC,
    });
    metadataRefractionModel = refraction.model;
  }

  const dynamicSemi = semidiameterMode === "dynamic";
  const baseEffectiveThreshold =
    -horizonRefractionDeg - STANDARD_SOLAR_SEMIDIAMETER_DEG + elevationDipDeg;

  return {
    ok: true,
    value: {
      fn: (t) => {
        const s = evalSun(t);
        const semi = dynamicSemi ? s.angularSemidiameterDeg : STANDARD_SOLAR_SEMIDIAMETER_DEG;
        const target = -horizonRefractionDeg - semi + elevationDipDeg;
        return s.geometricAltitudeDeg - target;
      },
      thresholdAt: (s) => {
        const semi = dynamicSemi ? s.angularSemidiameterDeg : STANDARD_SOLAR_SEMIDIAMETER_DEG;
        return -horizonRefractionDeg - semi + elevationDipDeg;
      },
      effectiveThresholdDeg: baseEffectiveThreshold,
      metadataRefractionModel,
      semidiameterModel: dynamicSemi ? "dynamic_asin" : "standard_16_arcmin",
      includeElevationDip,
      elevationDipDeg,
    },
  };
}

function crossingsToEvents(
  scan: CrossingScanResult,
  intervalCtx: ResolvedIntervalContext,
  evalSun: (offsetSeconds: number) => EvaluatedSolarState,
  thresholdAt: (state: EvaluatedSolarState) => number,
): {
  readonly rises: readonly SolarCrossingEvent[];
  readonly sets: readonly SolarCrossingEvent[];
} {
  const rises: SolarCrossingEvent[] = [];
  const sets: SolarCrossingEvent[] = [];

  for (const c of scan.crossings) {
    const state = evalSun(c.offsetSeconds);
    const event: SolarCrossingEvent = {
      utcIso: intervalCtx.formatOffsetToUtcIso(c.offsetSeconds, 3),
      direction: c.direction,
      geometricAltitudeDeg: state.geometricAltitudeDeg,
      apparentAltitudeDeg: state.apparentAltitudeDeg,
      azimuthDeg: state.azimuthDeg,
      angularSemidiameterDeg: state.angularSemidiameterDeg,
      thresholdDeg: thresholdAt(state),
    };
    if (c.direction === "rise") {
      rises.push(event);
    } else {
      sets.push(event);
    }
  }

  return { rises, sets };
}

/**
 * Computes ordered sunrise/sunset crossings, solar noons/nadirs, daylight duration,
 * and horizon status inside any half-open UTC interval `[startUtc, endUtc)` or UTC civil date.
 *
 * Uses adaptive coarse stepping combined with 3-point and boundary extremum detection
 * (catching short polar grazing contacts) and Brent root-finding to `< 0.01 s`.
 */
export function sunEvents(
  interval: IntervalInput,
  observer: SolarObserver,
  options?: SunEventsOptions,
): SunEventsResult {
  const obsRes = validateObserver(observer);
  if (!obsRes.ok) {
    return obsRes;
  }

  const refrRes = validateRefraction(options?.refraction);
  if (!refrRes.ok) {
    return refrRes;
  }

  const transitDefinition = options?.transitDefinition ?? "altitude_extremum";
  if (transitDefinition !== "altitude_extremum" && transitDefinition !== "meridian") {
    return errorResult(
      "invalid_query",
      `Unsupported transitDefinition "${String(transitDefinition)}". Expected "altitude_extremum" or "meridian".`,
    );
  }

  const intRes = resolveInterval(interval, options);
  if (!intRes.ok) {
    return intRes;
  }

  const intervalCtx = intRes.value;
  const evalSun = makeOffsetEvaluator(
    intervalCtx,
    obsRes.value,
    refrRes.value,
    options?.solarStateProvider,
  );

  const threshRes = buildSunEventsThreshold(evalSun, obsRes.value, refrRes.value, options);
  if (!threshRes.ok) {
    return threshRes;
  }
  const thresh = threshRes.value;

  try {
    const scan = findCrossingsAndAboveIntervals(thresh.fn, intervalCtx.interval.durationSeconds, {
      rootTolSeconds: 1e-4,
    });
    const { rises, sets } = crossingsToEvents(scan, intervalCtx, evalSun, thresh.thresholdAt);
    const status = classifyCrossingStatus(rises.length, sets.length, scan.aboveSeconds);
    const { solarNoons, solarNadirs } = computeTransits(intervalCtx, evalSun, transitDefinition);

    const metadata = buildSolarMetadata({
      customProvider: options?.solarStateProvider !== undefined,
      ut1PolicyLabel: intervalCtx.ut1PolicyLabel,
      refractionModel: thresh.metadataRefractionModel,
      pressureHpa: refrRes.value.pressureHpa,
      temperatureC: refrRes.value.temperatureC,
      elevationMeters: obsRes.value.elevationMeters,
      includeElevationDip: thresh.includeElevationDip,
      elevationDipDeg: thresh.elevationDipDeg,
      semidiameterModel: thresh.semidiameterModel,
      effectiveThresholdDeg: thresh.effectiveThresholdDeg,
      warnings: intervalCtx.warnings,
    });

    return {
      ok: true,
      interval: intervalCtx.interval,
      status,
      rises,
      sets,
      solarNoons,
      solarNadirs,
      daylightIntervals: toTimeWindows(scan.aboveIntervals, intervalCtx),
      daylightSeconds: scan.aboveSeconds,
      metadata,
    };
  } catch (err) {
    if (err instanceof SolarStateEvalError) {
      return err.errorResult;
    }
    throw err;
  }
}

function validateCustomTwilightThresholds(
  customThresholds: readonly CustomTwilightThreshold[] | undefined,
): { readonly ok: true; readonly value: readonly CustomTwilightThreshold[] } | SolarErrorResult {
  if (customThresholds === undefined) {
    return { ok: true, value: [] };
  }
  if (!Array.isArray(customThresholds)) {
    return errorResult("invalid_threshold", "customThresholds must be an array.");
  }

  const seenNames = new Set<string>(["civil", "nautical", "astronomical"]);
  for (const item of customThresholds) {
    if (typeof item !== "object" || item === null) {
      return errorResult("invalid_threshold", "Each custom twilight threshold must be an object.");
    }
    if (typeof item.name !== "string" || item.name.trim().length === 0) {
      return errorResult("invalid_threshold", "Each custom twilight threshold requires a non-empty name.");
    }
    const normalizedName = item.name.trim();
    if (seenNames.has(normalizedName)) {
      return errorResult(
        "invalid_threshold",
        `Duplicate or reserved custom twilight threshold name "${normalizedName}".`,
      );
    }
    seenNames.add(normalizedName);

    if (
      typeof item.thresholdDeg !== "number" ||
      !Number.isFinite(item.thresholdDeg) ||
      item.thresholdDeg < -90 ||
      item.thresholdDeg > 90
    ) {
      return errorResult(
        "invalid_threshold",
        `Custom twilight threshold "${normalizedName}" has invalid thresholdDeg: ${String(item.thresholdDeg)}.`,
      );
    }

    const mode = item.altitudeMode ?? "geometric";
    if (mode !== "geometric" && mode !== "apparent") {
      return errorResult(
        "invalid_threshold",
        `Custom twilight threshold "${normalizedName}" has invalid altitudeMode "${String(mode)}".`,
      );
    }

    if (item.upperThresholdDeg !== undefined) {
      if (
        typeof item.upperThresholdDeg !== "number" ||
        !Number.isFinite(item.upperThresholdDeg) ||
        item.upperThresholdDeg < -90 ||
        item.upperThresholdDeg > 90 ||
        item.upperThresholdDeg <= item.thresholdDeg
      ) {
        return errorResult(
          "invalid_threshold",
          `Custom twilight threshold "${normalizedName}" must have upperThresholdDeg in (thresholdDeg, 90].`,
        );
      }
    }
  }

  return { ok: true, value: customThresholds };
}

/**
 * Computes civil (-6 deg), nautical (-12 deg), astronomical (-18 deg), and optional
 * custom twilight dawn/dusk crossings, band durations, and statuses inside any
 * half-open UTC interval `[startUtc, endUtc)` or UTC civil date.
 */
export function twilight(
  interval: IntervalInput,
  observer: SolarObserver,
  options?: TwilightOptions,
): TwilightResult {
  const obsRes = validateObserver(observer);
  if (!obsRes.ok) {
    return obsRes;
  }

  const refrRes = validateRefraction(options?.refraction);
  if (!refrRes.ok) {
    return refrRes;
  }

  const customRes = validateCustomTwilightThresholds(options?.customThresholds);
  if (!customRes.ok) {
    return customRes;
  }

  const intRes = resolveInterval(interval, options);
  if (!intRes.ok) {
    return intRes;
  }

  const intervalCtx = intRes.value;
  const durationSeconds = intervalCtx.interval.durationSeconds;
  const evalSun = makeOffsetEvaluator(
    intervalCtx,
    obsRes.value,
    refrRes.value,
    options?.solarStateProvider,
  );

  const includeElevationDip = options?.includeElevationDip ?? false;
  const elevationDipDeg = includeElevationDip
    ? computeElevationDipDeg(obsRes.value.elevationMeters)
    : 0;

  const scanThreshold = (
    thresholdDeg: number,
    altitudeMode: "geometric" | "apparent",
  ): CrossingScanResult => {
    const target = thresholdDeg + elevationDipDeg;
    return findCrossingsAndAboveIntervals(
      (t) => {
        const s = evalSun(t);
        const alt = altitudeMode === "apparent" ? s.apparentAltitudeDeg : s.geometricAltitudeDeg;
        return alt - target;
      },
      durationSeconds,
      { rootTolSeconds: 1e-4 },
    );
  };

  const buildBand = (
    name: string,
    thresholdDeg: number,
    altitudeMode: "geometric" | "apparent",
    scan: CrossingScanResult,
    upperAboveIntervals: readonly NumericInterval[] | null,
  ): TwilightBandResult => {
    const target = thresholdDeg + elevationDipDeg;
    const { rises: dawns, sets: dusks } = crossingsToEvents(scan, intervalCtx, evalSun, () => target);
    const status = classifyCrossingStatus(dawns.length, dusks.length, scan.aboveSeconds);
    const bandNumeric =
      upperAboveIntervals !== null
        ? subtractIntervalSets(scan.aboveIntervals, upperAboveIntervals)
        : scan.aboveIntervals;

    return {
      name,
      thresholdDeg: target,
      altitudeMode,
      status,
      dawns,
      dusks,
      aboveIntervals: toTimeWindows(scan.aboveIntervals, intervalCtx),
      aboveSeconds: scan.aboveSeconds,
      bandIntervals: toTimeWindows(bandNumeric, intervalCtx),
      bandSeconds: totalSecondsOf(bandNumeric),
    };
  };

  try {
    // Upper bound for civil twilight band is standard upper-limb sunrise
    const sunriseScan = scanThreshold(SOLAR_THRESHOLDS.sunriseUpperLimbDeg, "geometric");
    const civilScan = scanThreshold(SOLAR_THRESHOLDS.civilTwilightDeg, "geometric");
    const nauticalScan = scanThreshold(SOLAR_THRESHOLDS.nauticalTwilightDeg, "geometric");
    const astronomicalScan = scanThreshold(SOLAR_THRESHOLDS.astronomicalTwilightDeg, "geometric");

    const civil = buildBand(
      "civil",
      SOLAR_THRESHOLDS.civilTwilightDeg,
      "geometric",
      civilScan,
      sunriseScan.aboveIntervals,
    );
    const nautical = buildBand(
      "nautical",
      SOLAR_THRESHOLDS.nauticalTwilightDeg,
      "geometric",
      nauticalScan,
      civilScan.aboveIntervals,
    );
    const astronomical = buildBand(
      "astronomical",
      SOLAR_THRESHOLDS.astronomicalTwilightDeg,
      "geometric",
      astronomicalScan,
      nauticalScan.aboveIntervals,
    );

    const custom: TwilightBandResult[] = [];
    for (const item of customRes.value) {
      const mode = item.altitudeMode ?? "geometric";
      const scan = scanThreshold(item.thresholdDeg, mode);
      const upperScan =
        item.upperThresholdDeg !== undefined
          ? scanThreshold(item.upperThresholdDeg, mode).aboveIntervals
          : null;
      custom.push(buildBand(item.name.trim(), item.thresholdDeg, mode, scan, upperScan));
    }

    const metadata = buildSolarMetadata({
      customProvider: options?.solarStateProvider !== undefined,
      ut1PolicyLabel: intervalCtx.ut1PolicyLabel,
      refractionModel: refrRes.value.model,
      pressureHpa: refrRes.value.pressureHpa,
      temperatureC: refrRes.value.temperatureC,
      elevationMeters: obsRes.value.elevationMeters,
      includeElevationDip,
      elevationDipDeg,
      semidiameterModel: "standard_16_arcmin",
      effectiveThresholdDeg: null,
      warnings: intervalCtx.warnings,
    });

    return {
      ok: true,
      interval: intervalCtx.interval,
      civil,
      nautical,
      astronomical,
      custom,
      metadata,
    };
  } catch (err) {
    if (err instanceof SolarStateEvalError) {
      return err.errorResult;
    }
    throw err;
  }
}

function validateLightWindowQuery(
  query: LightWindowQueryInput,
): { readonly ok: true; readonly value: ResolvedLightWindowQuery } | SolarErrorResult {
  const resolvePreset = (
    name: LightWindowPresetName,
  ): { readonly name: string; readonly minAltitudeDeg: number; readonly maxAltitudeDeg: number } => {
    if (name === "golden_hour") {
      return GOLDEN_HOUR_DEFAULT;
    }
    return BLUE_HOUR_DEFAULT;
  };

  if (typeof query === "string") {
    if (query !== "golden_hour" && query !== "blue_hour") {
      return errorResult(
        "invalid_query",
        `Unsupported lightWindows preset "${query}". Expected "golden_hour" or "blue_hour".`,
      );
    }
    const preset = resolvePreset(query);
    return {
      ok: true,
      value: {
        name: preset.name,
        minAltitudeDeg: preset.minAltitudeDeg,
        maxAltitudeDeg: preset.maxAltitudeDeg,
        azimuthRange: null,
        minDurationSeconds: 0,
        altitudeMode: "apparent",
      },
    };
  }

  if (typeof query !== "object" || query === null) {
    return errorResult(
      "invalid_query",
      'Light window query must be "golden_hour", "blue_hour", or a query object.',
    );
  }

  const q: LightWindowQuery = query;
  let defaultMin = -90;
  let defaultMax = 90;
  let name = "custom";

  if (q.preset !== undefined) {
    if (q.preset !== "golden_hour" && q.preset !== "blue_hour") {
      return errorResult(
        "invalid_query",
        `Unsupported lightWindows preset "${String(q.preset)}". Expected "golden_hour" or "blue_hour".`,
      );
    }
    const preset = resolvePreset(q.preset);
    defaultMin = preset.minAltitudeDeg;
    defaultMax = preset.maxAltitudeDeg;
    name = preset.name;
  }

  const minAltitudeDeg = q.minAltitudeDeg ?? defaultMin;
  const maxAltitudeDeg = q.maxAltitudeDeg ?? defaultMax;
  const minDurationSeconds = q.minDurationSeconds ?? 0;
  const altitudeMode = q.altitudeMode ?? "apparent";

  if (
    typeof minAltitudeDeg !== "number" ||
    !Number.isFinite(minAltitudeDeg) ||
    minAltitudeDeg < -90 ||
    minAltitudeDeg > 90
  ) {
    return errorResult(
      "invalid_query",
      `minAltitudeDeg must be a finite number in [-90, 90]; received ${String(minAltitudeDeg)}.`,
    );
  }

  if (
    typeof maxAltitudeDeg !== "number" ||
    !Number.isFinite(maxAltitudeDeg) ||
    maxAltitudeDeg < -90 ||
    maxAltitudeDeg > 90
  ) {
    return errorResult(
      "invalid_query",
      `maxAltitudeDeg must be a finite number in [-90, 90]; received ${String(maxAltitudeDeg)}.`,
    );
  }

  if (minAltitudeDeg > maxAltitudeDeg) {
    return errorResult(
      "invalid_query",
      `minAltitudeDeg (${minAltitudeDeg}) cannot exceed maxAltitudeDeg (${maxAltitudeDeg}).`,
    );
  }

  if (
    typeof minDurationSeconds !== "number" ||
    !Number.isFinite(minDurationSeconds) ||
    minDurationSeconds < 0
  ) {
    return errorResult(
      "invalid_query",
      `minDurationSeconds must be a finite number >= 0; received ${String(minDurationSeconds)}.`,
    );
  }

  if (altitudeMode !== "apparent" && altitudeMode !== "geometric") {
    return errorResult(
      "invalid_query",
      `altitudeMode must be "apparent" or "geometric"; received "${String(altitudeMode)}".`,
    );
  }

  let azimuthRange: AzimuthRange | null = null;
  if (q.azimuthRange !== undefined) {
    if (typeof q.azimuthRange !== "object" || q.azimuthRange === null) {
      return errorResult("invalid_query", "azimuthRange must be an object with startDeg and endDeg.");
    }
    const { startDeg, endDeg } = q.azimuthRange;
    if (typeof startDeg !== "number" || !Number.isFinite(startDeg) || startDeg < 0 || startDeg >= 360) {
      return errorResult(
        "invalid_query",
        `azimuthRange.startDeg must be a finite number in [0, 360); received ${String(startDeg)}.`,
      );
    }
    if (typeof endDeg !== "number" || !Number.isFinite(endDeg) || endDeg < 0 || endDeg > 360) {
      return errorResult(
        "invalid_query",
        `azimuthRange.endDeg must be a finite number in [0, 360]; received ${String(endDeg)}.`,
      );
    }
    if (startDeg === endDeg) {
      return errorResult(
        "invalid_query",
        `azimuthRange cannot have zero angular width (startDeg === endDeg === ${startDeg}).`,
      );
    }
    azimuthRange = { startDeg, endDeg };
  }

  return {
    ok: true,
    value: {
      name,
      minAltitudeDeg,
      maxAltitudeDeg,
      azimuthRange,
      minDurationSeconds,
      altitudeMode,
    },
  };
}

/**
 * Finds exact contiguous UTC light windows matching named photography/lighting presets
 * (`"golden_hour"`, `"blue_hour"`) or custom altitude bounds, clockwise azimuth sectors
 * (including wrap-around across 0 deg North, such as `{ startDeg: 350, endDeg: 10 }`),
 * and minimum contiguous duration filtering.
 *
 * Uses exact root-finding on both altitude and azimuth constraints and intersects the
 * resulting continuous interval sets before applying `minDurationSeconds`.
 */
export function lightWindows(
  interval: IntervalInput,
  observer: SolarObserver,
  query: LightWindowQueryInput,
  options?: SolarComputationOptions,
): LightWindowsResult {
  const obsRes = validateObserver(observer);
  if (!obsRes.ok) {
    return obsRes;
  }

  const refrRes = validateRefraction(options?.refraction);
  if (!refrRes.ok) {
    return refrRes;
  }

  const queryRes = validateLightWindowQuery(query);
  if (!queryRes.ok) {
    return queryRes;
  }
  const resolvedQuery = queryRes.value;

  const intRes = resolveInterval(interval, options);
  if (!intRes.ok) {
    return intRes;
  }

  const intervalCtx = intRes.value;
  const durationSeconds = intervalCtx.interval.durationSeconds;
  const evalSun = makeOffsetEvaluator(
    intervalCtx,
    obsRes.value,
    refrRes.value,
    options?.solarStateProvider,
  );

  const altitudeOf = (s: EvaluatedSolarState): number =>
    resolvedQuery.altitudeMode === "apparent" ? s.apparentAltitudeDeg : s.geometricAltitudeDeg;

  try {
    let activeIntervals: readonly NumericInterval[] = [{ start: 0, end: durationSeconds }];

    if (resolvedQuery.minAltitudeDeg === resolvedQuery.maxAltitudeDeg) {
      // Zero-width altitude band has zero contiguous duration
      activeIntervals = [];
    } else {
      if (resolvedQuery.minAltitudeDeg > -90) {
        const minScan = findCrossingsAndAboveIntervals(
          (t) => altitudeOf(evalSun(t)) - resolvedQuery.minAltitudeDeg,
          durationSeconds,
          { rootTolSeconds: 1e-4 },
        );
        activeIntervals = intersectTwoIntervalSets(activeIntervals, minScan.aboveIntervals);
      }

      if (resolvedQuery.maxAltitudeDeg < 90 && activeIntervals.length > 0) {
        const maxScan = findCrossingsAndAboveIntervals(
          (t) => resolvedQuery.maxAltitudeDeg - altitudeOf(evalSun(t)),
          durationSeconds,
          { rootTolSeconds: 1e-4 },
        );
        activeIntervals = intersectTwoIntervalSets(activeIntervals, maxScan.aboveIntervals);
      }
    }

    if (resolvedQuery.azimuthRange !== null && activeIntervals.length > 0) {
      const { startDeg, endDeg } = resolvedQuery.azimuthRange;
      const isFullCircle = startDeg === 0 && endDeg === 360;
      if (!isFullCircle) {
        const endNorm = endDeg === 360 ? 0 : endDeg;
        const spanDeg = (((endNorm - startDeg) % 360) + 360) % 360;
        const midDeg = normalizeDegrees(startDeg + spanDeg * 0.5);
        const halfSpanDeg = spanDeg * 0.5;

        // Continuous across 0/360 deg North with zero branch-cut jumps:
        // positive strictly inside sector, 0 on both boundaries, negative outside.
        const gAz = (t: number): number => {
          const s = evalSun(t);
          if (s.azimuthDeg === null) {
            return -1;
          }
          return halfSpanDeg - Math.abs(signedDeltaDegrees(midDeg, s.azimuthDeg));
        };

        const azScan = findCrossingsAndAboveIntervals(gAz, durationSeconds, {
          rootTolSeconds: 1e-4,
          needsSubdivision: (tA, tB, fA, fB) => {
            const sA = evalSun(tA);
            const sB = evalSun(tB);
            if (Math.abs(sA.geometricAltitudeDeg) > 85 || Math.abs(sB.geometricAltitudeDeg) > 85) {
              return true;
            }
            if (sA.azimuthDeg === null || sB.azimuthDeg === null) {
              return true;
            }
            const dAz = Math.abs(signedDeltaDegrees(sA.azimuthDeg, sB.azimuthDeg));
            if (dAz > 15) {
              return true;
            }
            // Subdivide near narrow azimuth sectors so even sub-degree slits are never stepped over
            const nearBoundary = Math.max(fA, fB) > -(dAz + 1);
            return nearBoundary && dAz > Math.max(0.25, halfSpanDeg * 0.5);
          },
          minSubdivisionStepSeconds: 2,
        });

        activeIntervals = intersectTwoIntervalSets(activeIntervals, azScan.aboveIntervals);
      }
    }

    // Merge touching segments and enforce minDurationSeconds strictly on each contiguous window
    const merged = mergeIntervals(activeIntervals);
    const filtered = merged.filter((iv) => iv.end - iv.start >= resolvedQuery.minDurationSeconds);

    const windows: LightWindow[] = [];
    for (const iv of filtered) {
      const startState = evalSun(iv.start);
      const endState = evalSun(iv.end);
      const startAlt = altitudeOf(startState);
      const endAlt = altitudeOf(endState);
      let minAlt = Math.min(startAlt, endAlt);
      let maxAlt = Math.max(startAlt, endAlt);

      // Inspect interior local altitude extrema inside [iv.start, iv.end]
      const span = iv.end - iv.start;
      if (span > 1) {
        const localExt = findLocalExtrema(
          (localT) => altitudeOf(evalSun(iv.start + localT)),
          span,
          Math.min(300, span / 8),
          1e-2,
        );
        for (const ext of localExt) {
          if (ext.value < minAlt) {
            minAlt = ext.value;
          }
          if (ext.value > maxAlt) {
            maxAlt = ext.value;
          }
        }
      }

      windows.push({
        startUtcIso: intervalCtx.formatOffsetToUtcIso(iv.start, 3),
        endUtcIso: intervalCtx.formatOffsetToUtcIso(iv.end, 3),
        durationSeconds: span,
        startAltitudeDeg: startAlt,
        endAltitudeDeg: endAlt,
        minAltitudeDeg: minAlt,
        maxAltitudeDeg: maxAlt,
        startAzimuthDeg: startState.azimuthDeg,
        endAzimuthDeg: endState.azimuthDeg,
      });
    }

    const totalDurationSeconds = windows.reduce((acc, w) => acc + w.durationSeconds, 0);
    const metadata = buildSolarMetadata({
      customProvider: options?.solarStateProvider !== undefined,
      ut1PolicyLabel: intervalCtx.ut1PolicyLabel,
      refractionModel: refrRes.value.model,
      pressureHpa: refrRes.value.pressureHpa,
      temperatureC: refrRes.value.temperatureC,
      elevationMeters: obsRes.value.elevationMeters,
      includeElevationDip: false,
      elevationDipDeg: 0,
      semidiameterModel: "dynamic_asin",
      effectiveThresholdDeg: null,
      warnings: intervalCtx.warnings,
    });

    return {
      ok: true,
      interval: intervalCtx.interval,
      query: resolvedQuery,
      windows,
      totalDurationSeconds,
      metadata,
    };
  } catch (err) {
    if (err instanceof SolarStateEvalError) {
      return err.errorResult;
    }
    throw err;
  }
}
