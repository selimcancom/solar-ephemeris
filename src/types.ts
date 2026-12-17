import type {
  CivilDate,
  CivilDateTimeInput,
  DeltaTProvider,
  LeapSecondProvider,
  TimeScaleWarning,
  TwoPartJulianDate,
} from "@selimcan/astronomy-calendar";
import type { RefractionModel, RefractionOption } from "@selimcan/sky-geometry";

/**
 * Structured error codes returned by `@selimcan/solar-ephemeris` functions.
 * Expected astronomical non-occurrences (such as midnight sun or polar night)
 * return `{ ok: true, status: "always_above" | "always_below", ... }` rather than errors.
 */
export type SolarErrorCode =
  | "invalid_instant"
  | "invalid_interval"
  | "interval_too_large"
  | "invalid_observer"
  | "invalid_refraction"
  | "invalid_threshold"
  | "invalid_query"
  | "invalid_solar_state"
  | "time_scale_error";

/**
 * Structured failure result returned on invalid inputs or out-of-coverage time scales.
 */
export interface SolarErrorResult {
  readonly ok: false;
  readonly code: SolarErrorCode;
  readonly message: string;
}

/**
 * Geographic location of the observer on Earth (WGS-84 geodetic coordinates).
 */
export interface SolarObserver {
  /** Geographic latitude in degrees, North positive, in [-90, 90]. */
  readonly latitudeDeg: number;
  /** Geographic longitude in degrees, East positive, in [-180, 180]. */
  readonly longitudeDeg: number;
  /** Observer elevation above mean sea level in meters. Default 0. Range [-500, 100000]. */
  readonly elevationMeters?: number;
}

/**
 * Supported UTC instant representations:
 * - ISO-8601 UTC string with explicit `Z` or `+/-HH:MM` designator (e.g. `"2025-06-21T09:00:00Z"`)
 * - Proleptic Gregorian UTC `CivilDateTimeInput` (`{ year, month, day, hour?, minute?, second? }`)
 * - Scalar UTC Julian Date (`{ jdUtc }`)
 * - Two-part UTC Julian Date (`{ twoPartUtc }`)
 */
export type InstantInput =
  | string
  | CivilDateTimeInput
  | { readonly jdUtc: number }
  | { readonly twoPartUtc: TwoPartJulianDate };

/**
 * Half-open UTC search interval `[startUtc, endUtc)` or a UTC civil date shorthand
 * representing `[YYYY-MM-DDT00:00:00Z, nextDayT00:00:00Z)`.
 */
export type IntervalInput =
  | {
      readonly startUtc: InstantInput;
      readonly endUtc: InstantInput;
    }
  | CivilDate;

/**
 * Resolved half-open UTC interval `[startUtcIso, endUtcIso)` returned in event results.
 */
export interface ResolvedInterval {
  readonly startUtcIso: string;
  readonly endUtcIso: string;
  readonly durationSeconds: number;
}

/**
 * Geocentric apparent solar state returned by a custom `SolarStateProvider`.
 */
export interface GeocentricSolarState {
  /** Apparent geocentric right ascension of date in degrees [0, 360). */
  readonly rightAscensionDeg: number;
  /** Apparent geocentric declination of date in degrees [-90, 90]. */
  readonly declinationDeg: number;
  /** Apparent geocentric ecliptic longitude of date in degrees [0, 360). */
  readonly apparentEclipticLongitudeDeg: number;
  /** Apparent geocentric ecliptic latitude of date in degrees [-90, 90]. Default 0. */
  readonly apparentEclipticLatitudeDeg?: number;
  /** Geocentric Earth-Sun distance in astronomical units (AU). Must be > 0. */
  readonly distanceAu: number;
  /** Optional nutation in longitude (deltaPsi) in degrees. Defaults to built-in IERS 2010 model. */
  readonly nutationLongitudeDeg?: number;
  /** Optional true obliquity of the ecliptic of date in degrees. Defaults to built-in IAU 2006 + nutation model. */
  readonly trueObliquityDeg?: number;
  /** Optional mean ecliptic longitude of the Sun in degrees [0, 360). Defaults to built-in Simon 1994 polynomial. */
  readonly meanLongitudeDeg?: number;
}

/**
 * Time arguments passed to a pluggable `SolarStateProvider` callback.
 */
