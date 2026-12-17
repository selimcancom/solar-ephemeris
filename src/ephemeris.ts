import {
  degToRad,
  eclipticToEquatorial,
  equatorialToHorizontal,
  gmstIau2006Deg,
  localSiderealTimeDeg,
  meanObliquityIau2006Deg,
  normalizeDegrees,
  normalizeSignedDegrees,
  radToDeg,
} from "@selimcan/sky-geometry";
import {
  AU_KM,
  CLEAR_SKY_MODEL_DISCLAIMER,
  LIGHT_TIME_DAYS_PER_AU,
  SOLAR_RADIUS_KM,
  WGS84_EQUATORIAL_RADIUS_KM,
  WGS84_FLATTENING,
  ZENITH_TOLERANCE_DEG,
} from "./constants.js";
import { evaluateNutationIers2010 } from "./nutation.js";
import {
  errorResult,
  resolveInstant,
  validateObserver,
  validateRefraction,
  type ValidatedObserver,
  type ValidatedRefraction,
} from "./time-and-validation.js";
import type {
  GeocentricSolarState,
  InstantInput,
  SolarComputationOptions,
  SolarErrorResult,
  SolarMetadata,
  SolarObserver,
  SolarStateProvider,
  SolarStateProviderContext,
  SunPositionResult,
} from "./types.js";
import { evaluateVsop87dEarth } from "./vsop87d-earth.js";

const J2000_JD = 2451545.0;
const DAYS_PER_JULIAN_CENTURY = 36525.0;
const DAYS_PER_JULIAN_MILLENNIUM = 365250.0;

export const BUILTIN_EPHEMERIS_MODEL =
  "VSOP87D-Earth-truncated (216 terms, light-time aberrated, FK5-aligned)";
export const CUSTOM_EPHEMERIS_MODEL = "custom_solar_state_provider";
export const BUILTIN_NUTATION_MODEL =
  "IERS Conventions 2010 IAU 2000_R06 lunisolar (47 terms) + IAU 2006 mean obliquity";
export const COORDINATE_FRAME_DESCRIPTION =
  "Geocentric apparent equinox-of-date (RA, Dec, ecliptic longitude); WGS-84 topocentric horizontal (altitude, azimuth clockwise from true North)";

export interface EvaluatedSolarState {
  readonly geometricAltitudeDeg: number;
  readonly apparentAltitudeDeg: number;
  readonly refractionDeg: number;
  readonly azimuthDeg: number | null;
  readonly rightAscensionDeg: number;
  readonly declinationDeg: number;
  readonly apparentEclipticLongitudeDeg: number;
  readonly distanceAu: number;
  readonly angularSemidiameterDeg: number;
  readonly hourAngleDeg: number;
  readonly equationOfTimeSeconds: number;
}

interface NormalizedGeocentricState {
  readonly rightAscensionDeg: number;
  readonly declinationDeg: number;
  readonly apparentEclipticLongitudeDeg: number;
  readonly distanceAu: number;
  readonly nutationLongitudeDeg: number;
  readonly trueObliquityDeg: number;
  readonly omegaRad: number;
  readonly meanLongitudeDeg: number;
}

function cleanZero(value: number): number {
  return value === 0 ? 0 : value;
}

/**
 * Sun geometric mean longitude referred to the mean equinox of date in degrees [0, 360)
 * (Meeus, Astronomical Algorithms, 2nd ed., Eq. 28.2 / Simon et al. 1994).
 */
export function meanSolarLongitudeDeg(jdTdb: number): number {
  const tau = (jdTdb - J2000_JD) / DAYS_PER_JULIAN_MILLENNIUM;
  const deg =
    280.4664567 +
    tau *
      (360007.6982779 +
        tau * (0.03032028 + tau * (1 / 49931 + tau * (-1 / 15300 + tau * (-1 / 2000000)))));
  return normalizeDegrees(deg);
}

/**
 * Evaluates the built-in clean-room geocentric apparent solar state using
 * VSOP87D Earth (light-time aberrated), FK5 alignment, IERS 2010 nutation,
 * and IAU 2006 mean obliquity.
 */
