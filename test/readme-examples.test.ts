import { describe, expect, it } from "vitest";
import { lightWindows, sunEvents, sunPosition, twilight } from "../src/index.js";

describe("README.md code examples verification", () => {
  it("reproduces the Quick Start example output verbatim", () => {
    const izmir = {
      latitudeDeg: 38.4237,
      longitudeDeg: 27.1428,
      elevationMeters: 0,
    };

    const pos = sunPosition("2025-06-21T09:00:00Z", izmir);
    const events = sunEvents(
      { startUtc: "2025-06-20T21:00:00Z", endUtc: "2025-06-21T21:00:00Z" },
      izmir,
    );

    expect(pos.ok).toBe(true);
    expect(events.ok).toBe(true);
    if (!pos.ok || !events.ok) {
      return;
    }

    expect({
      apparentAltitudeDeg: Number(pos.apparentAltitudeDeg.toFixed(4)),
      azimuthDeg: pos.azimuthDeg === null ? null : Number(pos.azimuthDeg.toFixed(4)),
      sunriseUtc: events.rises[0]?.utcIso,
      solarNoonUtc: events.solarNoons[0]?.utcIso,
      sunsetUtc: events.sets[0]?.utcIso,
      daylightSeconds: Number(events.daylightSeconds.toFixed(1)),
    }).toEqual({
      apparentAltitudeDeg: 68.3753,
      azimuthDeg: 128.544,
      sunriseUtc: "2025-06-21T02:47:47.882Z",
      solarNoonUtc: "2025-06-21T10:13:16.178Z",
      sunsetUtc: "2025-06-21T17:38:44.204Z",
      daylightSeconds: 53456.3,
    });
  });

  it("reproduces the Twilight example output verbatim", () => {
    const izmir = { latitudeDeg: 38.4237, longitudeDeg: 27.1428 };
    const tw = twilight(
      { startUtc: "2025-06-20T21:00:00Z", endUtc: "2025-06-21T21:00:00Z" },
      izmir,
      {
        customThresholds: [{ name: "fajr_15", thresholdDeg: -15, upperThresholdDeg: -12 }],
      },
    );

    expect(tw.ok).toBe(true);
    if (!tw.ok) {
      return;
    }

    expect({
      civilDawnUtc: tw.civil.dawns[0]?.utcIso,
      civilDuskUtc: tw.civil.dusks[0]?.utcIso,
      nauticalStatus: tw.nautical.status,
      astronomicalStatus: tw.astronomical.status,
    }).toEqual({
      civilDawnUtc: "2025-06-21T02:16:01.616Z",
      civilDuskUtc: "2025-06-21T18:10:30.402Z",
      nauticalStatus: "rises_and_sets",
      astronomicalStatus: "rises_and_sets",
    });
  });

  it("reproduces the Tromso Midnight Sun & North-Wrapping Light Windows example verbatim", () => {
    const tromso = { latitudeDeg: 69.6492, longitudeDeg: 18.9553 };

    const midnightSun = sunEvents({ year: 2025, month: 6, day: 21 }, tromso);
    const northGolden = lightWindows({ year: 2025, month: 6, day: 21 }, tromso, {
      preset: "golden_hour",
      azimuthRange: { startDeg: 350, endDeg: 10 },
      minDurationSeconds: 1800,
    });

    expect(midnightSun.ok).toBe(true);
    expect(northGolden.ok).toBe(true);
    if (!midnightSun.ok || !northGolden.ok) {
      return;
    }

    expect({
      status: midnightSun.status,
      rises: midnightSun.rises.length,
      sets: midnightSun.sets.length,
      daylightSeconds: midnightSun.daylightSeconds,
      northGoldenWindow: northGolden.windows[0]
        ? {
            startUtcIso: northGolden.windows[0].startUtcIso,
            endUtcIso: northGolden.windows[0].endUtcIso,
            durationSeconds: Number(northGolden.windows[0].durationSeconds.toFixed(1)),
          }
        : null,
    }).toEqual({
      status: "always_above",
      rises: 0,
      sets: 0,
      daylightSeconds: 86400,
      northGoldenWindow: {
        startUtcIso: "2025-06-21T22:02:34.060Z",
        endUtcIso: "2025-06-21T23:29:42.085Z",
        durationSeconds: 5228,
      },
    });
  });
});