export interface SolarStateProviderContext {
  readonly jdTt: number;
  readonly twoPartTt: TwoPartJulianDate;
  readonly jdTdb: number;
  readonly twoPartTdb: TwoPartJulianDate;
}

/**
 * Optional callback allowing callers to plug an external ephemeris (such as JPL DE440/DE441 SPK)
 * into all `@selimcan/solar-ephemeris` position and event functions.
 */
export type SolarStateProvider = (
  context: SolarStateProviderContext,
) => GeocentricSolarState;

/**
 * Shared computation options accepted by `sunPosition`, `solarNoon`, `sunEvents`,
 * `twilight`, and `lightWindows`.
 */
export interface SolarComputationOptions {
  /**
   * Atmospheric refraction model and conditions forwarded to `@selimcan/sky-geometry`.
   * Default in `sunPosition` and `lightWindows`: `{ model: "saemundsson", pressureHpa: 1010, temperatureC: 10 }`.
   * In `sunEvents` with `"upper_limb"`, omitting `refraction` uses the standard Almanac `-34'` sea-level horizon refraction;
   * passing an explicit refraction option applies `@selimcan/sky-geometry` horizon refraction at the given pressure and temperature.
   */
  readonly refraction?: RefractionOption;
  /**
   * Optional pluggable geocentric solar ephemeris callback (e.g. JPL SPK wrapper).
   * When omitted, uses the built-in truncated VSOP87D Earth + IERS 2010 nutation model.
   */
  readonly solarStateProvider?: SolarStateProvider;
  /**
   * Explicit `DUT1 = UT1 - UTC` in seconds (from IERS Bulletin A/B), forwarded to `@selimcan/astronomy-calendar`.
   */
  readonly dut1Seconds?: number;
  /** Custom leap-second provider forwarded to `@selimcan/astronomy-calendar`. */
  readonly leapSecondProvider?: LeapSecondProvider;
  /** Custom Delta-T provider forwarded to `@selimcan/astronomy-calendar`. */
  readonly deltaTProvider?: DeltaTProvider;
  /**
   * When `true`, enforces strict Delta-T and leap-second coverage in `@selimcan/astronomy-calendar`.
   * Default `false`.
   */
  readonly strictCoverage?: boolean;
  /**
   * When `true`, approximates pre-1972 UTC as UT1 using `deltaTProvider` so historical dates
   * (such as 1800-1971) work seamlessly with explicit warnings in `metadata.warnings`.
   * Default `true`.
   */
  readonly allowPre1972Ut1Approximation?: boolean;
}

/**
 * Explicit physical assumptions and model metadata attached to every successful result.
 */
export interface SolarMetadata {
  /** Solar ephemeris engine identifier. */
  readonly ephemerisModel: string;
  /** Nutation and obliquity standard identifier. */
  readonly nutationModel: string;
  /** Earth rotation and sidereal time standard identifier. */
  readonly siderealTimeModel: string;
  /** Coordinate conventions for geocentric vs topocentric fields. */
  readonly coordinateFrame: string;
  /** Atmospheric refraction model applied to apparent altitude calculations. */
  readonly refractionModel: RefractionModel | "standard_almanac_34_arcmin";
  /** Atmospheric pressure in hPa used by refraction. */
  readonly pressureHpa: number;
  /** Ambient air temperature in degrees Celsius used by refraction. */
  readonly temperatureC: number;
  /** Observer elevation above mean sea level in meters. */
  readonly elevationMeters: number;
  /** Whether horizon elevation dip was applied to horizon threshold crossings. */
  readonly includeElevationDip: boolean;
  /** Applied horizon elevation dip in degrees (`<= 0`, `0` when disabled or at/below sea level). */
  readonly elevationDipDeg: number;
  /** Solar semidiameter model (`"standard_16_arcmin"` or `"dynamic_asin"`). */
  readonly semidiameterModel: "standard_16_arcmin" | "dynamic_asin";
  /** Effective altitude threshold in degrees for threshold-based queries, or `null` when not applicable. */
  readonly effectiveThresholdDeg: number | null;
  /** Time-scale warnings propagated from `@selimcan/astronomy-calendar`. */
  readonly warnings: readonly TimeScaleWarning[];
  /** Clear-sky astronomical horizon scope disclaimer. */
  readonly disclaimer: string;
}

/**
 * Successful output of `sunPosition`.
 */
