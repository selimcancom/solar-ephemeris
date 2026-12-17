import { convertTimeScale, diffTwoPartJdSeconds, parseIsoUtc, toJulianDate } from "@selimcan/astronomy-calendar";
import { signedDeltaDegrees } from "@selimcan/sky-geometry";
import { afterAll, describe, expect, it } from "vitest";
import { solarNoon, sunEvents, sunPosition, twilight } from "../src/index.js";

/**
 * Independent primary-source verification reference values:
 * - NASA/JPL Horizons On-Line Ephemeris System (DE441), Jet Propulsion Laboratory.
 * - U.S. Naval Observatory (USNO) Astronomical Applications Department `rstt/oneday` API.
 * - Jean Meeus, Astronomical Algorithms (2nd ed.), Example 28.a (Equation of Time).
 */

interface HorizonsGeoSunRef {
  readonly label: string;
  readonly ttDateTime: { readonly year: number; readonly month: number; readonly day: number; readonly hour: number; readonly minute: number; readonly second: number };
  readonly raAppDeg: number;
  readonly decAppDeg: number;
  readonly eclLonDeg: number;
  readonly distanceAu: number;
}

const HORIZONS_GEO_SUN_2025: readonly HorizonsGeoSunRef[] = [
  {
    label: "2025-Jan-01 00:00:00 TT (DE441 geocentric)",
    ttDateTime: { year: 2025, month: 1, day: 1, hour: 0, minute: 0, second: 0 },
    raAppDeg: 281.759209436,
    decAppDeg: -22.998274222,
    eclLonDeg: 280.8127836,
    distanceAu: 0.98335316465569,
  },
  {
    label: "2025-Jul-01 00:00:00 TT (DE441 geocentric)",
    ttDateTime: { year: 2025, month: 7, day: 1, hour: 0, minute: 0, second: 0 },
    raAppDeg: 100.265248335,
    decAppDeg: 23.102735815,
    eclLonDeg: 99.4341432,
    distanceAu: 1.01662477776436,
  },
];

interface HorizonsTopoSunRef {
  readonly label: string;
  readonly utcIso: string;
  readonly observer: { readonly latitudeDeg: number; readonly longitudeDeg: number; readonly elevationMeters: number };
  readonly azimuthAppDeg: number;
  readonly altitudeAppDeg: number;
}

const HORIZONS_TOPO_IZMIR_2025: readonly HorizonsTopoSunRef[] = [
  {
    label: "Izmir 2025-06-21T09:00:00Z (DE441 topocentric)",
    utcIso: "2025-06-21T09:00:00Z",
    observer: { latitudeDeg: 38.4237, longitudeDeg: 27.1428, elevationMeters: 0 },
    azimuthAppDeg: 128.544255806,
    altitudeAppDeg: 68.375384761,
  },
  {
    label: "Izmir 2025-06-21T10:00:00Z (DE441 topocentric)",
    utcIso: "2025-06-21T10:00:00Z",
    observer: { latitudeDeg: 38.4237, longitudeDeg: 27.1428, elevationMeters: 0 },
    azimuthAppDeg: 168.356938244,
    altitudeAppDeg: 74.753798897,
  },
];

interface UsnoDayRef {
  readonly label: string;
  readonly observer: { readonly latitudeDeg: number; readonly longitudeDeg: number };
  readonly startUtc: string;
  readonly endUtc: string;
  readonly tzOffsetHours: number;
  readonly date: { readonly year: number; readonly month: number; readonly day: number };
  readonly expectedSunStatus: "rises_and_sets" | "always_above" | "always_below";
  readonly expectedCivilStatus: "rises_and_sets" | "always_above" | "always_below";
  readonly beginCivilLocal?: string;
  readonly riseLocal?: string;
  readonly upperTransitLocal?: string;
  readonly lowerTransitLocal?: string;
  readonly setLocal?: string;
  readonly endCivilLocal?: string;
}

