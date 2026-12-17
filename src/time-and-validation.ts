import {
  addSecondsToTwoPartJd,
  convertTimeScale,
  DEFAULT_LEAP_SECOND_PROVIDER,
  diffTwoPartJdSeconds,
  formatIsoUtc,
  fromJulianDayNumber,
  normalizeTwoPartJd,
  parseIsoUtc,
  SECONDS_PER_DAY,
  tdbMinusTtSeconds,
  toJulianDate,
  toJulianDayNumber,
  type CivilDate,
  type CivilDateTimeInput,
  type ConvertTimeScaleOptions,
  type TimeScaleInput,
  type TimeScaleWarning,
  type TwoPartJulianDate,
} from "@selimcan/astronomy-calendar";
import {
  DEFAULT_PRESSURE_HPA,
  DEFAULT_TEMPERATURE_C,
  type RefractionModel,
  type RefractionOption,
} from "@selimcan/sky-geometry";
import { MAX_INTERVAL_DAYS, MAX_INTERVAL_SECONDS } from "./constants.js";
import type {
  InstantInput,
  IntervalInput,
  ResolvedInterval,
  SolarComputationOptions,
  SolarErrorResult,
  SolarObserver,
} from "./types.js";

const VALID_REFRACTION_MODELS = new Set<string>(["none", "saemundsson", "bennett"]);

export interface ValidatedObserver {
  readonly latitudeDeg: number;
  readonly longitudeDeg: number;
  readonly elevationMeters: number;
}

export interface ValidatedRefraction {
  readonly model: RefractionModel;
  readonly pressureHpa: number;
  readonly temperatureC: number;
  readonly explicit: boolean;
}

export interface ResolvedInstant {
  readonly utcIso: string;
  readonly jdnUtc: number;
  readonly twoPartUtc: TwoPartJulianDate;
  readonly twoPartTt: TwoPartJulianDate;
  readonly jdTt: number;
  readonly twoPartTdb: TwoPartJulianDate;
  readonly jdTdb: number;
  readonly twoPartUt1: TwoPartJulianDate;
  readonly jdUt1: number;
  readonly ttMinusUt1Seconds: number;
  readonly ut1PolicyLabel: string;
  readonly warnings: readonly TimeScaleWarning[];
}

export interface ResolvedIntervalContext {
  readonly interval: ResolvedInterval;
  readonly start: ResolvedInstant;
  readonly end: ResolvedInstant;
  readonly warnings: readonly TimeScaleWarning[];
  readonly ut1PolicyLabel: string;
  /** Evaluates continuous TT, TDB, and UT1 Julian Dates at `offsetSeconds` in `[0, durationSeconds]`. */
  evaluateTimesAtOffset(offsetSeconds: number): {
    readonly twoPartTt: TwoPartJulianDate;
    readonly jdTt: number;
    readonly twoPartTdb: TwoPartJulianDate;
    readonly jdTdb: number;
    readonly jdUt1: number;
  };
  /** Formats a continuous TT offset `offsetSeconds` into a canonical UTC ISO-8601 string. */
  formatOffsetToUtcIso(offsetSeconds: number, fractionalDigits?: number): string;
}

export function errorResult(
  code: SolarErrorResult["code"],
  message: string,
): SolarErrorResult {
  return { ok: false, code, message };
}