export interface SunPositionSuccess {
  readonly ok: true;
  /** Canonical ISO-8601 UTC timestamp. */
  readonly utcIso: string;
  /** Topocentric geometric (airless) altitude of the solar center in degrees [-90, 90]. */
  readonly geometricAltitudeDeg: number;
  /** Topocentric apparent (refracted) altitude of the solar center in degrees [-90, 90]. */
  readonly apparentAltitudeDeg: number;
  /** Atmospheric refraction shift (`apparentAltitudeDeg - geometricAltitudeDeg`) in degrees. */
  readonly refractionDeg: number;
  /** Topocentric azimuth clockwise from true North in [0, 360), or `null` at zenith/nadir (`|alt| >= 90 - 1e-11`). */
  readonly azimuthDeg: number | null;
  /** Geocentric apparent right ascension of date in degrees [0, 360). */
  readonly rightAscensionDeg: number;
  /** Geocentric apparent declination of date in degrees [-90, 90]. */
  readonly declinationDeg: number;
  /** Geocentric apparent ecliptic longitude of date in degrees [0, 360). */
  readonly apparentEclipticLongitudeDeg: number;
  /** Geocentric Earth-Sun distance in astronomical units (AU). */
  readonly distanceAu: number;
  /** Apparent angular semidiameter of the Sun (`asin(695700 / distanceKm)`) in degrees. */
  readonly angularSemidiameterDeg: number;
  /** Topocentric local hour angle in [-180, 180) degrees (negative before upper transit, positive after). */
  readonly hourAngleDeg: number;
  /** Equation of time (apparent solar time minus mean solar time) in seconds. */
  readonly equationOfTimeSeconds: number;
  /** Explicit physical model parameters, warnings, and disclaimer. */
  readonly metadata: SolarMetadata;
}

export type SunPositionResult = SunPositionSuccess | SolarErrorResult;

/**
 * Crossing status of the Sun relative to an altitude threshold over `[startUtc, endUtc)`.
 */
export type SolarCrossingStatus =
  | "rises_and_sets"
  | "rises_only"
  | "sets_only"
  | "always_above"
  | "always_below";

/**
 * A single rising or setting crossing of a solar altitude threshold.
 */
export interface SolarCrossingEvent {
  readonly utcIso: string;
  readonly direction: "rise" | "set";
  readonly geometricAltitudeDeg: number;
  readonly apparentAltitudeDeg: number;
  readonly azimuthDeg: number | null;
  readonly angularSemidiameterDeg: number;
  readonly thresholdDeg: number;
}

/**
 * Upper transit (solar noon) or lower transit (solar nadir) event.
 */
export interface SolarTransitEvent {
  readonly utcIso: string;
  readonly kind: "upper_transit" | "lower_transit";
  readonly geometricAltitudeDeg: number;
  readonly apparentAltitudeDeg: number;
  readonly azimuthDeg: number | null;
  readonly hourAngleDeg: number;
  readonly declinationDeg: number;
  readonly rightAscensionDeg: number;
  readonly distanceAu: number;
  readonly equationOfTimeSeconds: number;
}

/**
 * Options for `solarNoon`.
 */
export interface SolarNoonOptions extends SolarComputationOptions {
  /**
   * Transit definition:
   * - `"altitude_extremum"` (default): exact local maximum/minimum of solar altitude (`d(sin h)/dt = 0`).
   * - `"meridian"`: exact local meridian crossing (`hourAngleDeg = 0` for upper transit, `+-180` for lower transit).
   */
  readonly definition?: "altitude_extremum" | "meridian";
}

/**
 * Successful output of `solarNoon`.
 */
export interface SolarNoonSuccess {
  readonly ok: true;
  readonly interval: ResolvedInterval;
  /** First upper transit (solar noon) in `[startUtc, endUtc)`, or `null` if none occurs. */
  readonly solarNoon: SolarTransitEvent | null;
  /** First lower transit (solar nadir) in `[startUtc, endUtc)`, or `null` if none occurs. */
  readonly solarNadir: SolarTransitEvent | null;
  /** All upper transits in `[startUtc, endUtc)` in chronological order. */
  readonly solarNoons: readonly SolarTransitEvent[];
  /** All lower transits in `[startUtc, endUtc)` in chronological order. */
  readonly solarNadirs: readonly SolarTransitEvent[];
  readonly metadata: SolarMetadata;
}

