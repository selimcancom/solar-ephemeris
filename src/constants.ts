/**
 * Standard solar altitude thresholds and named light-window presets.
 * All angular thresholds are explicitly in degrees.
 */

/** Exact IAU 2012 Resolution B2 astronomical unit in kilometers. */
export const AU_KM = 149_597_870.7;

/** Exact IAU 2015 Resolution B3 nominal solar equatorial radius in kilometers. */
export const SOLAR_RADIUS_KM = 695_700;

/** Speed of light in km/s (exact SI definition). */
export const SPEED_OF_LIGHT_KM_PER_S = 299_792.458;

/** Light travel time per astronomical unit in Julian days (AU_KM / c / 86400). */
export const LIGHT_TIME_DAYS_PER_AU = AU_KM / SPEED_OF_LIGHT_KM_PER_S / 86_400;

/** WGS-84 Earth equatorial radius in kilometers. */
export const WGS84_EQUATORIAL_RADIUS_KM = 6_378.137;

/** WGS-84 Earth flattening factor (1 / 298.257223563). */
export const WGS84_FLATTENING = 1 / 298.257223563;

/** Standard Almanac mean solar semidiameter at 1 AU in degrees (16 arcminutes). */
export const STANDARD_SOLAR_SEMIDIAMETER_DEG = 16 / 60;

/** Standard Almanac sea-level horizon atmospheric refraction in degrees (34 arcminutes). */
export const STANDARD_HORIZON_REFRACTION_DEG = 34 / 60;

/** Zenith / nadir azimuth singularity tolerance in degrees matching `@selimcan/sky-geometry`. */
export const ZENITH_TOLERANCE_DEG = 1e-11;

/** Maximum allowed interval span in days for event scanning (10 years). */
export const MAX_INTERVAL_DAYS = 3660;

/** Maximum allowed interval span in seconds. */
export const MAX_INTERVAL_SECONDS = MAX_INTERVAL_DAYS * 86_400;

/** Explicit physical scope disclaimer included in every result metadata object. */
export const CLEAR_SKY_MODEL_DISCLAIMER =
  "Clear-sky astronomical horizon model only; does not model cloud cover, local terrain or building obstructions, atmospheric aerosols, or photovoltaic energy yield.";

/**
 * Standard geometric altitude thresholds (in degrees) of the solar center for
 * sunrise/sunset and civil, nautical, and astronomical twilight.
 */
export const SOLAR_THRESHOLDS = {
  /** Standard sea-level apparent upper-limb sunrise/sunset (-50 arcmin = -34' refraction - 16' semidiameter). */
  sunriseUpperLimbDeg: -50 / 60,
  /** Geometric center of the solar disk on the mathematical horizon (0 deg). */
  geometricCenterDeg: 0,
  /** Civil twilight limit (geometric solar center at -6 deg). */
  civilTwilightDeg: -6,
  /** Nautical twilight limit (geometric solar center at -12 deg). */
  nauticalTwilightDeg: -12,
  /** Astronomical twilight limit (geometric solar center at -18 deg). */
  astronomicalTwilightDeg: -18,
} as const;

/**
 * Named default altitude bounds for golden hour light windows (apparent altitude in degrees).
 * Explicitly named so callers can inspect or override minAltitudeDeg and maxAltitudeDeg.
 */
export const GOLDEN_HOUR_DEFAULT = {
  name: "golden_hour",
  minAltitudeDeg: -4,
  maxAltitudeDeg: 6,
} as const;

/**
 * Named default altitude bounds for blue hour light windows (apparent altitude in degrees).
 * Explicitly named so callers can inspect or override minAltitudeDeg and maxAltitudeDeg.
 */
export const BLUE_HOUR_DEFAULT = {
  name: "blue_hour",
  minAltitudeDeg: -6,
  maxAltitudeDeg: -4,
} as const;

/**
 * Computes the standard horizon dip in degrees for an observer at `elevationMeters`
 * above sea level: `-1.76 / 60 * sqrt(max(0, elevationMeters))`.
 */
export function computeElevationDipDeg(elevationMeters: number): number {
  const clamped = Math.max(0, elevationMeters);
  if (clamped === 0) {
    return 0;
  }
  return -(1.76 / 60) * Math.sqrt(clamped);
}
