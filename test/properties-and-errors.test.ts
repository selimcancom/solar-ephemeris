import { espenakMeeus2006DeltaT } from "@selimcan/astronomy-calendar";
import { describe, expect, it } from "vitest";
import {
  brentRoot,
  findCrossingsAndAboveIntervals,
  findLocalExtrema,
  intersectTwoIntervalSets,
  mergeIntervals,
  refineExtremumWithDerivativeBrent,
  subtractIntervalSets,
} from "../src/root-finding.js";
import {
  lightWindows,
  solarNoon,
  sunEvents,
  sunPosition,
  twilight,
  type SolarObserver,
  type SolarStateProvider,
} from "../src/index.js";

/** Deterministic Mulberry32 PRNG for reproducible property-based tests. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("Property-based mathematical and astronomical invariants", () => {
  it("preserves finiteness, angular bounds, and refraction monotonicity across 120 randomized sites and 1800-2200 dates", () => {
    const rand = mulberry32(20261217);

    for (let i = 0; i < 120; i++) {
      const year = 1800 + Math.floor(rand() * 401);
      const month = 1 + Math.floor(rand() * 12);
      const day = 1 + Math.floor(rand() * 28);
      const hour = Math.floor(rand() * 24);
      const minute = Math.floor(rand() * 60);
      const second = Math.floor(rand() * 60);
      const latitudeDeg = -89.9 + rand() * 179.8;
      const longitudeDeg = -180 + rand() * 360;
      const elevationMeters = rand() * 5000;

      const obs: SolarObserver = { latitudeDeg, longitudeDeg, elevationMeters };
      const instant = { year, month, day, hour, minute, second };

      const saem = sunPosition(instant, obs, { refraction: "saemundsson" });
      const none = sunPosition(instant, obs, { refraction: "none" });
      expect(saem.ok && none.ok).toBe(true);
      if (!saem.ok || !none.ok) {
        continue;
      }

      // Zero NaN or Infinity anywhere
      for (const val of [
        saem.geometricAltitudeDeg,
        saem.apparentAltitudeDeg,
        saem.refractionDeg,
        saem.rightAscensionDeg,
        saem.declinationDeg,
        saem.apparentEclipticLongitudeDeg,
        saem.distanceAu,
        saem.angularSemidiameterDeg,
        saem.hourAngleDeg,
        saem.equationOfTimeSeconds,
      ]) {
        expect(Number.isFinite(val)).toBe(true);
      }

      expect(saem.geometricAltitudeDeg).toBeGreaterThanOrEqual(-90);
      expect(saem.geometricAltitudeDeg).toBeLessThanOrEqual(90);
      expect(saem.apparentAltitudeDeg).toBeGreaterThanOrEqual(saem.geometricAltitudeDeg - 1e-12);
      expect(none.refractionDeg).toBe(0);
      expect(none.apparentAltitudeDeg).toBe(none.geometricAltitudeDeg);

      if (saem.azimuthDeg !== null) {
        expect(saem.azimuthDeg).toBeGreaterThanOrEqual(0);
        expect(saem.azimuthDeg).toBeLessThan(360);
      }
      expect(saem.rightAscensionDeg).toBeGreaterThanOrEqual(0);
      expect(saem.rightAscensionDeg).toBeLessThan(360);
      expect(Math.abs(saem.declinationDeg)).toBeLessThan(24);
      expect(saem.distanceAu).toBeGreaterThan(0.97);
      expect(saem.distanceAu).toBeLessThan(1.03);
      expect(saem.angularSemidiameterDeg).toBeGreaterThan(0.25);
      expect(saem.angularSemidiameterDeg).toBeLessThan(0.28);
      expect(Math.abs(saem.equationOfTimeSeconds)).toBeLessThan(1100);
    }
  });

  it("satisfies exact half-open interval tiling additivity across multi-day splits", () => {
    const sites: readonly SolarObserver[] = [
      { latitudeDeg: 38.4237, longitudeDeg: 27.1428 },
      { latitudeDeg: -33.8688, longitudeDeg: 151.2093 },
      { latitudeDeg: 68.5, longitudeDeg: 18.9553 },
    ];

    for (const obs of sites) {
      const whole = sunEvents(
        { startUtc: "2025-03-18T00:00:00Z", endUtc: "2025-03-23T00:00:00Z" },
        obs,
      );
      const wholeTw = twilight(
        { startUtc: "2025-03-18T00:00:00Z", endUtc: "2025-03-23T00:00:00Z" },
        obs,
      );
      expect(whole.ok && wholeTw.ok).toBe(true);
      if (!whole.ok || !wholeTw.ok) {
        continue;
      }

      let sumDaylight = 0;
      let sumRises = 0;
      let sumSets = 0;
      let sumNoons = 0;
      let sumNadirs = 0;
      let sumCivilBand = 0;

      for (let d = 18; d < 23; d++) {
        const sub = sunEvents({ year: 2025, month: 3, day: d }, obs);
        const subTw = twilight({ year: 2025, month: 3, day: d }, obs);
        expect(sub.ok && subTw.ok).toBe(true);
        if (!sub.ok || !subTw.ok) {
          continue;
        }
        sumDaylight += sub.daylightSeconds;
        sumRises += sub.rises.length;
        sumSets += sub.sets.length;
        sumNoons += sub.solarNoons.length;
        sumNadirs += sub.solarNadirs.length;
        sumCivilBand += subTw.civil.bandSeconds;
      }

      expect(Math.abs(sumDaylight - whole.daylightSeconds)).toBeLessThan(0.05);
      expect(sumRises).toBe(whole.rises.length);
      expect(sumSets).toBe(whole.sets.length);
      expect(sumNoons).toBe(whole.solarNoons.length);
      expect(sumNadirs).toBe(whole.solarNadirs.length);
      expect(Math.abs(sumCivilBand - wholeTw.civil.bandSeconds)).toBeLessThan(0.05);
    }
  });

  it("verifies solarNoon extremality, crossing residuals (< 0.001 deg), and disjoint twilight bands", () => {
    const sites: readonly SolarObserver[] = [
      { latitudeDeg: 0, longitudeDeg: 0 },
      { latitudeDeg: 38.4237, longitudeDeg: 27.1428 },
      { latitudeDeg: -54.8, longitudeDeg: -68.3 },
    ];
    const date = { year: 2025, month: 9, day: 22 };

    for (const obs of sites) {
      const ev = sunEvents(date, obs);
      const tw = twilight(date, obs);
      expect(ev.ok && tw.ok).toBe(true);
      if (!ev.ok || !tw.ok) {
        continue;
      }

      // Every rise/set crossing altitude matches threshold to < 0.001 deg
      for (const c of [...ev.rises, ...ev.sets]) {
        expect(Math.abs(c.geometricAltitudeDeg - c.thresholdDeg)).toBeLessThan(0.001);
      }

      // Every solar noon is a strict local altitude maximum (+/- 2 seconds)
      for (const n of ev.solarNoons) {
        const tMs = Date.parse(n.utcIso);
        const before = sunPosition(new Date(tMs - 2000).toISOString(), obs);
        const after = sunPosition(new Date(tMs + 2000).toISOString(), obs);
        expect(before.ok && after.ok).toBe(true);
        if (before.ok && after.ok) {
          expect(n.geometricAltitudeDeg).toBeGreaterThanOrEqual(before.geometricAltitudeDeg - 1e-8);
          expect(n.geometricAltitudeDeg).toBeGreaterThanOrEqual(after.geometricAltitudeDeg - 1e-8);
        }
      }

      // Every solar nadir is a strict local altitude minimum (+/- 2 seconds)
      for (const n of ev.solarNadirs) {
        const tMs = Date.parse(n.utcIso);
        const before = sunPosition(new Date(tMs - 2000).toISOString(), obs);
        const after = sunPosition(new Date(tMs + 2000).toISOString(), obs);
        expect(before.ok && after.ok).toBe(true);
        if (before.ok && after.ok) {
          expect(n.geometricAltitudeDeg).toBeLessThanOrEqual(before.geometricAltitudeDeg + 1e-8);
          expect(n.geometricAltitudeDeg).toBeLessThanOrEqual(after.geometricAltitudeDeg + 1e-8);
        }
      }

      // Disjoint bands cannot exceed 86400 s
      const totalLitAndTwilight =
        ev.daylightSeconds +
        tw.civil.bandSeconds +
        tw.nautical.bandSeconds +
        tw.astronomical.bandSeconds;
      expect(totalLitAndTwilight).toBeLessThanOrEqual(86_400 + 0.05);
    }
  });
});

describe("Structured error handling across all invalid inputs", () => {
  const validObs: SolarObserver = { latitudeDeg: 38.4237, longitudeDeg: 27.1428 };
  const validDate = { year: 2025, month: 6, day: 21 };

  it("rejects invalid observers cleanly without throwing", () => {
    const badObservers: readonly unknown[] = [
      null,
      { latitudeDeg: Number.NaN, longitudeDeg: 0 },
      { latitudeDeg: 91, longitudeDeg: 0 },
      { latitudeDeg: -91, longitudeDeg: 0 },
      { latitudeDeg: 0, longitudeDeg: 181 },
      { latitudeDeg: 0, longitudeDeg: Number.POSITIVE_INFINITY },
      { latitudeDeg: 0, longitudeDeg: 0, elevationMeters: -600 },
      { latitudeDeg: 0, longitudeDeg: 0, elevationMeters: 200_000 },
      { latitudeDeg: 0, longitudeDeg: 0, elevationMeters: Number.NaN },
    ];

    for (const obs of badObservers) {
      const r1 = sunPosition("2025-06-21T12:00:00Z", obs as SolarObserver);
      const r2 = solarNoon(validDate, obs as SolarObserver);
      const r3 = sunEvents(validDate, obs as SolarObserver);
      const r4 = twilight(validDate, obs as SolarObserver);
      const r5 = lightWindows(validDate, obs as SolarObserver, "golden_hour");
      for (const r of [r1, r2, r3, r4, r5]) {
        expect(r.ok).toBe(false);
        if (!r.ok) {
          expect(r.code).toBe("invalid_observer");
        }
      }
    }
  });

  it("rejects invalid instants, intervals, and oversized spans cleanly", () => {
    const badInstants: readonly unknown[] = [
      "not-a-date",
      "2025-06-21T12:00:00", // missing UTC designator
      "2025-02-30T00:00:00Z",
      { jdUtc: Number.NaN },
      { twoPartUtc: { jd1: Number.POSITIVE_INFINITY, jd2: 0 } },
      { year: 2025, month: 13, day: 1 },
      42,
    ];
    for (const inst of badInstants) {
      const r = sunPosition(inst as string, validObs);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.code).toBe("invalid_instant");
      }
    }

    // end <= start, invalid civil date, non-object
    for (const badInt of [
      null,
      {},
      { year: 2025, month: 2, day: 30 },
      { startUtc: "2025-06-21T12:00:00Z", endUtc: "2025-06-21T12:00:00Z" },
      { startUtc: "2025-06-22T00:00:00Z", endUtc: "2025-06-21T00:00:00Z" },
      { startUtc: "bad", endUtc: "2025-06-21T00:00:00Z" },
      { startUtc: "2025-06-21T00:00:00Z", endUtc: "bad" },
    ]) {
      const r = sunEvents(badInt as { startUtc: string; endUtc: string }, validObs);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.code).toBe("invalid_interval");
      }
    }

    // Interval > 10 years
    const tooLong = sunEvents(
      { startUtc: "2020-01-01T00:00:00Z", endUtc: "2035-01-01T00:00:00Z" },
      validObs,
    );
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) {
      expect(tooLong.code).toBe("interval_too_large");
    }
  });

  it("rejects invalid refraction, threshold, twilight, query, time-scale, and provider errors", () => {
    // Refraction errors
    for (const badRefr of [
      "invalid_model",
      null,
      { model: "invalid" },
      { model: "saemundsson", pressureHpa: -10 },
      { model: "saemundsson", pressureHpa: 3000 },
      { model: "saemundsson", temperatureC: -150 },
      { model: "saemundsson", temperatureC: Number.NaN },
    ]) {
      const r = sunPosition("2025-06-21T12:00:00Z", validObs, {
        refraction: badRefr as "none",
      });
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.code).toBe("invalid_refraction");
      }
    }

    // Threshold and transit definition errors
    const badThresh1 = sunEvents(validDate, validObs, { thresholdDeg: 95 });
    const badThresh2 = sunEvents(validDate, validObs, { thresholdDeg: Number.NaN });
    const badThresh3 = sunEvents(validDate, validObs, { threshold: "bogus" as "center" });
    const badThresh4 = sunEvents(validDate, validObs, { thresholdAltitudeMode: "bogus" as "geometric" });
    const badThresh5 = sunEvents(validDate, validObs, { semidiameterMode: "bogus" as "standard" });
    for (const r of [badThresh1, badThresh2, badThresh3, badThresh4, badThresh5]) {
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.code).toBe("invalid_threshold");
      }
    }

    const badNoonDef = solarNoon(validDate, validObs, { definition: "bogus" as "meridian" });
    const badEvDef = sunEvents(validDate, validObs, { transitDefinition: "bogus" as "meridian" });
    expect(!badNoonDef.ok && badNoonDef.code === "invalid_query").toBe(true);
    expect(!badEvDef.ok && badEvDef.code === "invalid_query").toBe(true);

    // Custom twilight threshold errors
    for (const badCustom of [
      "not-array",
      [null],
      [{ name: "", thresholdDeg: -10 }],
      [{ name: "civil", thresholdDeg: -10 }], // reserved
      [{ name: "dup", thresholdDeg: -10 }, { name: "dup", thresholdDeg: -11 }],
      [{ name: "badDeg", thresholdDeg: -95 }],
      [{ name: "badMode", thresholdDeg: -10, altitudeMode: "bogus" }],
      [{ name: "badUpper", thresholdDeg: -10, upperThresholdDeg: -12 }],
    ]) {
      const r = twilight(validDate, validObs, {
        customThresholds: badCustom as never,
      });
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.code).toBe("invalid_threshold");
      }
    }

    // Light window query errors
    for (const badQuery of [
      "unknown_preset",
      null,
      { preset: "unknown_preset" },
      { minAltitudeDeg: 10, maxAltitudeDeg: 5 },
      { minAltitudeDeg: Number.NaN },
      { maxAltitudeDeg: 100 },
      { minDurationSeconds: -1 },
      { minDurationSeconds: Number.NaN },
      { altitudeMode: "bogus" },
      { azimuthRange: null },
      { azimuthRange: { startDeg: -1, endDeg: 10 } },
      { azimuthRange: { startDeg: 360, endDeg: 10 } },
      { azimuthRange: { startDeg: 10, endDeg: 361 } },
      { azimuthRange: { startDeg: 90, endDeg: 90 } },
    ]) {
      const r = lightWindows(validDate, validObs, badQuery as never);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.code).toBe("invalid_query");
      }
    }

    // Time-scale errors
    const badDut1 = sunPosition("2025-06-21T12:00:00Z", validObs, { dut1Seconds: Number.NaN });
    const strictPre1972 = sunPosition("1950-06-21T12:00:00Z", validObs, {
      allowPre1972Ut1Approximation: false,
    });
    const strictFarFuture = sunPosition("2150-06-21T12:00:00Z", validObs, {
      strictCoverage: true,
    });
    for (const r of [badDut1, strictPre1972, strictFarFuture]) {
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.code).toBe("time_scale_error");
      }
    }

    // Invalid custom solarStateProvider errors
    const badProviders: readonly SolarStateProvider[] = [
      () => null as never,
      () => ({ rightAscensionDeg: Number.NaN, declinationDeg: 0, apparentEclipticLongitudeDeg: 0, distanceAu: 1 }),
      () => ({ rightAscensionDeg: 0, declinationDeg: 95, apparentEclipticLongitudeDeg: 0, distanceAu: 1 }),
      () => ({ rightAscensionDeg: 0, declinationDeg: 0, apparentEclipticLongitudeDeg: Number.NaN, distanceAu: 1 }),
      () => ({ rightAscensionDeg: 0, declinationDeg: 0, apparentEclipticLongitudeDeg: 0, distanceAu: 0 }),
      () => ({ rightAscensionDeg: 0, declinationDeg: 0, apparentEclipticLongitudeDeg: 0, distanceAu: 1, apparentEclipticLatitudeDeg: 95 }),
      () => ({ rightAscensionDeg: 0, declinationDeg: 0, apparentEclipticLongitudeDeg: 0, distanceAu: 1, nutationLongitudeDeg: Number.NaN }),
      () => ({ rightAscensionDeg: 0, declinationDeg: 0, apparentEclipticLongitudeDeg: 0, distanceAu: 1, trueObliquityDeg: 0 }),
      () => ({ rightAscensionDeg: 0, declinationDeg: 0, apparentEclipticLongitudeDeg: 0, distanceAu: 1, meanLongitudeDeg: Number.NaN }),
      () => {
        throw new Error("SPK kernel unavailable");
      },
    ];
    for (const provider of badProviders) {
      const rPos = sunPosition("2025-06-21T12:00:00Z", validObs, { solarStateProvider: provider });
      expect(!rPos.ok && rPos.code === "invalid_solar_state").toBe(true);
    }
    const rNoon = solarNoon(validDate, validObs, { solarStateProvider: badProviders[9]! });
    const rEv = sunEvents(validDate, validObs, { solarStateProvider: badProviders[9]! });
    const rTw = twilight(validDate, validObs, { solarStateProvider: badProviders[9]! });
    const rLw = lightWindows(validDate, validObs, "golden_hour", { solarStateProvider: badProviders[9]! });
    for (const r of [rNoon, rEv, rTw, rLw]) {
      expect(!r.ok && r.code === "invalid_solar_state").toBe(true);
    }
  });

  it("exercises root-finding, boundary extrema, exact grid zeroes, and 1D interval algebra", () => {
    // Exact zero at bracket endpoints
    expect(brentRoot((x) => x - 2, 2, 5, 0, 3)).toBe(2);
    expect(brentRoot((x) => x - 5, 2, 5, -3, 0)).toBe(5);

    // Cubic root where inverse quadratic interpolation and secant both engage
    const root = brentRoot((x) => x * x * x - 2 * x - 5, 2, 3, -1, 16, 1e-10);
    expect(Math.abs(root - 2.0945514815)).toBeLessThan(1e-9);

    // Non-differentiable V-shaped extremum exercises golden-section fallback cleanly
    const vPeak = refineExtremumWithDerivativeBrent((x) => -Math.abs(x - 10), 0, 20, true, 1e-4);
    expect(Math.abs(vPeak.x - 10)).toBeLessThan(1e-3);

    // Local extrema right inside the first and last coarse steps
    const firstBracketPeak = findLocalExtrema((t) => -((t - 10) ** 2) + 100, 1000, 100);
    expect(firstBracketPeak.some((e) => e.kind === "max" && Math.abs(e.offsetSeconds - 10) < 0.01)).toBe(true);
    const firstBracketTrough = findLocalExtrema((t) => (t - 10) ** 2, 1000, 100);
    expect(firstBracketTrough.some((e) => e.kind === "min" && Math.abs(e.offsetSeconds - 10) < 0.01)).toBe(true);
    const lastBracketPeak = findLocalExtrema((t) => -((t - 990) ** 2) + 100, 1000, 100);
    expect(lastBracketPeak.some((e) => e.kind === "max" && Math.abs(e.offsetSeconds - 990) < 0.01)).toBe(true);
    const lastBracketTrough = findLocalExtrema((t) => (t - 990) ** 2, 1000, 100);
    expect(lastBracketTrough.some((e) => e.kind === "min" && Math.abs(e.offsetSeconds - 990) < 0.01)).toBe(true);

    // Exact zero at t = 0 (rising and setting) and exact zero at interior grid node
    const riseAtZero = findCrossingsAndAboveIntervals((t) => t, 800, { coarseStepSeconds: 100 });
    expect(riseAtZero.crossings).toEqual([{ offsetSeconds: 0, direction: "rise" }]);
    const setAtZero = findCrossingsAndAboveIntervals((t) => -t, 800, { coarseStepSeconds: 100 });
    expect(setAtZero.crossings).toEqual([{ offsetSeconds: 0, direction: "set" }]);
    const exactGridCross = findCrossingsAndAboveIntervals((t) => (t - 200) * (500 - t), 800, {
      coarseStepSeconds: 100,
    });
    expect(exactGridCross.crossings.map((c) => c.direction)).toEqual(["rise", "set"]);
    expect(exactGridCross.aboveSeconds).toBeCloseTo(300, 3);

    // Grazing peak and grazing trough strictly inside the first and last coarse steps
    const earlyGrazingPeak = findCrossingsAndAboveIntervals(
      (t) => 1 - ((t - 50) / 10) ** 2,
      1000,
      { coarseStepSeconds: 100 },
    );
    expect(earlyGrazingPeak.crossings.map((c) => c.direction)).toEqual(["rise", "set"]);
    expect(earlyGrazingPeak.aboveSeconds).toBeCloseTo(20, 2);

    const lateGrazingTrough = findCrossingsAndAboveIntervals(
      (t) => ((t - 950) / 10) ** 2 - 1,
      1000,
      { coarseStepSeconds: 100 },
    );
    expect(lateGrazingTrough.crossings.map((c) => c.direction)).toEqual(["set", "rise"]);
    expect(lateGrazingTrough.aboveSeconds).toBeCloseTo(980, 2);

    // Explicit dut1Seconds and deltaTProvider UT1 policies in sunPosition and multi-day sunEvents
    const withDut1 = sunPosition("2025-06-21T12:00:00Z", validObs, { dut1Seconds: 0.05 });
    const withDeltaT = sunPosition("2025-06-21T12:00:00Z", validObs, {
      deltaTProvider: espenakMeeus2006DeltaT,
    });
    const multiDayDeltaT = sunEvents(
      { startUtc: "2025-06-20T00:00:00Z", endUtc: "2025-06-23T00:00:00Z" },
      validObs,
      { deltaTProvider: espenakMeeus2006DeltaT },
    );
    expect(withDut1.ok && withDeltaT.ok && multiDayDeltaT.ok).toBe(true);
    if (withDut1.ok && withDeltaT.ok) {
      expect(withDut1.metadata.siderealTimeModel).toContain("explicit DUT1");
      expect(withDeltaT.metadata.siderealTimeModel).toContain(espenakMeeus2006DeltaT.model);
    }

    // Merge, intersect, subtract interval sets
    expect(mergeIntervals([{ start: 5, end: 10 }, { start: 1, end: 5 }, { start: 12, end: 12 }])).toEqual([
      { start: 1, end: 10 },
    ]);
    expect(
      intersectTwoIntervalSets(
        [{ start: 0, end: 10 }, { start: 20, end: 30 }],
        [{ start: 5, end: 25 }],
      ),
    ).toEqual([
      { start: 5, end: 10 },
      { start: 20, end: 25 },
    ]);
    expect(
      subtractIntervalSets(
        [{ start: 0, end: 100 }],
        [{ start: 20, end: 30 }, { start: 60, end: 80 }],
      ),
    ).toEqual([
      { start: 0, end: 20 },
      { start: 30, end: 60 },
      { start: 80, end: 100 },
    ]);
    expect(subtractIntervalSets([{ start: 10, end: 20 }], [])).toEqual([{ start: 10, end: 20 }]);
  });
});