function evaluateBuiltInGeocentricState(
  context: SolarStateProviderContext,
): NormalizedGeocentricState {
  const { jdTt, jdTdb } = context;

  // Step 1: Heliocentric Earth distance for light-time delay
  const earthAtEpoch = evaluateVsop87dEarth(jdTdb);
  const lightTimeDays = earthAtEpoch.radiusAu * LIGHT_TIME_DAYS_PER_AU;

  // Step 2: Light-time + annual stellar aberration via retarded epoch (t - R/c)
  const earthRetarded = evaluateVsop87dEarth(jdTdb - lightTimeDays);
  const lonDynDeg = normalizeDegrees(radToDeg(earthRetarded.lonRad) + 180);
  const latDynDeg = -radToDeg(earthRetarded.latRad);
  const distanceAu = earthRetarded.radiusAu;

  // Step 3: Dynamical ecliptic to FK5 alignment (Meeus Ch. 32, Eq. 32.3)
  const T = (jdTdb - J2000_JD) / DAYS_PER_JULIAN_CENTURY;
  const lambdaPrimeRad = degToRad(lonDynDeg - 1.397 * T - 0.00031 * T * T);
  const lonFk5Deg = lonDynDeg - 0.09033 / 3600;
  const latFk5Deg =
    latDynDeg + (0.03916 / 3600) * (Math.cos(lambdaPrimeRad) - Math.sin(lambdaPrimeRad));

  // Step 4: IERS 2010 nutation and IAU 2006 mean obliquity
  const nut = evaluateNutationIers2010(jdTdb);
  const meanOblDeg = meanObliquityIau2006Deg(jdTt);
  const trueObliquityDeg = meanOblDeg + nut.deltaEpsDeg;
  const apparentEclipticLongitudeDeg = normalizeDegrees(lonFk5Deg + nut.deltaPsiDeg);

  // Step 5: Apparent geocentric equatorial coordinates of date
  const eq = eclipticToEquatorial(
    { lonDeg: apparentEclipticLongitudeDeg, latDeg: latFk5Deg },
    trueObliquityDeg,
  );

  return {
    rightAscensionDeg: eq.raDeg ?? 0,
    declinationDeg: eq.decDeg,
    apparentEclipticLongitudeDeg,
    distanceAu,
    nutationLongitudeDeg: nut.deltaPsiDeg,
    trueObliquityDeg,
    omegaRad: nut.omegaRad,
    meanLongitudeDeg: meanSolarLongitudeDeg(jdTdb),
  };
}