export function validateObserver(
  observer: SolarObserver,
): { readonly ok: true; readonly value: ValidatedObserver } | SolarErrorResult {
  if (typeof observer !== "object" || observer === null) {
    return errorResult("invalid_observer", "Observer must be an object with latitudeDeg and longitudeDeg.");
  }

  const { latitudeDeg, longitudeDeg, elevationMeters = 0 } = observer;

  if (typeof latitudeDeg !== "number" || !Number.isFinite(latitudeDeg) || latitudeDeg < -90 || latitudeDeg > 90) {
    return errorResult(
      "invalid_observer",
      `Observer latitudeDeg must be a finite number in [-90, 90]; received ${String(latitudeDeg)}.`,
    );
  }

  if (
    typeof longitudeDeg !== "number" ||
    !Number.isFinite(longitudeDeg) ||
    longitudeDeg < -180 ||
    longitudeDeg > 180
  ) {
    return errorResult(
      "invalid_observer",
      `Observer longitudeDeg must be a finite number in [-180, 180]; received ${String(longitudeDeg)}.`,
    );
  }

  if (
    typeof elevationMeters !== "number" ||
    !Number.isFinite(elevationMeters) ||
    elevationMeters < -500 ||
    elevationMeters > 100_000
  ) {
    return errorResult(
      "invalid_observer",
      `Observer elevationMeters must be a finite number in [-500, 100000]; received ${String(elevationMeters)}.`,
    );
  }

  return {
    ok: true,
    value: {
      latitudeDeg,
      longitudeDeg,
      elevationMeters,
    },
  };
}

export function validateRefraction(
  refraction: RefractionOption | undefined,
): { readonly ok: true; readonly value: ValidatedRefraction } | SolarErrorResult {
  if (refraction === undefined) {
    return {
      ok: true,
      value: {
        model: "saemundsson",
        pressureHpa: DEFAULT_PRESSURE_HPA,
        temperatureC: DEFAULT_TEMPERATURE_C,
        explicit: false,
      },
    };
  }

  if (typeof refraction === "string") {
    if (!VALID_REFRACTION_MODELS.has(refraction)) {
      return errorResult(
        "invalid_refraction",
        `Unsupported refraction model "${refraction}". Expected "none", "saemundsson", or "bennett".`,
      );
    }
    return {
      ok: true,
      value: {
        model: refraction,
        pressureHpa: DEFAULT_PRESSURE_HPA,
        temperatureC: DEFAULT_TEMPERATURE_C,
        explicit: true,
      },
    };
  }

  if (typeof refraction !== "object" || refraction === null) {
    return errorResult("invalid_refraction", "Refraction option must be a model string or configuration object.");
  }

  const { model, pressureHpa = DEFAULT_PRESSURE_HPA, temperatureC = DEFAULT_TEMPERATURE_C } = refraction;

  if (typeof model !== "string" || !VALID_REFRACTION_MODELS.has(model)) {
    return errorResult(
      "invalid_refraction",
      `Unsupported refraction model "${String(model)}". Expected "none", "saemundsson", or "bennett".`,
    );
  }

  if (typeof pressureHpa !== "number" || !Number.isFinite(pressureHpa) || pressureHpa < 0 || pressureHpa > 2000) {
    return errorResult(
      "invalid_refraction",
      `Refraction pressureHpa must be a finite number in [0, 2000]; received ${String(pressureHpa)}.`,
    );
  }

  if (
    typeof temperatureC !== "number" ||
    !Number.isFinite(temperatureC) ||
    temperatureC < -100 ||
    temperatureC > 100
  ) {
    return errorResult(
      "invalid_refraction",
      `Refraction temperatureC must be a finite number in [-100, 100]; received ${String(temperatureC)}.`,
    );
  }

  return {
    ok: true,
    value: {
      model,
      pressureHpa,
      temperatureC,
      explicit: true,
    },
  };
}

function isTwoPartInput(value: unknown): value is { readonly twoPartUtc: TwoPartJulianDate } {
  return typeof value === "object" && value !== null && "twoPartUtc" in value;
}

function isJdInput(value: unknown): value is { readonly jdUtc: number } {
  return typeof value === "object" && value !== null && "jdUtc" in value;
}

function isCivilDateTimeInput(value: unknown): value is CivilDateTimeInput {
  return (
    typeof value === "object" &&
    value !== null &&
    "year" in value &&
    "month" in value &&
    "day" in value
  );
}

function isExplicitIntervalInput(
  value: IntervalInput,
): value is { readonly startUtc: InstantInput; readonly endUtc: InstantInput } {
  return typeof value === "object" && value !== null && "startUtc" in value && "endUtc" in value;
}