const USNO_RSTT_REFS: readonly UsnoDayRef[] = [
  {
    label: "Equator 2025-03-20 (UTC+0)",
    observer: { latitudeDeg: 0.0, longitudeDeg: 0.0 },
    startUtc: "2025-03-20T00:00:00Z",
    endUtc: "2025-03-21T00:00:00Z",
    tzOffsetHours: 0,
    date: { year: 2025, month: 3, day: 20 },
    expectedSunStatus: "rises_and_sets",
    expectedCivilStatus: "rises_and_sets",
    beginCivilLocal: "05:43",
    riseLocal: "06:04",
    upperTransitLocal: "12:07",
    setLocal: "18:11",
    endCivilLocal: "18:31",
  },
  {
    label: "Izmir 2025-06-21 (UTC+3)",
    observer: { latitudeDeg: 38.4237, longitudeDeg: 27.1428 },
    startUtc: "2025-06-20T21:00:00Z",
    endUtc: "2025-06-21T21:00:00Z",
    tzOffsetHours: 3,
    date: { year: 2025, month: 6, day: 21 },
    expectedSunStatus: "rises_and_sets",
    expectedCivilStatus: "rises_and_sets",
    beginCivilLocal: "05:16",
    riseLocal: "05:48",
    upperTransitLocal: "13:13",
    setLocal: "20:39",
    endCivilLocal: "21:10",
  },
  {
    label: "Izmir 2025-12-21 (UTC+3)",
    observer: { latitudeDeg: 38.4237, longitudeDeg: 27.1428 },
    startUtc: "2025-12-20T21:00:00Z",
    endUtc: "2025-12-21T21:00:00Z",
    tzOffsetHours: 3,
    date: { year: 2025, month: 12, day: 21 },
    expectedSunStatus: "rises_and_sets",
    expectedCivilStatus: "rises_and_sets",
    beginCivilLocal: "07:55",
    riseLocal: "08:25",
    upperTransitLocal: "13:10",
    setLocal: "17:54",
    endCivilLocal: "18:24",
  },
  {
    label: "New York 2024-03-10 (UTC-4)",
    observer: { latitudeDeg: 40.7128, longitudeDeg: -74.006 },
    startUtc: "2024-03-10T04:00:00Z",
    endUtc: "2024-03-11T04:00:00Z",
    tzOffsetHours: -4,
    date: { year: 2024, month: 3, day: 10 },
    expectedSunStatus: "rises_and_sets",
    expectedCivilStatus: "rises_and_sets",
    beginCivilLocal: "06:48",
    riseLocal: "07:15",
    upperTransitLocal: "13:06",
    setLocal: "18:58",
    endCivilLocal: "19:25",
  },
  {
    label: "Tromso 2025-06-21 (UTC+2, midnight sun)",
    observer: { latitudeDeg: 69.6492, longitudeDeg: 18.9553 },
    startUtc: "2025-06-20T22:00:00Z",
    endUtc: "2025-06-21T22:00:00Z",
    tzOffsetHours: 2,
    date: { year: 2025, month: 6, day: 21 },
    expectedSunStatus: "always_above",
    expectedCivilStatus: "always_above",
    lowerTransitLocal: "00:46",
    upperTransitLocal: "12:46",
  },
  {
    label: "Tromso 2025-12-21 (UTC+1, polar night)",
    observer: { latitudeDeg: 69.6492, longitudeDeg: 18.9553 },
    startUtc: "2025-12-20T23:00:00Z",
    endUtc: "2025-12-21T23:00:00Z",
    tzOffsetHours: 1,
    date: { year: 2025, month: 12, day: 21 },
    expectedSunStatus: "always_below",
    expectedCivilStatus: "rises_and_sets",
    beginCivilLocal: "09:31",
    endCivilLocal: "13:53",
  },
];

function localHmToSecondsFromDayStart(hm: string): number {
  const [hStr, mStr] = hm.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  return h * 3600 + m * 60;
}

function isoOffsetSecondsFromStart(startUtcIso: string, eventUtcIso: string): number {
  const pStart = parseIsoUtc(startUtcIso);
  const pEvent = parseIsoUtc(eventUtcIso);
  if (!pStart.ok || !pEvent.ok) {
    throw new Error("Invalid ISO timestamp in test helper.");
  }
  const jStart = toJulianDate(pStart.dateTime, "gregorian");
  const jEvent = toJulianDate(pEvent.dateTime, "gregorian");
  if (!jStart.ok || !jEvent.ok) {
    throw new Error("Invalid JD conversion in test helper.");
  }
  return diffTwoPartJdSeconds(jEvent.twoPart, jStart.twoPart);
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length === 0) {
    return 0;
  }
  if (sorted.length % 2 === 1) {
    return sorted[mid]!;
  }
  return 0.5 * (sorted[mid - 1]! + sorted[mid]!);
}