function validateAndNormalizeCustomState(
  raw: GeocentricSolarState,
  context: SolarStateProviderContext,
): { readonly ok: true; readonly value: NormalizedGeocentricState } | SolarErrorResult {
  if (typeof raw !== "object" || raw === null) {
    return errorResult("invalid_solar_state", "Custom solarStateProvider must return an object.");
  }

  if (typeof raw.rightAscensionDeg !== "number" || !Number.isFinite(raw.rightAscensionDeg)) {
    return errorResult(
      "invalid_solar_state",
      `Custom solarStateProvider returned non-finite rightAscensionDeg: ${String(raw.rightAscensionDeg)}.`,
    );
  }

  if (
    typeof raw.declinationDeg !== "number" ||
    !Number.isFinite(raw.declinationDeg) ||
    raw.declinationDeg < -90 ||
    raw.declinationDeg > 90
  ) {
    return errorResult(
      "invalid_solar_state",
      `Custom solarStateProvider returned invalid declinationDeg: ${String(raw.declinationDeg)}.`,
    );
  }

  if (
    typeof raw.apparentEclipticLongitudeDeg !== "number" ||
    !Number.isFinite(raw.apparentEclipticLongitudeDeg)
  ) {
    return errorResult(
      "invalid_solar_state",
      `Custom solarStateProvider returned non-finite apparentEclipticLongitudeDeg: ${String(raw.apparentEclipticLongitudeDeg)}.`,
    );
  }

  if (typeof raw.distanceAu !== "number" || !Number.isFinite(raw.distanceAu) || raw.distanceAu <= 0) {
    return errorResult(
      "invalid_solar_state",
      `Custom solarStateProvider returned invalid distanceAu (must be finite and > 0): ${String(raw.distanceAu)}.`,
    );
  }

  if (
    raw.apparentEclipticLatitudeDeg !== undefined &&
    (typeof raw.apparentEclipticLatitudeDeg !== "number" ||
      !Number.isFinite(raw.apparentEclipticLatitudeDeg) ||
      raw.apparentEclipticLatitudeDeg < -90 ||
      raw.apparentEclipticLatitudeDeg > 90)
  ) {
    return errorResult(
      "invalid_solar_state",
      `Custom solarStateProvider returned invalid apparentEclipticLatitudeDeg: ${String(raw.apparentEclipticLatitudeDeg)}.`,
    );
  }

  if (
    raw.nutationLongitudeDeg !== undefined &&
    (typeof raw.nutationLongitudeDeg !== "number" || !Number.isFinite(raw.nutationLongitudeDeg))
  ) {
    return errorResult(
      "invalid_solar_state",
      `Custom solarStateProvider returned non-finite nutationLongitudeDeg: ${String(raw.nutationLongitudeDeg)}.`,
    );
  }

  if (
    raw.trueObliquityDeg !== undefined &&
    (typeof raw.trueObliquityDeg !== "number" ||
      !Number.isFinite(raw.trueObliquityDeg) ||
      raw.trueObliquityDeg <= 0 ||
      raw.trueObliquityDeg >= 90)
  ) {
    return errorResult(
      "invalid_solar_state",
      `Custom solarStateProvider returned invalid trueObliquityDeg: ${String(raw.trueObliquityDeg)}.`,
    );
  }

  if (
    raw.meanLongitudeDeg !== undefined &&
    (typeof raw.meanLongitudeDeg !== "number" || !Number.isFinite(raw.meanLongitudeDeg))
  ) {
    return errorResult(
      "invalid_solar_state",
      `Custom solarStateProvider returned non-finite meanLongitudeDeg: ${String(raw.meanLongitudeDeg)}.`,
    );
  }

  const nut = evaluateNutationIers2010(context.jdTdb);
  const trueObliquityDeg =
    raw.trueObliquityDeg ?? meanObliquityIau2006Deg(context.jdTt) + nut.deltaEpsDeg;

  return {
    ok: true,
    value: {
      rightAscensionDeg: normalizeDegrees(raw.rightAscensionDeg),
      declinationDeg: raw.declinationDeg,
      apparentEclipticLongitudeDeg: normalizeDegrees(raw.apparentEclipticLongitudeDeg),
      distanceAu: raw.distanceAu,
      nutationLongitudeDeg: raw.nutationLongitudeDeg ?? nut.deltaPsiDeg,
      trueObliquityDeg,
      omegaRad: nut.omegaRad,
      meanLongitudeDeg:
        raw.meanLongitudeDeg !== undefined
          ? normalizeDegrees(raw.meanLongitudeDeg)
          : meanSolarLongitudeDeg(context.jdTdb),
    },
  };
}

/**
 * Evaluates full geocentric and topocentric solar coordinates at given time-scale values.
 */
