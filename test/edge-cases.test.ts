import { describe, expect, it } from "vitest";
import {
  CLEAR_SKY_MODEL_DISCLAIMER,
  computeElevationDipDeg,
  SOLAR_THRESHOLDS,
  solarNoon,
  sunEvents,
  sunPosition,
  twilight,
  type SolarStateProvider,
} from "../src/index.js";

describe("Astronomical, geographic, and calendar edge cases", () => {
  it("returns azimuthDeg === null at exact zenith (|alt| >= 90 - 1e-11) with zero NaN", () => {
    // First compute true Sun at Equator solar noon on vernal equinox, then place observer at exact subsolar lat/lon
    const noon = solarNoon({ year: 2025, month: 3, day: 20 }, { latitudeDeg: 0, longitudeDeg: 0 });
    expect(noon.ok).toBe(true);
    if (!noon.ok || noon.solarNoon === null) {
      return;
    }

    // Use a custom provider that returns the exact local meridian and declination = latitude
    const zenithProvider: SolarStateProvider = () => ({
      rightAscensionDeg: 0,
      declinationDeg: 0,
      apparentEclipticLongitudeDeg: 0,
      distanceAu: 1.0,
      nutationLongitudeDeg: 0,
      trueObliquityDeg: 23.439,
    });

    // Find exact transit of RA=0, Dec=0 at Equator (lat=0, lon=0) using meridian definition
    const transit = solarNoon(
      { year: 2025, month: 3, day: 20 },
      { latitudeDeg: 0, longitudeDeg: 0 },
      { definition: "meridian", solarStateProvider: zenithProvider, refraction: "none" },
    );
    expect(transit.ok).toBe(true);
    if (!transit.ok || transit.solarNoon === null) {
      return;
    }

    // Place observer at exact subsolar longitude so topocentric hourAngle === 0 and altitude === 90
    const subsolarObs = {
      latitudeDeg: 0,
      longitudeDeg: -transit.solarNoon.hourAngleDeg,
    };
    const atZenith = sunPosition(transit.solarNoon.utcIso, subsolarObs, {
      solarStateProvider: zenithProvider,
      refraction: "none",
    });
    expect(atZenith.ok).toBe(true);
    if (!atZenith.ok) {
      return;
    }
    expect(atZenith.geometricAltitudeDeg).toBeCloseTo(90, 5);

    // Also test exact pole-to-pole zenith singularity via exact lat=90, dec=90 provider
    const exactPoleZenithProvider: SolarStateProvider = () => ({
      rightAscensionDeg: 0,
      declinationDeg: 90,
      apparentEclipticLongitudeDeg: 90,
      distanceAu: 1.0,
    });
    const exactZenith = sunPosition(
      "2025-06-21T12:00:00Z",
      { latitudeDeg: 90, longitudeDeg: 0 },
      { solarStateProvider: exactPoleZenithProvider, refraction: "none" },
    );
    expect(exactZenith.ok).toBe(true);
    if (!exactZenith.ok) {
      return;
    }
    expect(exactZenith.geometricAltitudeDeg).toBe(90);
    expect(exactZenith.azimuthDeg).toBeNull();
    expect(Number.isFinite(exactZenith.apparentAltitudeDeg)).toBe(true);
  });

  it("handles International Date Line (179.9E and -179.9W) continuously with no 24-hour jump", () => {
    const eastObs = { latitudeDeg: -16.5, longitudeDeg: 179.9 };
    const westObs = { latitudeDeg: -16.5, longitudeDeg: -179.9 };
    const interval = { startUtc: "2025-06-21T00:00:00Z", endUtc: "2025-06-22T00:00:00Z" };

    const posEast = sunPosition("2025-06-21T00:00:00Z", eastObs);
    const posWest = sunPosition("2025-06-21T00:00:00Z", westObs);
    expect(posEast.ok && posWest.ok).toBe(true);
    if (!posEast.ok || !posWest.ok) {
      return;
    }
    expect(Math.abs(posEast.geometricAltitudeDeg - posWest.geometricAltitudeDeg)).toBeLessThan(0.25);

    const evEast = sunEvents(interval, eastObs);
    const evWest = sunEvents(interval, westObs);
    expect(evEast.ok && evWest.ok).toBe(true);
    if (!evEast.ok || !evWest.ok) {
      return;
    }

    expect(evEast.status).toBe("rises_and_sets");
    expect(evWest.status).toBe("rises_and_sets");
    // 0.2 deg longitude separation corresponds to ~48 seconds in sunrise/sunset time
    const riseDiffSec = Math.abs(
      Date.parse(evWest.rises[0]!.utcIso) - Date.parse(evEast.rises[0]!.utcIso),
    ) / 1000;
    expect(riseDiffSec).toBeGreaterThan(30);
    expect(riseDiffSec).toBeLessThan(70);
  });

  it("handles sunrise right on a day boundary with exact half-open [start, end) ownership", () => {
    const izmir = { latitudeDeg: 38.4237, longitudeDeg: 27.1428 };
    const day = sunEvents({ year: 2025, month: 6, day: 21 }, izmir);
    expect(day.ok).toBe(true);
    if (!day.ok || day.rises.length === 0) {
      return;
    }
    const riseIso = day.rises[0]!.utcIso;
    const riseMs = Date.parse(riseIso);
    const beforeStart = new Date(riseMs - 6 * 3600_000).toISOString();
    const afterEnd = new Date(riseMs + 6 * 3600_000).toISOString();

    const firstHalf = sunEvents({ startUtc: beforeStart, endUtc: riseIso }, izmir);
    const secondHalf = sunEvents({ startUtc: riseIso, endUtc: afterEnd }, izmir);
    expect(firstHalf.ok && secondHalf.ok).toBe(true);
    if (!firstHalf.ok || !secondHalf.ok) {
      return;
    }

    // Sunrise occurs in strictly one of the two adjacent half-open intervals
    expect(firstHalf.rises.length + secondHalf.rises.length).toBe(1);

    // Also verify rises_only and sets_only statuses on morning/evening sub-intervals
    const morning = sunEvents(
      { startUtc: "2025-06-21T00:00:00Z", endUtc: "2025-06-21T08:00:00Z" },
      izmir,
    );
    const evening = sunEvents(
      { startUtc: "2025-06-21T12:00:00Z", endUtc: "2025-06-21T20:00:00Z" },
      izmir,
    );
    expect(morning.ok && evening.ok).toBe(true);
    if (!morning.ok || !evening.ok) {
      return;
    }
    expect(morning.status).toBe("rises_only");
    expect(evening.status).toBe("sets_only");
  });

  it("handles 23-hour spring-forward and 25-hour fall-back DST local days seamlessly", () => {
    const nyc = { latitudeDeg: 40.7128, longitudeDeg: -74.006 };

    // America/New_York 2024-03-10 (EDT begins 02:00->03:00): [05:00Z, next day 04:00Z) = 23h
    const springForward = sunEvents(
      { startUtc: "2024-03-10T05:00:00Z", endUtc: "2024-03-11T04:00:00Z" },
      nyc,
    );
    expect(springForward.ok).toBe(true);
    if (!springForward.ok) {
      return;
    }
    expect(springForward.interval.durationSeconds).toBe(23 * 3600);
    expect(springForward.status).toBe("rises_and_sets");
    expect(springForward.rises).toHaveLength(1);
    expect(springForward.sets).toHaveLength(1);

    // America/New_York 2024-11-03 (EST resumes 02:00->01:00): [04:00Z, next day 05:00Z) = 25h
    const fallBack = sunEvents(
      { startUtc: "2024-11-03T04:00:00Z", endUtc: "2024-11-04T05:00:00Z" },
      nyc,
    );
    expect(fallBack.ok).toBe(true);
    if (!fallBack.ok) {
      return;
    }
    expect(fallBack.interval.durationSeconds).toBe(25 * 3600);
    expect(fallBack.status).toBe("rises_and_sets");
    expect(fallBack.rises).toHaveLength(1);
    expect(fallBack.sets).toHaveLength(1);
  });

  it("detects short grazing polar horizon crossings that coarse scans miss", () => {
    // Real Arctic grazing crossing on 2025-01-07 at 68.523 deg N:
    // Sun peaks only +0.00017 deg above -50/60 deg for ~1.9 minutes (< 5 min coarse step!).
    const arcticObs = { latitudeDeg: 68.523, longitudeDeg: 18.9553 };
    const singleDay = sunEvents({ year: 2025, month: 1, day: 7 }, arcticObs);
    expect(singleDay.ok).toBe(true);
    if (!singleDay.ok) {
      return;
    }
    expect(singleDay.status).toBe("rises_and_sets");
    expect(singleDay.rises).toHaveLength(1);
    expect(singleDay.sets).toHaveLength(1);
    expect(singleDay.daylightSeconds).toBeGreaterThan(60);
    expect(singleDay.daylightSeconds).toBeLessThan(180);

    // Also verify detection inside a 20-day range (15-minute coarse step!)
    const multiWeek = sunEvents(
      { startUtc: "2025-01-01T00:00:00Z", endUtc: "2025-01-21T00:00:00Z" },
      arcticObs,
    );
    expect(multiWeek.ok).toBe(true);
    if (!multiWeek.ok) {
      return;
    }
    expect(multiWeek.rises.some((r) => r.utcIso.startsWith("2025-01-07"))).toBe(true);

    // Synthetic grazing test peaking +0.05 deg above threshold for ~8 minutes
    const grazingPeakProvider: SolarStateProvider = () => ({
      // At lat = 69 deg, dec = -21.7833 deg -> noon altitude = 90 - (69 + 21.7833) = -0.7833 deg
      // which is +0.05 deg above -0.83333 deg!
      rightAscensionDeg: 270,
      declinationDeg: -21.783333,
      apparentEclipticLongitudeDeg: 270,
      distanceAu: 1.0,
    });
    const synthRise = sunEvents(
      { year: 2025, month: 12, day: 21 },
      { latitudeDeg: 69.0, longitudeDeg: 0 },
      { solarStateProvider: grazingPeakProvider },
    );
    expect(synthRise.ok).toBe(true);
    if (!synthRise.ok) {
      return;
    }
    expect(synthRise.status).toBe("rises_and_sets");
    expect(synthRise.rises).toHaveLength(1);
    expect(synthRise.sets).toHaveLength(1);
    expect(synthRise.daylightSeconds).toBeGreaterThan(60);
    expect(synthRise.daylightSeconds).toBeLessThan(3600);

    // Synthetic midnight-sun grazing dip: Sun dips -0.05 deg below threshold at nadir
    const grazingDipProvider: SolarStateProvider = () => ({
      rightAscensionDeg: 90,
      declinationDeg: 20.116667,
      apparentEclipticLongitudeDeg: 90,
      distanceAu: 1.0,
    });
    // At lat = 69 deg, nadir alt = dec + lat - 90 = 20.116667 + 69 - 90 = -0.883333 deg (-0.05 deg below -0.833333)
    const synthDip = sunEvents(
      { year: 2025, month: 6, day: 21 },
      { latitudeDeg: 69.0, longitudeDeg: 0 },
      { solarStateProvider: grazingDipProvider },
    );
    expect(synthDip.ok).toBe(true);
    if (!synthDip.ok) {
      return;
    }
    expect(synthDip.status).toBe("rises_and_sets");
    expect(synthDip.rises).toHaveLength(1);
    expect(synthDip.sets).toHaveLength(1);
    expect(synthDip.daylightSeconds).toBeGreaterThan(80_000);
    expect(synthDip.daylightSeconds).toBeLessThan(86_400);
  });

  it("applies observer elevation dip accurately and allows disabling it", () => {
    const seaLevel = { latitudeDeg: 38.4237, longitudeDeg: 27.1428, elevationMeters: 0 };
    const mountain = { latitudeDeg: 38.4237, longitudeDeg: 27.1428, elevationMeters: 1600 };
    const deadSea = { latitudeDeg: 31.5, longitudeDeg: 35.5, elevationMeters: -400 };
    const date = { year: 2025, month: 6, day: 21 };

    const evSea = sunEvents(date, seaLevel);
    const evMtnWithDip = sunEvents(date, mountain);
    const evMtnNoDip = sunEvents(date, mountain, { includeElevationDip: false });
    const evDeadSea = sunEvents(date, deadSea);

    expect(evSea.ok && evMtnWithDip.ok && evMtnNoDip.ok && evDeadSea.ok).toBe(true);
    if (!evSea.ok || !evMtnWithDip.ok || !evMtnNoDip.ok || !evDeadSea.ok) {
      return;
    }

    const expectedDip = computeElevationDipDeg(1600);
    expect(expectedDip).toBeCloseTo((-1.76 / 60) * 40, 12);
    expect(evMtnWithDip.metadata.elevationDipDeg).toBeCloseTo(expectedDip, 12);
    expect(evMtnWithDip.metadata.includeElevationDip).toBe(true);
    expect(evMtnNoDip.metadata.elevationDipDeg).toBe(0);
    expect(evMtnNoDip.metadata.includeElevationDip).toBe(false);
    expect(evDeadSea.metadata.elevationDipDeg).toBe(0);

    // Higher elevation sees earlier sunrise and later sunset -> longer daylight
    expect(evMtnWithDip.daylightSeconds).toBeGreaterThan(evSea.daylightSeconds + 300);
    expect(Math.abs(evMtnNoDip.daylightSeconds - evSea.daylightSeconds)).toBeLessThan(1);
  });

  it("supports dynamic semidiameter, center threshold, custom thresholdDeg, and refraction models", () => {
    const izmir = { latitudeDeg: 38.4237, longitudeDeg: 27.1428 };
    const perihelionDate = { year: 2025, month: 1, day: 4 };
    const aphelionDate = { year: 2025, month: 7, day: 4 };

    const stdJan = sunEvents(perihelionDate, izmir, { semidiameterMode: "standard" });
    const dynJan = sunEvents(perihelionDate, izmir, { semidiameterMode: "dynamic" });
    const stdJul = sunEvents(aphelionDate, izmir, { semidiameterMode: "standard" });
    const dynJul = sunEvents(aphelionDate, izmir, { semidiameterMode: "dynamic" });

    expect(stdJan.ok && dynJan.ok && stdJul.ok && dynJul.ok).toBe(true);
    if (!stdJan.ok || !dynJan.ok || !stdJul.ok || !dynJul.ok) {
      return;
    }

    // At perihelion (larger Sun > 16'), dynamic upper-limb daylight is slightly longer than standard
    expect(dynJan.daylightSeconds).toBeGreaterThan(stdJan.daylightSeconds);
    // At aphelion (smaller Sun < 16'), dynamic upper-limb daylight is slightly shorter than standard
    expect(dynJul.daylightSeconds).toBeLessThan(stdJul.daylightSeconds);
    expect(dynJan.metadata.semidiameterModel).toBe("dynamic_asin");
    expect(stdJan.metadata.semidiameterModel).toBe("standard_16_arcmin");

    // Center threshold vs upper limb vs refraction: "none" vs Bennett vs custom pressure/temp
    const center = sunEvents(aphelionDate, izmir, { threshold: "center" });
    const noRefr = sunEvents(aphelionDate, izmir, { refraction: "none" });
    const bennett = sunEvents(aphelionDate, izmir, {
      refraction: { model: "bennett", pressureHpa: 1010, temperatureC: 10 },
    });
    const lowPressure = sunEvents(aphelionDate, izmir, {
      refraction: { model: "saemundsson", pressureHpa: 700, temperatureC: -5 },
    });
    const customHigh = sunEvents(aphelionDate, izmir, {
      thresholdDeg: 10,
      thresholdAltitudeMode: "apparent",
    });

    expect(center.ok && noRefr.ok && bennett.ok && lowPressure.ok && customHigh.ok).toBe(true);
    if (!center.ok || !noRefr.ok || !bennett.ok || !lowPressure.ok || !customHigh.ok) {
      return;
    }

    expect(center.daylightSeconds).toBeLessThan(noRefr.daylightSeconds);
    expect(noRefr.daylightSeconds).toBeLessThan(lowPressure.daylightSeconds);
    expect(lowPressure.daylightSeconds).toBeLessThan(bennett.daylightSeconds);
    expect(customHigh.daylightSeconds).toBeLessThan(center.daylightSeconds);
    expect(customHigh.metadata.disclaimer).toBe(CLEAR_SKY_MODEL_DISCLAIMER);
  });

  it("handles historical 1800s, future 2100s, leap-second days, and all InstantInput shapes", () => {
    const greenwich = { latitudeDeg: 51.4779, longitudeDeg: -0.0015 };

    // Pre-1972 (1850) and post-2027 (2150)
    const hist = sunPosition("1850-06-21T12:00:00Z", greenwich);
    const future = sunPosition("2150-06-21T12:00:00Z", greenwich);
    expect(hist.ok && future.ok).toBe(true);
    if (!hist.ok || !future.ok) {
      return;
    }
    expect(hist.geometricAltitudeDeg).toBeGreaterThan(60);
    expect(future.geometricAltitudeDeg).toBeGreaterThan(60);
    expect(hist.metadata.warnings.length).toBeGreaterThan(0);

    // Leap-second day: 2016-12-31 has 86401 SI seconds
    const leapDay = sunEvents({ year: 2016, month: 12, day: 31 }, greenwich);
    expect(leapDay.ok).toBe(true);
    if (!leapDay.ok) {
      return;
    }
    expect(leapDay.interval.durationSeconds).toBe(86_401);

    // Leap second instant itself
    const leapInst = sunPosition("2016-12-31T23:59:60Z", greenwich);
    expect(leapInst.ok).toBe(true);

    // CivilDateTimeInput, jdUtc, twoPartUtc all match ISO string
    const fromIso = sunPosition("2025-06-21T12:00:00Z", greenwich);
    const fromCivil = sunPosition(
      { year: 2025, month: 6, day: 21, hour: 12, minute: 0, second: 0 },
      greenwich,
    );
    const fromJd = sunPosition({ jdUtc: 2460848.0 }, greenwich);
    const fromTwoPart = sunPosition({ twoPartUtc: { jd1: 2460848, jd2: 0 } }, greenwich);
    const fromCivilLeap = sunPosition(
      { year: 2016, month: 12, day: 31, hour: 23, minute: 59, second: 60 },
      greenwich,
    );

    expect(fromIso.ok && fromCivil.ok && fromJd.ok && fromTwoPart.ok && fromCivilLeap.ok).toBe(true);
    if (!fromIso.ok || !fromCivil.ok || !fromJd.ok || !fromTwoPart.ok) {
      return;
    }
    expect(fromCivil.geometricAltitudeDeg).toBeCloseTo(fromIso.geometricAltitudeDeg, 12);
    expect(fromJd.geometricAltitudeDeg).toBeCloseTo(fromIso.geometricAltitudeDeg, 12);
    expect(fromTwoPart.geometricAltitudeDeg).toBeCloseTo(fromIso.geometricAltitudeDeg, 12);
  });

  it("supports solarNoon meridian vs altitude_extremum, zero-transit intervals, and twilight custom bands", () => {
    const london = { latitudeDeg: 51.5074, longitudeDeg: -0.1278 };

    // Short 2-hour morning interval has 0 transits
    const noTransit = solarNoon(
      { startUtc: "2025-06-21T06:00:00Z", endUtc: "2025-06-21T08:00:00Z" },
      london,
    );
    expect(noTransit.ok).toBe(true);
    if (!noTransit.ok) {
      return;
    }
    expect(noTransit.solarNoon).toBeNull();
    expect(noTransit.solarNadir).toBeNull();
    expect(noTransit.solarNoons).toHaveLength(0);
    expect(noTransit.solarNadirs).toHaveLength(0);

    // Meridian definition vs altitude_extremum on equinox (where d(dec)/dt is largest)
    const eqExt = solarNoon({ year: 2025, month: 3, day: 20 }, london, {
      definition: "altitude_extremum",
    });
    const eqMer = solarNoon({ year: 2025, month: 3, day: 20 }, london, {
      definition: "meridian",
    });
    expect(eqExt.ok && eqMer.ok).toBe(true);
    if (!eqExt.ok || !eqMer.ok || eqExt.solarNoon === null || eqMer.solarNoon === null) {
      return;
    }
    expect(Math.abs(eqMer.solarNoon.hourAngleDeg)).toBeLessThan(1e-3);
    expect(eqExt.solarNoon.geometricAltitudeDeg).toBeGreaterThanOrEqual(
      eqMer.solarNoon.geometricAltitudeDeg - 1e-12,
    );

    // London summer solstice: astronomical twilight (-18 deg) never ends (always_above)
    const twLondon = twilight({ year: 2025, month: 6, day: 21 }, london, {
      customThresholds: [
        { name: "prayer_isha", thresholdDeg: -15, upperThresholdDeg: -12 },
        { name: "low_sun_apparent", thresholdDeg: 2, altitudeMode: "apparent" },
      ],
    });
    expect(twLondon.ok).toBe(true);
    if (!twLondon.ok) {
      return;
    }
    expect(twLondon.civil.status).toBe("rises_and_sets");
    expect(twLondon.nautical.status).toBe("rises_and_sets");
    expect(twLondon.astronomical.status).toBe("always_above");
    expect(twLondon.astronomical.dawns).toHaveLength(0);
    expect(twLondon.astronomical.dusks).toHaveLength(0);
    expect(twLondon.custom).toHaveLength(2);
    expect(twLondon.custom[0]!.name).toBe("prayer_isha");
    expect(twLondon.custom[1]!.altitudeMode).toBe("apparent");
    expect(SOLAR_THRESHOLDS.astronomicalTwilightDeg).toBe(-18);
  });
});