export type SolarNoonResult = SolarNoonSuccess | SolarErrorResult;

/**
 * Options for `sunEvents`.
 */
export interface SunEventsOptions extends SolarComputationOptions {
  /**
   * Horizon crossing reference when `thresholdDeg` is omitted:
   * - `"upper_limb"` (default): upper limb on apparent horizon (`-50/60` deg standard at sea level).
   * - `"center"`: geometric center of the Sun on the mathematical horizon (`0` deg).
   */
  readonly threshold?: "upper_limb" | "center";
  /**
   * Explicit custom altitude threshold in degrees [-90, 90]. Overrides `threshold`.
   */
  readonly thresholdDeg?: number;
  /**
   * Altitude reference used when `thresholdDeg` is provided (default `"geometric"`).
   */
  readonly thresholdAltitudeMode?: "geometric" | "apparent";
  /**
   * Solar semidiameter model used in `"upper_limb"` mode:
   * - `"standard"` (default): fixed Almanac mean semidiameter `16/60` deg (`0.266667` deg).
   * - `"dynamic"`: instantaneous `asin(695700 / distanceKm)` from the Earth-Sun distance.
   */
  readonly semidiameterMode?: "standard" | "dynamic";
  /**
   * Whether to apply horizon dip `-1.76/60 * sqrt(max(0, elevationMeters))` deg.
   * Default `true` for `"upper_limb"` and `"center"`, and `false` for explicit numeric `thresholdDeg`.
   */
  readonly includeElevationDip?: boolean;
  /**
   * Transit definition used for `solarNoons` and `solarNadirs` (default `"altitude_extremum"`).
   */
  readonly transitDefinition?: "altitude_extremum" | "meridian";
}

/**
 * Contiguous UTC time window inside `[startUtc, endUtc)`.
 */
export interface TimeWindow {
  readonly startUtcIso: string;
  readonly endUtcIso: string;
  readonly durationSeconds: number;
}

/**
 * Successful output of `sunEvents`.
 */
export interface SunEventsSuccess {
  readonly ok: true;
  readonly interval: ResolvedInterval;
  readonly status: SolarCrossingStatus;
  /** Ordered sunrise (upward crossing) events inside `[startUtc, endUtc)`. */
  readonly rises: readonly SolarCrossingEvent[];
  /** Ordered sunset (downward crossing) events inside `[startUtc, endUtc)`. */
  readonly sets: readonly SolarCrossingEvent[];
  /** Ordered upper transits (solar noons) inside `[startUtc, endUtc)`. */
  readonly solarNoons: readonly SolarTransitEvent[];
  /** Ordered lower transits (solar nadirs) inside `[startUtc, endUtc)`. */
  readonly solarNadirs: readonly SolarTransitEvent[];
  /** Contiguous daylight intervals inside `[startUtc, endUtc)` where the Sun is above the threshold. */
  readonly daylightIntervals: readonly TimeWindow[];
  /** Total duration in seconds inside `[startUtc, endUtc)` where the Sun is above the threshold. */
  readonly daylightSeconds: number;
  readonly metadata: SolarMetadata;
}

export type SunEventsResult = SunEventsSuccess | SolarErrorResult;

/**
 * Custom twilight altitude threshold definition.
 */
export interface CustomTwilightThreshold {
  readonly name: string;
  readonly thresholdDeg: number;
  readonly altitudeMode?: "geometric" | "apparent";
  /** Optional upper altitude bound in degrees for `bandIntervals` calculation. */
  readonly upperThresholdDeg?: number;
}

/**
 * Options for `twilight`.
 */
export interface TwilightOptions extends SolarComputationOptions {
  /** Optional custom twilight thresholds computed alongside civil, nautical, and astronomical twilight. */
  readonly customThresholds?: readonly CustomTwilightThreshold[];
  /**
   * Whether to apply horizon elevation dip to twilight thresholds.
   * Default `false` (standard USNO/IAU twilight is defined relative to the mathematical horizon).
   */
  readonly includeElevationDip?: boolean;
}

/**
 * Result for a single twilight threshold band.
 */