export function evaluateTopocentricSun(
  context: SolarStateProviderContext,
  jdUt1: number,
  observer: ValidatedObserver,
  refraction: ValidatedRefraction,
  solarStateProvider?: SolarStateProvider,
): { readonly ok: true; readonly value: EvaluatedSolarState } | SolarErrorResult {
  let geo: NormalizedGeocentricState;

  if (solarStateProvider !== undefined) {
    let raw: GeocentricSolarState;
    try {
      raw = solarStateProvider(context);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return errorResult("invalid_solar_state", `Custom solarStateProvider threw an error: ${detail}`);
    }
    const validated = validateAndNormalizeCustomState(raw, context);
    if (!validated.ok) {
      return validated;
    }
    geo = validated.value;
  } else {
    geo = evaluateBuiltInGeocentricState(context);
  }

  // Apparent angular semidiameter from physical solar radius and Earth-Sun distance
  const distanceKm = geo.distanceAu * AU_KM;
  const angularSemidiameterDeg = radToDeg(Math.asin(Math.min(1, SOLAR_RADIUS_KM / distanceKm)));

  // Equation of time in seconds (Meeus Ch. 28, Eq. 28.3)
  const cosEps = Math.cos(degToRad(geo.trueObliquityDeg));
  const eotDeg = normalizeSignedDegrees(
    geo.meanLongitudeDeg - 0.0057183 - geo.rightAscensionDeg + geo.nutationLongitudeDeg * cosEps,
  );
  const equationOfTimeSeconds = cleanZero(eotDeg * 240);

  // Greenwich Apparent Sidereal Time (IAU 2006 GMST + equation of the equinoxes)
  const gmstDeg = gmstIau2006Deg(jdUt1, context.jdTt);
  const eqEquinoxesDeg =
    geo.nutationLongitudeDeg * cosEps +
    (0.00264 * Math.sin(geo.omegaRad) + 0.000063 * Math.sin(2 * geo.omegaRad)) / 3600;
  const gastDeg = normalizeDegrees(gmstDeg + eqEquinoxesDeg);
  const lastDeg = localSiderealTimeDeg(gastDeg, observer.longitudeDeg);

  // WGS-84 topocentric diurnal parallax (Meeus Ch. 11 & Ch. 40)
  const phiRad = degToRad(observer.latitudeDeg);
  const bOverA = 1 - WGS84_FLATTENING;
  const uRad = Math.atan(bOverA * Math.tan(phiRad));
  const hOverA = observer.elevationMeters / (WGS84_EQUATORIAL_RADIUS_KM * 1000);
  const rhoSinPhiPrime = bOverA * Math.sin(uRad) + hOverA * Math.sin(phiRad);
  const rhoCosPhiPrime = Math.cos(uRad) + hOverA * Math.cos(phiRad);

  const sinPi = Math.min(0.999999, WGS84_EQUATORIAL_RADIUS_KM / distanceKm);
  const decRad = degToRad(geo.declinationDeg);
  const hGeoRad = degToRad(normalizeSignedDegrees(lastDeg - geo.rightAscensionDeg));
  const denom = Math.cos(decRad) - rhoCosPhiPrime * sinPi * Math.cos(hGeoRad);
  const deltaRaRad = Math.atan2(-rhoCosPhiPrime * sinPi * Math.sin(hGeoRad), denom);
  const raTopoDeg = normalizeDegrees(geo.rightAscensionDeg + radToDeg(deltaRaRad));
  const decTopoDeg = radToDeg(
    Math.atan2(
      (Math.sin(decRad) - rhoSinPhiPrime * sinPi) * Math.cos(deltaRaRad),
      denom,
    ),
  );

  // Local horizontal coordinates and atmospheric refraction via @selimcan/sky-geometry
  const horizontal = equatorialToHorizontal(
    { raDeg: raTopoDeg, decDeg: decTopoDeg },
    {
      latitudeDeg: observer.latitudeDeg,
      longitudeDeg: observer.longitudeDeg,
      localSiderealTimeDeg: lastDeg,
      refraction: {
        model: refraction.model,
        pressureHpa: refraction.pressureHpa,
        temperatureC: refraction.temperatureC,
      },
    },
  );

  const atZenithOrNadir =
    Math.abs(horizontal.altitudeDeg) >= 90 - ZENITH_TOLERANCE_DEG ||
    Math.abs(horizontal.apparentAltitudeDeg) >= 90 - ZENITH_TOLERANCE_DEG;
  const azimuthDeg =
    atZenithOrNadir || horizontal.azimuthDeg === null ? null : cleanZero(horizontal.azimuthDeg);

  return {
    ok: true,
    value: {
      geometricAltitudeDeg: cleanZero(horizontal.altitudeDeg),
      apparentAltitudeDeg: cleanZero(horizontal.apparentAltitudeDeg),
      refractionDeg: cleanZero(horizontal.refractionDeg),
      azimuthDeg,
      rightAscensionDeg: cleanZero(geo.rightAscensionDeg),
      declinationDeg: cleanZero(geo.declinationDeg),
      apparentEclipticLongitudeDeg: cleanZero(geo.apparentEclipticLongitudeDeg),
      distanceAu: geo.distanceAu,
      angularSemidiameterDeg,
      hourAngleDeg: cleanZero(horizontal.hourAngleDeg),
      equationOfTimeSeconds,
    },
  };
}