function buildTimeScaleOptions(
  options: SolarComputationOptions | undefined,
  effectiveDut1Seconds: number | undefined,
): ConvertTimeScaleOptions {
  return {
    calendar: "gregorian",
    dut1Seconds: effectiveDut1Seconds,
    leapSecondProvider: options?.leapSecondProvider,
    deltaTProvider: options?.deltaTProvider,
    strictCoverage: options?.strictCoverage ?? false,
    allowPre1972Ut1Approximation: options?.allowPre1972Ut1Approximation ?? true,
  };
}

function dedupeWarnings(
  lists: readonly (readonly TimeScaleWarning[])[],
): readonly TimeScaleWarning[] {
  const seen = new Set<string>();
  const out: TimeScaleWarning[] = [];
  for (const list of lists) {
    for (const warning of list) {
      if (!seen.has(warning.code)) {
        seen.add(warning.code);
        out.push(warning);
      }
    }
  }
  return out;
}

/**
 * Resolves a UTC `InstantInput` into UTC, TT, TDB, and UT1 Julian Dates using
 * `@selimcan/astronomy-calendar`.
 */
export function resolveInstant(
  instant: InstantInput,
  options?: SolarComputationOptions,
): { readonly ok: true; readonly value: ResolvedInstant } | SolarErrorResult {
  const leapProvider = options?.leapSecondProvider ?? DEFAULT_LEAP_SECOND_PROVIDER;
  let timeScaleInput: TimeScaleInput;
  let canonicalIso: string | null = null;
  let approximateJdn: number;

  if (typeof instant === "string") {
    const parsed = parseIsoUtc(instant, { leapSecondProvider: leapProvider });
    if (!parsed.ok) {
      return errorResult("invalid_instant", parsed.message);
    }
    const formatted = formatIsoUtc(parsed.dateTime, { leapSecondProvider: leapProvider });
    if (!formatted.ok) {
      return errorResult("invalid_instant", formatted.message);
    }
    const jdnRes = toJulianDayNumber(parsed.dateTime, "gregorian");
    if (!jdnRes.ok) {
      return errorResult("invalid_instant", jdnRes.message);
    }
    canonicalIso = formatted.iso;
    approximateJdn = jdnRes.jdn;
    timeScaleInput = { scale: "UTC", iso: formatted.iso };
  } else if (isTwoPartInput(instant)) {
    const tp = instant.twoPartUtc;
    if (
      typeof tp !== "object" ||
      tp === null ||
      typeof tp.jd1 !== "number" ||
      !Number.isFinite(tp.jd1) ||
      typeof tp.jd2 !== "number" ||
      !Number.isFinite(tp.jd2)
    ) {
      return errorResult("invalid_instant", "twoPartUtc must contain finite numeric jd1 and jd2.");
    }
    const norm = normalizeTwoPartJd(tp.jd1, tp.jd2);
    approximateJdn = norm.jd1;
    timeScaleInput = { scale: "UTC", twoPart: norm };
  } else if (isJdInput(instant)) {
    if (typeof instant.jdUtc !== "number" || !Number.isFinite(instant.jdUtc)) {
      return errorResult("invalid_instant", `jdUtc must be a finite number; received ${String(instant.jdUtc)}.`);
    }
    const norm = normalizeTwoPartJd(instant.jdUtc, 0);
    approximateJdn = norm.jd1;
    timeScaleInput = { scale: "UTC", twoPart: norm };
  } else if (isCivilDateTimeInput(instant)) {
    const jdRes = toJulianDate(instant, "gregorian");
    if (!jdRes.ok) {
      // Check if it might be a valid UTC leap second at 23:59:60
      const formatted = formatIsoUtc(instant, { leapSecondProvider: leapProvider });
      if (!formatted.ok) {
        return errorResult("invalid_instant", jdRes.message);
      }
      const jdnRes = toJulianDayNumber(instant, "gregorian");
      if (!jdnRes.ok) {
        return errorResult("invalid_instant", jdnRes.message);
      }
      canonicalIso = formatted.iso;
      approximateJdn = jdnRes.jdn;
      timeScaleInput = { scale: "UTC", iso: formatted.iso };
    } else {
      const formatted = formatIsoUtc(instant, { leapSecondProvider: leapProvider });
      if (!formatted.ok) {
        return errorResult("invalid_instant", formatted.message);
      }
      canonicalIso = formatted.iso;
      approximateJdn = jdRes.jdn;
      timeScaleInput = { scale: "UTC", iso: formatted.iso };
    }
  } else {
    return errorResult(
      "invalid_instant",
      "Instant must be an ISO-8601 UTC string, CivilDateTimeInput, { jdUtc }, or { twoPartUtc }.",
    );
  }

  // Validate explicit dut1Seconds if passed
  if (
    options?.dut1Seconds !== undefined &&
    (typeof options.dut1Seconds !== "number" || !Number.isFinite(options.dut1Seconds))
  ) {
    return errorResult(
      "time_scale_error",
      `dut1Seconds must be a finite number; received ${String(options.dut1Seconds)}.`,
    );
  }

  // Within verified IERS Bulletin C leap-second coverage (1972-01-01 through validThroughJdn),
  // ITU-R TF.460 guarantees |UT1 - UTC| < 0.9 s. Using DUT1 = 0 when neither dut1Seconds nor
  // a custom deltaTProvider is supplied avoids multi-second future-extrapolation drift.
  const firstEntry = leapProvider.entries[0];
  const firstLeapJdn = firstEntry !== undefined ? firstEntry.effectiveJdn : 2441317;
  const inBulletinCCoverage =
    approximateJdn >= firstLeapJdn && approximateJdn <= leapProvider.validThroughJdn;

  let effectiveDut1Seconds = options?.dut1Seconds;
  let ut1PolicyLabel: string;

  if (options?.dut1Seconds !== undefined) {
    ut1PolicyLabel = "IAU 2006/2000A GAST (explicit DUT1)";
  } else if (options?.deltaTProvider !== undefined) {
    ut1PolicyLabel = `IAU 2006/2000A GAST (${options.deltaTProvider.model})`;
  } else if (inBulletinCCoverage) {
    effectiveDut1Seconds = 0;
    ut1PolicyLabel =
      "IAU 2006/2000A GAST (DUT1=0 within verified IERS Bulletin C coverage; |UT1-UTC| < 0.9 s)";
  } else {
    ut1PolicyLabel = "IAU 2006/2000A GAST (Espenak-Meeus 2006 Delta-T model)";
  }

  const tsOpts = buildTimeScaleOptions(options, effectiveDut1Seconds);

  const utcRes = convertTimeScale(timeScaleInput, "UTC", tsOpts);
  if (!utcRes.ok) {
    return errorResult("time_scale_error", `${utcRes.code}: ${utcRes.message}`);
  }

  const ut1Res = convertTimeScale(timeScaleInput, "UT1", tsOpts);
  if (!ut1Res.ok) {
    return errorResult("time_scale_error", `${ut1Res.code}: ${ut1Res.message}`);
  }

  const ttMinusUt1 = ut1Res.offsetsSeconds.ttMinusUt1Seconds;
  if (ttMinusUt1 === null || !Number.isFinite(ttMinusUt1)) {
    return errorResult("time_scale_error", "Unable to determine TT - UT1 offset.");
  }
  const twoPartTt = addSecondsToTwoPartJd(ut1Res.twoPart, ttMinusUt1);
  const ttMinusUt1Seconds = ttMinusUt1;

  const jdTt = twoPartTt.jd1 + twoPartTt.jd2;
  const tdbOffset = ut1Res.offsetsSeconds.tdbMinusTtSeconds;
  const twoPartTdb = addSecondsToTwoPartJd(twoPartTt, tdbOffset);
  const jdTdb = twoPartTdb.jd1 + twoPartTdb.jd2;

  const finalIso = canonicalIso ?? utcRes.iso;
  if (finalIso === null) {
    return errorResult("invalid_instant", "Unable to format resolved instant as ISO-8601 UTC.");
  }

  return {
    ok: true,
    value: {
      utcIso: finalIso,
      jdnUtc: utcRes.jdn,
      twoPartUtc: utcRes.twoPart,
      twoPartTt,
      jdTt,
      twoPartTdb,
      jdTdb,
      twoPartUt1: ut1Res.twoPart,
      jdUt1: ut1Res.jd,
      ttMinusUt1Seconds,
      ut1PolicyLabel,
      warnings: dedupeWarnings([utcRes.metadata.warnings, ut1Res.metadata.warnings]),
    },
  };
}