describe("Independent primary-source verification (NASA/JPL Horizons DE441 & USNO rstt/oneday)", () => {
  const geoAngResidualsArcsec: number[] = [];
  const geoDistResidualsAu: number[] = [];
  const topoResidualsDeg: number[] = [];
  const usnoResidualsSec: number[] = [];
  let failedChecks = 0;

  afterAll(() => {
    const summary = {
      horizonsGeocentricAngularArcsec: {
        samples: geoAngResidualsArcsec.length,
        median: Number(median(geoAngResidualsArcsec).toFixed(4)),
        max: Number(Math.max(...geoAngResidualsArcsec).toFixed(4)),
        unit: "arcsec",
      },
      horizonsGeocentricDistanceAu: {
        samples: geoDistResidualsAu.length,
        median: Number(median(geoDistResidualsAu).toExponential(3)),
        max: Number(Math.max(...geoDistResidualsAu).toExponential(3)),
        unit: "AU",
      },
      horizonsTopocentricAltAzDeg: {
        samples: topoResidualsDeg.length,
        median: Number(median(topoResidualsDeg).toFixed(6)),
        max: Number(Math.max(...topoResidualsDeg).toFixed(6)),
        unit: "deg",
      },
      usnoRsttEventTimingSec: {
        samples: usnoResidualsSec.length,
        median: Number(median(usnoResidualsSec).toFixed(2)),
        max: Number(Math.max(...usnoResidualsSec).toFixed(2)),
        unit: "seconds (vs 1-minute rounded USNO HH:MM)",
      },
      failed: failedChecks,
      skipped: 0,
    };
    console.info("[solar-ephemeris verification summary]", JSON.stringify(summary));
  });

  it("matches NASA/JPL Horizons DE441 geocentric apparent Sun coordinates within < 1 arcsec", () => {
    for (const ref of HORIZONS_GEO_SUN_2025) {
      const utcConv = convertTimeScale({ scale: "TT", dateTime: ref.ttDateTime }, "UTC");
      expect(utcConv.ok).toBe(true);
      if (!utcConv.ok || utcConv.iso === null) {
        failedChecks++;
        continue;
      }

      const pos = sunPosition(utcConv.iso, { latitudeDeg: 0, longitudeDeg: 0 });
      expect(pos.ok).toBe(true);
      if (!pos.ok) {
        failedChecks++;
        continue;
      }

      const dRaCosDecArcsec =
        Math.abs(signedDeltaDegrees(ref.raAppDeg, pos.rightAscensionDeg)) *
        Math.cos((ref.decAppDeg * Math.PI) / 180) *
        3600;
      const dDecArcsec = Math.abs(pos.declinationDeg - ref.decAppDeg) * 3600;
      const dEclArcsec =
        Math.abs(signedDeltaDegrees(ref.eclLonDeg, pos.apparentEclipticLongitudeDeg)) * 3600;
      const dDistAu = Math.abs(pos.distanceAu - ref.distanceAu);

      geoAngResidualsArcsec.push(dRaCosDecArcsec, dDecArcsec, dEclArcsec);
      geoDistResidualsAu.push(dDistAu);

      expect(dRaCosDecArcsec, `${ref.label} RA*cos(Dec)`).toBeLessThan(1.0);
      expect(dDecArcsec, `${ref.label} Dec`).toBeLessThan(1.0);
      expect(dEclArcsec, `${ref.label} EclLon`).toBeLessThan(1.0);
      expect(dDistAu, `${ref.label} Distance`).toBeLessThan(1e-5);
    }
  });

  it("matches NASA/JPL Horizons DE441 topocentric apparent Alt/Az at Izmir within < 0.02 deg", () => {
    for (const ref of HORIZONS_TOPO_IZMIR_2025) {
      const pos = sunPosition(ref.utcIso, ref.observer);
      expect(pos.ok).toBe(true);
      if (!pos.ok) {
        failedChecks++;
        continue;
      }

      expect(pos.azimuthDeg).not.toBeNull();
      const dAzDeg = Math.abs(signedDeltaDegrees(ref.azimuthAppDeg, pos.azimuthDeg!));
      const dAltDeg = Math.abs(pos.apparentAltitudeDeg - ref.altitudeAppDeg);

      topoResidualsDeg.push(dAzDeg, dAltDeg);

      expect(dAzDeg, `${ref.label} Azimuth`).toBeLessThan(0.02);
      expect(dAltDeg, `${ref.label} Altitude`).toBeLessThan(0.02);
    }
  });

  it("matches USNO rstt/oneday across Equator, Izmir, New York, and Tromso (<= 60 s)", () => {
    for (const ref of USNO_RSTT_REFS) {
      const interval = { startUtc: ref.startUtc, endUtc: ref.endUtc };
      const ev = sunEvents(interval, ref.observer);
      const tw = twilight(interval, ref.observer);
      const noonRes = solarNoon(interval, ref.observer);

      expect(ev.ok, ref.label).toBe(true);
      expect(tw.ok, ref.label).toBe(true);
      expect(noonRes.ok, ref.label).toBe(true);
      if (!ev.ok || !tw.ok || !noonRes.ok) {
        failedChecks++;
        continue;
      }

      expect(ev.status, `${ref.label} sun status`).toBe(ref.expectedSunStatus);
      expect(tw.civil.status, `${ref.label} civil status`).toBe(ref.expectedCivilStatus);

      if (ref.expectedSunStatus === "always_above") {
        expect(ev.rises).toHaveLength(0);
        expect(ev.sets).toHaveLength(0);
        expect(ev.daylightSeconds).toBeCloseTo(86_400, 3);
        expect(tw.nautical.status).toBe("always_above");
        expect(tw.astronomical.status).toBe("always_above");
      }

      if (ref.expectedSunStatus === "always_below") {
        expect(ev.rises).toHaveLength(0);
        expect(ev.sets).toHaveLength(0);
        expect(ev.daylightSeconds).toBe(0);
      }

      const checkEventTime = (eventLabel: string, actualIso: string | undefined, expectedHm: string | undefined) => {
        if (expectedHm === undefined) {
          return;
        }
        expect(actualIso, `${ref.label} ${eventLabel}`).toBeDefined();
        const actualSec = isoOffsetSecondsFromStart(ref.startUtc, actualIso!);
        const expectedSec = localHmToSecondsFromDayStart(expectedHm);
        const absDiff = Math.abs(actualSec - expectedSec);
        usnoResidualsSec.push(absDiff);
        // USNO publishes HH:MM rounded to nearest minute (quantization +/-30 s)
        expect(absDiff, `${ref.label} ${eventLabel} residual`).toBeLessThanOrEqual(45);
      };

      checkEventTime("Begin Civil Twilight", tw.civil.dawns[0]?.utcIso, ref.beginCivilLocal);
      checkEventTime("Rise", ev.rises[0]?.utcIso, ref.riseLocal);
      checkEventTime("Upper Transit", noonRes.solarNoon?.utcIso, ref.upperTransitLocal);
      checkEventTime("Lower Transit", noonRes.solarNadir?.utcIso, ref.lowerTransitLocal);
      checkEventTime("Set", ev.sets[0]?.utcIso, ref.setLocal);
      checkEventTime("End Civil Twilight", tw.civil.dusks[0]?.utcIso, ref.endCivilLocal);
    }
  });

  it("matches Meeus Chapter 28 Example 28.a Equation of Time (1992-10-13 0h TT -> +13m 42.6s)", () => {
    const utcConv = convertTimeScale(
      { scale: "TT", dateTime: { year: 1992, month: 10, day: 13, hour: 0, minute: 0, second: 0 } },
      "UTC",
    );
    expect(utcConv.ok).toBe(true);
    if (!utcConv.ok || utcConv.iso === null) {
      return;
    }

    const pos = sunPosition(utcConv.iso, { latitudeDeg: 0, longitudeDeg: 0 });
    expect(pos.ok).toBe(true);
    if (!pos.ok) {
      return;
    }

    // Meeus Example 28.a: +13m 42.6s = +822.6 s
    expect(Math.abs(pos.equationOfTimeSeconds - 822.6)).toBeLessThan(0.5);
  });
});