export function buildSolarMetadata(params: {
  readonly customProvider: boolean;
  readonly ut1PolicyLabel: string;
  readonly refractionModel: SolarMetadata["refractionModel"];
  readonly pressureHpa: number;
  readonly temperatureC: number;
  readonly elevationMeters: number;
  readonly includeElevationDip: boolean;
  readonly elevationDipDeg: number;
  readonly semidiameterModel: SolarMetadata["semidiameterModel"];
  readonly effectiveThresholdDeg: number | null;
  readonly warnings: SolarMetadata["warnings"];
}): SolarMetadata {
  return {
    ephemerisModel: params.customProvider ? CUSTOM_EPHEMERIS_MODEL : BUILTIN_EPHEMERIS_MODEL,
    nutationModel: BUILTIN_NUTATION_MODEL,
    siderealTimeModel: params.ut1PolicyLabel,
    coordinateFrame: COORDINATE_FRAME_DESCRIPTION,
    refractionModel: params.refractionModel,
    pressureHpa: params.pressureHpa,
    temperatureC: params.temperatureC,
    elevationMeters: params.elevationMeters,
    includeElevationDip: params.includeElevationDip,
    elevationDipDeg: cleanZero(params.elevationDipDeg),
    semidiameterModel: params.semidiameterModel,
    effectiveThresholdDeg:
      params.effectiveThresholdDeg === null ? null : cleanZero(params.effectiveThresholdDeg),
    warnings: params.warnings,
    disclaimer: CLEAR_SKY_MODEL_DISCLAIMER,
  };
}

/**
 * Computes the apparent and geometric solar position for an observer at a given UTC instant.
 *
 * Returns geocentric apparent equatorial/ecliptic coordinates, Earth-Sun distance,
 * dynamic angular semidiameter, equation of time, and WGS-84 topocentric horizontal
 * coordinates (with `azimuthDeg: null` at zenith or nadir within `1e-11` deg).
 */
export function sunPosition(
  instant: InstantInput,
  observer: SolarObserver,
  options?: SolarComputationOptions,
): SunPositionResult {
  const obsRes = validateObserver(observer);
  if (!obsRes.ok) {
    return obsRes;
  }

  const refrRes = validateRefraction(options?.refraction);
  if (!refrRes.ok) {
    return refrRes;
  }

  const instRes = resolveInstant(instant, options);
  if (!instRes.ok) {
    return instRes;
  }

  const inst = instRes.value;
  const evalRes = evaluateTopocentricSun(
    {
      jdTt: inst.jdTt,
      twoPartTt: inst.twoPartTt,
      jdTdb: inst.jdTdb,
      twoPartTdb: inst.twoPartTdb,
    },
    inst.jdUt1,
    obsRes.value,
    refrRes.value,
    options?.solarStateProvider,
  );

  if (!evalRes.ok) {
    return evalRes;
  }

  const state = evalRes.value;
  const metadata = buildSolarMetadata({
    customProvider: options?.solarStateProvider !== undefined,
    ut1PolicyLabel: inst.ut1PolicyLabel,
    refractionModel: refrRes.value.model,
    pressureHpa: refrRes.value.pressureHpa,
    temperatureC: refrRes.value.temperatureC,
    elevationMeters: obsRes.value.elevationMeters,
    includeElevationDip: false,
    elevationDipDeg: 0,
    semidiameterModel: "dynamic_asin",
    effectiveThresholdDeg: null,
    warnings: inst.warnings,
  });

  return {
    ok: true,
    utcIso: inst.utcIso,
    geometricAltitudeDeg: state.geometricAltitudeDeg,
    apparentAltitudeDeg: state.apparentAltitudeDeg,
    refractionDeg: state.refractionDeg,
    azimuthDeg: state.azimuthDeg,
    rightAscensionDeg: state.rightAscensionDeg,
    declinationDeg: state.declinationDeg,
    apparentEclipticLongitudeDeg: state.apparentEclipticLongitudeDeg,
    distanceAu: state.distanceAu,
    angularSemidiameterDeg: state.angularSemidiameterDeg,
    hourAngleDeg: state.hourAngleDeg,
    equationOfTimeSeconds: state.equationOfTimeSeconds,
    metadata,
  };
}
