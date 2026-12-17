import { signedDeltaDegrees } from "@selimcan/sky-geometry";
import { describe, expect, it } from "vitest";
import {
  BLUE_HOUR_DEFAULT,
  GOLDEN_HOUR_DEFAULT,
  lightWindows,
  sunPosition,
} from "../src/index.js";

function isAzimuthInRange(azDeg: number, startDeg: number, endDeg: number): boolean {
  if (startDeg === 0 && endDeg === 360) {
    return true;
  }
  const endNorm = endDeg === 360 ? 0 : endDeg;
  const span = (((endNorm - startDeg) % 360) + 360) % 360;
  const offset = (((azDeg - startDeg) % 360) + 360) % 360;
  return offset <= span + 0.05 || offset >= 360 - 0.05;
}

describe("lightWindows: golden hour, blue hour, azimuth wrap-around, and minDurationSeconds", () => {
  it("computes golden_hour and blue_hour presets accurately with overridable bounds", () => {
    const izmir = { latitudeDeg: 38.4237, longitudeDeg: 27.1428 };
    const date = { year: 2025, month: 6, day: 21 };

    const golden = lightWindows(date, izmir, "golden_hour");
    const blue = lightWindows(date, izmir, "blue_hour");
    const customGolden = lightWindows(date, izmir, {
      preset: "golden_hour",
      maxAltitudeDeg: 8,
    });

    expect(golden.ok && blue.ok && customGolden.ok).toBe(true);
    if (!golden.ok || !blue.ok || !customGolden.ok) {
      return;
    }

    expect(golden.query.minAltitudeDeg).toBe(GOLDEN_HOUR_DEFAULT.minAltitudeDeg);
    expect(golden.query.maxAltitudeDeg).toBe(GOLDEN_HOUR_DEFAULT.maxAltitudeDeg);
    expect(blue.query.minAltitudeDeg).toBe(BLUE_HOUR_DEFAULT.minAltitudeDeg);
    expect(blue.query.maxAltitudeDeg).toBe(BLUE_HOUR_DEFAULT.maxAltitudeDeg);

    // Mid-latitude summer day has both morning and evening golden and blue hour windows
    expect(golden.windows).toHaveLength(2);
    expect(blue.windows).toHaveLength(2);
    expect(customGolden.totalDurationSeconds).toBeGreaterThan(golden.totalDurationSeconds);

    // Verify altitude bounds inside every returned window
    for (const w of golden.windows) {
      expect(w.minAltitudeDeg).toBeGreaterThanOrEqual(GOLDEN_HOUR_DEFAULT.minAltitudeDeg - 0.01);
      expect(w.maxAltitudeDeg).toBeLessThanOrEqual(GOLDEN_HOUR_DEFAULT.maxAltitudeDeg + 0.01);
      const midIso = new Date(
        0.5 * (Date.parse(w.startUtcIso) + Date.parse(w.endUtcIso)),
      ).toISOString();
      const midPos = sunPosition(midIso, izmir);
      expect(midPos.ok).toBe(true);
      if (midPos.ok) {
        expect(midPos.apparentAltitudeDeg).toBeGreaterThan(GOLDEN_HOUR_DEFAULT.minAltitudeDeg);
        expect(midPos.apparentAltitudeDeg).toBeLessThan(GOLDEN_HOUR_DEFAULT.maxAltitudeDeg);
      }
    }
  });

  it("handles azimuth wrap-around across 0 deg North (350..10 deg) in both Arctic midnight sun and Southern Hemisphere noon", () => {
    // Case 1: Tromso midnight sun crosses due North (0 deg) around altitude +3.2 deg (right inside golden hour!)
    const tromso = { latitudeDeg: 69.6492, longitudeDeg: 18.9553 };
    const arcticNorth = lightWindows(
      { year: 2025, month: 6, day: 21 },
      tromso,
      {
        preset: "golden_hour",
        azimuthRange: { startDeg: 350, endDeg: 10 },
      },
    );
    expect(arcticNorth.ok).toBe(true);
    if (!arcticNorth.ok) {
      return;
    }
    expect(arcticNorth.windows).toHaveLength(1);
    const w = arcticNorth.windows[0]!;
    expect(w.durationSeconds).toBeGreaterThan(3000);
    expect(w.startAzimuthDeg).not.toBeNull();
    expect(w.endAzimuthDeg).not.toBeNull();
    // Sun moves clockwise: enters at ~350 deg and exits at ~10 deg
    expect(Math.abs(signedDeltaDegrees(350, w.startAzimuthDeg!))).toBeLessThan(0.05);
    expect(Math.abs(signedDeltaDegrees(10, w.endAzimuthDeg!))).toBeLessThan(0.05);

    // Midpoint should be right near 0 deg North
    const midIso = new Date(
      0.5 * (Date.parse(w.startUtcIso) + Date.parse(w.endUtcIso)),
    ).toISOString();
    const midPos = sunPosition(midIso, tromso);
    expect(midPos.ok).toBe(true);
    if (midPos.ok && midPos.azimuthDeg !== null) {
      expect(isAzimuthInRange(midPos.azimuthDeg, 350, 10)).toBe(true);
      expect(Math.abs(signedDeltaDegrees(0, midPos.azimuthDeg))).toBeLessThan(1.0);
    }

    // Case 2: Sydney (-33.8688, 151.2093) solar noon crosses due North (0 deg) counter-clockwise (from NE -> N -> NW)
    const sydney = { latitudeDeg: -33.8688, longitudeDeg: 151.2093 };
    const sydneyNorth = lightWindows(
      { year: 2025, month: 6, day: 21 },
      sydney,
      {
        minAltitudeDeg: 20,
        maxAltitudeDeg: 40,
        azimuthRange: { startDeg: 350, endDeg: 10 },
      },
    );
    expect(sydneyNorth.ok).toBe(true);
    if (!sydneyNorth.ok) {
      return;
    }
    expect(sydneyNorth.windows).toHaveLength(1);
    const sw = sydneyNorth.windows[0]!;
    // Counter-clockwise motion in Southern Hemisphere: enters at 10 deg, exits at 350 deg
    expect(Math.abs(signedDeltaDegrees(10, sw.startAzimuthDeg!))).toBeLessThan(0.05);
    expect(Math.abs(signedDeltaDegrees(350, sw.endAzimuthDeg!))).toBeLessThan(0.05);
  });

  it("filters strictly by contiguous window duration (minDurationSeconds)", () => {
    const izmir = { latitudeDeg: 38.4237, longitudeDeg: 27.1428 };
    const date = { year: 2025, month: 6, day: 21 };

    const allGolden = lightWindows(date, izmir, "golden_hour");
    expect(allGolden.ok).toBe(true);
    if (!allGolden.ok) {
      return;
    }
    expect(allGolden.windows).toHaveLength(2);
    const singleDur = allGolden.windows[0]!.durationSeconds;
    const combinedDur = allGolden.totalDurationSeconds;

    // Threshold slightly below each contiguous window keeps both
    const keepBoth = lightWindows(date, izmir, {
      preset: "golden_hour",
      minDurationSeconds: singleDur - 60,
    });
    expect(keepBoth.ok).toBe(true);
    if (!keepBoth.ok) {
      return;
    }
    expect(keepBoth.windows).toHaveLength(2);

    // Threshold above each individual window (even though below totalDurationSeconds!) returns []
    const rejectBoth = lightWindows(date, izmir, {
      preset: "golden_hour",
      minDurationSeconds: singleDur + 60,
    });
    expect(rejectBoth.ok).toBe(true);
    if (!rejectBoth.ok) {
      return;
    }
    expect(singleDur + 60).toBeLessThan(combinedDur);
    expect(rejectBoth.windows).toHaveLength(0);
    expect(rejectBoth.totalDurationSeconds).toBe(0);
  });

  it("supports standard azimuth sectors, narrow slits, geometric altitude mode, and full-circle 0..360", () => {
    const izmir = { latitudeDeg: 38.4237, longitudeDeg: 27.1428 };
    const date = { year: 2025, month: 6, day: 21 };

    // Standard morning golden hour (eastern azimuths 45..100) returns ONLY morning window
    const eastGolden = lightWindows(date, izmir, {
      preset: "golden_hour",
      azimuthRange: { startDeg: 45, endDeg: 100 },
      altitudeMode: "geometric",
    });
    expect(eastGolden.ok).toBe(true);
    if (!eastGolden.ok) {
      return;
    }
    expect(eastGolden.windows).toHaveLength(1);
    expect(eastGolden.windows[0]!.startUtcIso).toContain("T02:");

    // Narrow 2-degree azimuth slit crossing South (179..181)
    const southSlit = lightWindows(date, izmir, {
      minAltitudeDeg: 0,
      azimuthRange: { startDeg: 179, endDeg: 181 },
    });
    expect(southSlit.ok).toBe(true);
    if (!southSlit.ok) {
      return;
    }
    expect(southSlit.windows).toHaveLength(1);
    expect(southSlit.windows[0]!.durationSeconds).toBeGreaterThan(60);
    expect(southSlit.windows[0]!.durationSeconds).toBeLessThan(600);

    // Full circle 0..360 equals unconstrained golden hour
    const fullCircle = lightWindows(date, izmir, {
      preset: "golden_hour",
      azimuthRange: { startDeg: 0, endDeg: 360 },
    });
    const base = lightWindows(date, izmir, "golden_hour");
    expect(fullCircle.ok && base.ok).toBe(true);
    if (fullCircle.ok && base.ok) {
      expect(fullCircle.totalDurationSeconds).toBeCloseTo(base.totalDurationSeconds, 6);
    }

    // Zero-width altitude range (min === max) returns empty windows cleanly
    const zeroBand = lightWindows(date, izmir, { minAltitudeDeg: 10, maxAltitudeDeg: 10 });
    expect(zeroBand.ok).toBe(true);
    if (zeroBand.ok) {
      expect(zeroBand.windows).toHaveLength(0);
    }

    // Near-zenith azimuth query on Equator equinox (rapid ~180 deg azimuth sweep)
    const eqNearZenith = lightWindows(
      { year: 2025, month: 3, day: 20 },
      { latitudeDeg: 0, longitudeDeg: 0 },
      { minAltitudeDeg: 80, azimuthRange: { startDeg: 85, endDeg: 275 } },
    );
    expect(eqNearZenith.ok).toBe(true);
    if (eqNearZenith.ok) {
      expect(eqNearZenith.windows.length).toBeGreaterThanOrEqual(1);
    }
  });
});