/**
 * Resolves a half-open UTC interval `[startUtc, endUtc)` or UTC civil date shorthand
 * into a continuous Terrestrial Time parameterized evaluator.
 */
export function resolveInterval(
  interval: IntervalInput,
  options?: SolarComputationOptions,
): { readonly ok: true; readonly value: ResolvedIntervalContext } | SolarErrorResult {
  if (typeof interval !== "object" || interval === null) {
    return errorResult(
      "invalid_interval",
      "Interval must be { startUtc, endUtc } or a UTC civil date { year, month, day }.",
    );
  }

  let startInput: InstantInput;
  let endInput: InstantInput;

  if (isExplicitIntervalInput(interval)) {
    startInput = interval.startUtc;
    endInput = interval.endUtc;
  } else if (isCivilDateTimeInput(interval)) {
    const date: CivilDate = {
      year: interval.year,
      month: interval.month,
      day: interval.day,
    };
    const jdnRes = toJulianDayNumber(date, "gregorian");
    if (!jdnRes.ok) {
      return errorResult("invalid_interval", jdnRes.message);
    }
    const nextRes = fromJulianDayNumber(jdnRes.jdn + 1, "gregorian");
    if (!nextRes.ok) {
      return errorResult("invalid_interval", nextRes.message);
    }
    startInput = { year: date.year, month: date.month, day: date.day, hour: 0, minute: 0, second: 0 };
    endInput = {
      year: nextRes.date.year,
      month: nextRes.date.month,
      day: nextRes.date.day,
      hour: 0,
      minute: 0,
      second: 0,
    };
  } else {
    return errorResult(
      "invalid_interval",
      "Interval must be { startUtc, endUtc } or a UTC civil date { year, month, day }.",
    );
  }

  const startRes = resolveInstant(startInput, options);
  if (!startRes.ok) {
    return errorResult(
      startRes.code === "time_scale_error" ? "time_scale_error" : "invalid_interval",
      `Invalid interval start: ${startRes.message}`,
    );
  }

  const endRes = resolveInstant(endInput, options);
  if (!endRes.ok) {
    return errorResult(
      endRes.code === "time_scale_error" ? "time_scale_error" : "invalid_interval",
      `Invalid interval end: ${endRes.message}`,
    );
  }

  const start = startRes.value;
  const end = endRes.value;
  const durationSeconds = diffTwoPartJdSeconds(end.twoPartTt, start.twoPartTt);

  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return errorResult(
      "invalid_interval",
      `Interval endUtc (${end.utcIso}) must be strictly after startUtc (${start.utcIso}).`,
    );
  }

  if (durationSeconds > MAX_INTERVAL_SECONDS) {
    return errorResult(
      "interval_too_large",
      `Interval duration (${(durationSeconds / SECONDS_PER_DAY).toFixed(2)} days) exceeds maximum supported span of ${MAX_INTERVAL_DAYS} days.`,
    );
  }

  const leapProvider = options?.leapSecondProvider ?? DEFAULT_LEAP_SECOND_PROVIDER;
  const baseTsOpts = buildTimeScaleOptions(options, options?.dut1Seconds);

  // Build daily Delta-T (TT - UT1) anchor samples for multi-day intervals so UT1 stays
  // sub-millisecond accurate without calling convertTimeScale on every coarse scan step.
  const anchorStepSeconds = 86_400;
  const anchorCount = Math.max(1, Math.ceil(durationSeconds / anchorStepSeconds));
  const deltaTAnchors: number[] = [start.ttMinusUt1Seconds];

  if (anchorCount > 1) {
    const firstEntry = leapProvider.entries[0];
    const firstLeapJdn = firstEntry !== undefined ? firstEntry.effectiveJdn : 2441317;
    for (let k = 1; k < anchorCount; k++) {
      const offset = (k / anchorCount) * durationSeconds;
      const ttAtK = addSecondsToTwoPartJd(start.twoPartTt, offset);
      const approxJdn = ttAtK.jd1;
      const inCov = approxJdn >= firstLeapJdn && approxJdn <= leapProvider.validThroughJdn;
      const effDut1 =
        options?.dut1Seconds !== undefined
          ? options.dut1Seconds
          : options?.deltaTProvider !== undefined
            ? undefined
            : inCov
              ? 0
              : undefined;
      const conv = convertTimeScale(
        { scale: "TT", twoPart: ttAtK },
        "UT1",
        buildTimeScaleOptions(options, effDut1),
      );
      if (conv.ok && conv.offsetsSeconds.ttMinusUt1Seconds !== null) {
        deltaTAnchors.push(conv.offsetsSeconds.ttMinusUt1Seconds);
      } else {
        deltaTAnchors.push(
          start.ttMinusUt1Seconds +
            (k / anchorCount) * (end.ttMinusUt1Seconds - start.ttMinusUt1Seconds),
        );
      }
    }
  }
  deltaTAnchors.push(end.ttMinusUt1Seconds);

  function interpolateDeltaT(offsetSeconds: number): number {
    const clamped = Math.max(0, Math.min(durationSeconds, offsetSeconds));
    const scaled = (clamped / durationSeconds) * anchorCount;
    const idx = Math.min(anchorCount - 1, Math.floor(scaled));
    const frac = scaled - idx;
    const d0 = deltaTAnchors[idx] ?? start.ttMinusUt1Seconds;
    const d1 = deltaTAnchors[idx + 1] ?? end.ttMinusUt1Seconds;
    return d0 + frac * (d1 - d0);
  }

  function evaluateTimesAtOffset(offsetSeconds: number) {
    const twoPartTt = addSecondsToTwoPartJd(start.twoPartTt, offsetSeconds);
    const jdTt = twoPartTt.jd1 + twoPartTt.jd2;
    const tdbOffset = tdbMinusTtSeconds(jdTt);
    const twoPartTdb = addSecondsToTwoPartJd(twoPartTt, tdbOffset);
    const jdTdb = twoPartTdb.jd1 + twoPartTdb.jd2;
    const deltaT = interpolateDeltaT(offsetSeconds);
    const twoPartUt1 = addSecondsToTwoPartJd(twoPartTt, -deltaT);
    const jdUt1 = twoPartUt1.jd1 + twoPartUt1.jd2;
    return { twoPartTt, jdTt, twoPartTdb, jdTdb, jdUt1 };
  }

  function formatOffsetToUtcIso(offsetSeconds: number, fractionalDigits = 3): string {
    if (offsetSeconds === 0) {
      return start.utcIso;
    }
    if (offsetSeconds === durationSeconds) {
      return end.utcIso;
    }
    const twoPartTt = addSecondsToTwoPartJd(start.twoPartTt, offsetSeconds);
    const utcConv = convertTimeScale(
      { scale: "TT", twoPart: twoPartTt },
      "UTC",
      { ...baseTsOpts, strictCoverage: false },
    );
    if (utcConv.ok) {
      const formatted = formatIsoUtc(utcConv.dateTime, {
        fractionalDigits,
        leapSecondProvider: leapProvider,
      });
      if (formatted.ok) {
        return formatted.iso;
      }
    }
    return start.utcIso;
  }

  const intervalWarnings = dedupeWarnings([start.warnings, end.warnings]);

  return {
    ok: true,
    value: {
      interval: {
        startUtcIso: start.utcIso,
        endUtcIso: end.utcIso,
        durationSeconds,
      },
      start,
      end,
      warnings: intervalWarnings,
      ut1PolicyLabel: start.ut1PolicyLabel,
      evaluateTimesAtOffset,
      formatOffsetToUtcIso,
    },
  };
}