export interface TwilightBandResult {
  readonly name: string;
  readonly thresholdDeg: number;
  readonly altitudeMode: "geometric" | "apparent";
  readonly status: SolarCrossingStatus;
  /** Ordered upward crossings (morning dawn) through `thresholdDeg` inside `[startUtc, endUtc)`. */
  readonly dawns: readonly SolarCrossingEvent[];
  /** Ordered downward crossings (evening dusk) through `thresholdDeg` inside `[startUtc, endUtc)`. */
  readonly dusks: readonly SolarCrossingEvent[];
  /** Contiguous intervals inside `[startUtc, endUtc)` where solar altitude is >= `thresholdDeg`. */
  readonly aboveIntervals: readonly TimeWindow[];
  /** Total seconds inside `[startUtc, endUtc)` where solar altitude is >= `thresholdDeg`. */
  readonly aboveSeconds: number;
  /**
   * Contiguous intervals inside `[startUtc, endUtc)` strictly within this twilight band
   * (civil: `[-6 deg, sunrise)`, nautical: `[-12 deg, -6 deg)`, astronomical: `[-18 deg, -12 deg)`).
   */
  readonly bandIntervals: readonly TimeWindow[];
  /** Total seconds spent inside this twilight band during `[startUtc, endUtc)`. */
  readonly bandSeconds: number;
}

/**
 * Successful output of `twilight`.
 */
export interface TwilightSuccess {
  readonly ok: true;
  readonly interval: ResolvedInterval;
  readonly civil: TwilightBandResult;
  readonly nautical: TwilightBandResult;
  readonly astronomical: TwilightBandResult;
  readonly custom: readonly TwilightBandResult[];
  readonly metadata: SolarMetadata;
}

export type TwilightResult = TwilightSuccess | SolarErrorResult;

/**
 * Named preset identifiers accepted by `lightWindows`.
 */
export type LightWindowPresetName = "golden_hour" | "blue_hour";

/**
 * Clockwise azimuth sector constraint in degrees.
 * When `startDeg > endDeg` (for example `{ startDeg: 350, endDeg: 10 }`), the sector wraps across 0 deg North.
 */
export interface AzimuthRange {
  readonly startDeg: number;
  readonly endDeg: number;
}

/**
 * Query object for `lightWindows`.
 */
export interface LightWindowQuery {
  /** Optional named preset providing default altitude bounds (`"golden_hour"` or `"blue_hour"`). */
  readonly preset?: LightWindowPresetName;
  /** Minimum altitude bound in degrees [-90, 90]. */
  readonly minAltitudeDeg?: number;
  /** Maximum altitude bound in degrees [-90, 90]. */
  readonly maxAltitudeDeg?: number;
  /** Optional clockwise azimuth sector filter (supports wrap-around across 0 deg North). */
  readonly azimuthRange?: AzimuthRange;
  /** Minimum contiguous duration in seconds required for a window to be returned. Default 0. */
  readonly minDurationSeconds?: number;
  /** Whether altitude bounds apply to `"apparent"` (default) or `"geometric"` altitude. */
  readonly altitudeMode?: "apparent" | "geometric";
}

/**
 * Query argument accepted by `lightWindows`: either a preset name string or an explicit query object.
 */
export type LightWindowQueryInput = LightWindowPresetName | LightWindowQuery;

/**
 * Resolved query parameters echoed in `LightWindowsSuccess`.
 */
export interface ResolvedLightWindowQuery {
  readonly name: string;
  readonly minAltitudeDeg: number;
  readonly maxAltitudeDeg: number;
  readonly azimuthRange: AzimuthRange | null;
  readonly minDurationSeconds: number;
  readonly altitudeMode: "apparent" | "geometric";
}

/**
 * A single contiguous light window satisfying all altitude, azimuth, and duration constraints.
 */
export interface LightWindow extends TimeWindow {
  readonly startAltitudeDeg: number;
  readonly endAltitudeDeg: number;
  readonly minAltitudeDeg: number;
  readonly maxAltitudeDeg: number;
  readonly startAzimuthDeg: number | null;
  readonly endAzimuthDeg: number | null;
}

/**
 * Successful output of `lightWindows`.
 */
export interface LightWindowsSuccess {
  readonly ok: true;
  readonly interval: ResolvedInterval;
  readonly query: ResolvedLightWindowQuery;
  readonly windows: readonly LightWindow[];
  readonly totalDurationSeconds: number;
  readonly metadata: SolarMetadata;
}

export type LightWindowsResult = LightWindowsSuccess | SolarErrorResult;
