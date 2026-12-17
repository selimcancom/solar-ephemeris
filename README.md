# @selimcan/solar-ephemeris

High-precision, offline TypeScript ESM library for solar position, sunrise/sunset, solar noon and nadir, civil/nautical/astronomical twilight, and photography light windows (golden hour, blue hour, and custom altitude/azimuth queries).

## What Problem This Solves

Most lightweight JavaScript sun libraries approximate solar longitude to 0.01 deg (36 arcsec), skip polar grazing contacts when stepping by coarse intervals, assume local machine timezones, or return `NaN` / `Invalid Date` during midnight sun and polar night.

`@selimcan/solar-ephemeris` provides a pure, deterministic, clear-sky astronomical horizon engine that:

- Evaluates apparent solar coordinates from a truncated VSOP87D Earth series (216 periodic terms) with light-time/stellar aberration, IERS Conventions (2010) lunisolar nutation (47 terms), IAU 2006 mean obliquity, and WGS-84 diurnal parallax (`< 0.1 arcsec` geocentric residual vs NASA/JPL Horizons DE441 in 2025, `< 0.5 arcsec` across 1800-2200).
- Operates on explicit half-open UTC intervals `[startUtc, endUtc)` (so 23-hour spring-forward days, 25-hour fall-back days, leap-second days, and multi-day ranges work without timezone ambiguity) as well as UTC civil date shorthand `{ year, month, day }`.
- Uses adaptive coarse scanning with 3-point and boundary extremum detection plus Brent root-finding (`< 0.01 s` crossing precision, `< 0.05 s` transit precision) so brief grazing polar horizon contacts are never stepped over.
- Reports expected non-occurrences as explicit discriminated statuses (`"rises_and_sets" | "rises_only" | "sets_only" | "always_above" | "always_below"`) instead of throwing or returning `NaN`.
- Supports pluggable custom geocentric ephemerides via `solarStateProvider` for callers who need external JPL SPK kernels.

> **Physical Scope Disclaimer:** Clear-sky astronomical horizon model only; does not model cloud cover, local terrain or building obstructions, atmospheric aerosols, or photovoltaic energy yield.

## Install

```bash
npm install @selimcan/solar-ephemeris
```

## Quick Start (Offline)

```ts
import { sunEvents, sunPosition } from "@selimcan/solar-ephemeris";

const izmir = {
  latitudeDeg: 38.4237,
  longitudeDeg: 27.1428,
  elevationMeters: 0,
};

// Apparent topocentric Sun position at 2025-06-21T09:00:00Z
const pos = sunPosition("2025-06-21T09:00:00Z", izmir);

// Sunrise, solar noon, sunset, and daylight over local UTC+3 day [2025-06-20T21:00:00Z, 2025-06-21T21:00:00Z)
const events = sunEvents(
  { startUtc: "2025-06-20T21:00:00Z", endUtc: "2025-06-21T21:00:00Z" },
  izmir,
);

if (pos.ok && events.ok) {
  console.log({
    apparentAltitudeDeg: Number(pos.apparentAltitudeDeg.toFixed(4)),
    azimuthDeg: pos.azimuthDeg === null ? null : Number(pos.azimuthDeg.toFixed(4)),
    sunriseUtc: events.rises[0]?.utcIso,
    solarNoonUtc: events.solarNoons[0]?.utcIso,
    sunsetUtc: events.sets[0]?.utcIso,
    daylightSeconds: Number(events.daylightSeconds.toFixed(1)),
  });
}
```

Exact output:

```json
{
  "apparentAltitudeDeg": 68.3753,
  "azimuthDeg": 128.544,
  "sunriseUtc": "2025-06-21T02:47:47.882Z",
  "solarNoonUtc": "2025-06-21T10:13:16.178Z",
  "sunsetUtc": "2025-06-21T17:38:44.204Z",
  "daylightSeconds": 53456.3
}
```

## Usage Examples

### Twilight Bands and Custom Altitude Thresholds

```ts
import { twilight } from "@selimcan/solar-ephemeris";

const izmir = { latitudeDeg: 38.4237, longitudeDeg: 27.1428 };
const tw = twilight(
  { startUtc: "2025-06-20T21:00:00Z", endUtc: "2025-06-21T21:00:00Z" },
  izmir,
  {
    customThresholds: [
      { name: "fajr_15", thresholdDeg: -15, upperThresholdDeg: -12 },
    ],
  },
);

if (tw.ok) {
  console.log({
    civilDawnUtc: tw.civil.dawns[0]?.utcIso,
    civilDuskUtc: tw.civil.dusks[0]?.utcIso,
    nauticalStatus: tw.nautical.status,
    astronomicalStatus: tw.astronomical.status,
  });
}
```

Output:

```json
{
  "civilDawnUtc": "2025-06-21T02:16:01.616Z",
  "civilDuskUtc": "2025-06-21T18:10:30.402Z",
  "nauticalStatus": "rises_and_sets",
  "astronomicalStatus": "rises_and_sets"
}
```

### Real Polar Edge Case: Tromso Midnight Sun and North-Wrapping Light Windows

In Tromso (`69.6492 deg N, 18.9553 deg E`) on the June solstice, the Sun never sets (`status: "always_above"`, `daylightSeconds: 86400`), yet it dips down to `+3.2 deg` altitude right over due North (`0 deg` azimuth), producing a continuous golden-hour window crossing the `350 deg` to `10 deg` wrap-around boundary:

```ts
import { lightWindows, sunEvents } from "@selimcan/solar-ephemeris";

const tromso = { latitudeDeg: 69.6492, longitudeDeg: 18.9553 };

const midnightSun = sunEvents({ year: 2025, month: 6, day: 21 }, tromso);
const northGolden = lightWindows({ year: 2025, month: 6, day: 21 }, tromso, {
  preset: "golden_hour",
  azimuthRange: { startDeg: 350, endDeg: 10 },
  minDurationSeconds: 1800,
});

if (midnightSun.ok && northGolden.ok) {
  console.log({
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
  });
}
```

Exact output:

```json
{
  "status": "always_above",
  "rises": 0,
  "sets": 0,
  "daylightSeconds": 86400,
  "northGoldenWindow": {
    "startUtcIso": "2025-06-21T22:02:34.060Z",
    "endUtcIso": "2025-06-21T23:29:42.085Z",
    "durationSeconds": 5228
  }
}
```

### Observer Elevation Dip, Dynamic Semidiameter, Refraction, and Custom Ephemeris

```ts
import { sunEvents, sunPosition, type SolarStateProvider } from "@selimcan/solar-ephemeris";

const mountain = { latitudeDeg: 38.4237, longitudeDeg: 27.1428, elevationMeters: 1600 };

// Horizon dip (-1.76/60 * sqrt(1600) = -1.1733 deg) is enabled by default for horizon crossings
const withDip = sunEvents({ year: 2025, month: 6, day: 21 }, mountain, {
  semidiameterMode: "dynamic",
  refraction: { model: "bennett", pressureHpa: 835, temperatureC: 5 },
});

// Plug in a custom external ephemeris (for example a JPL DE440/DE441 SPK wrapper)
const customProvider: SolarStateProvider = ({ jdTdb }) => {
  // Replace with your external SPK evaluation at jdTdb
  void jdTdb;
  return {
    rightAscensionDeg: 90.2687,
    declinationDeg: 23.4425,
    apparentEclipticLongitudeDeg: 90.246,
    distanceAu: 1.01618,
  };
};

const spkPos = sunPosition("2025-06-21T09:00:00Z", mountain, {
  solarStateProvider: customProvider,
});
```

## API Reference

### Constants and Presets

- `SOLAR_THRESHOLDS`:
  - `sunriseUpperLimbDeg`: `-50 / 60` (`-0.833333...` deg; `-34'` standard refraction minus `16'` mean semidiameter)
  - `geometricCenterDeg`: `0` deg
  - `civilTwilightDeg`: `-6` deg
  - `nauticalTwilightDeg`: `-12` deg
  - `astronomicalTwilightDeg`: `-18` deg
- `GOLDEN_HOUR_DEFAULT`: `{ name: "golden_hour", minAltitudeDeg: -4, maxAltitudeDeg: 6 }`
- `BLUE_HOUR_DEFAULT`: `{ name: "blue_hour", minAltitudeDeg: -6, maxAltitudeDeg: -4 }`
- `computeElevationDipDeg(elevationMeters)`: returns `-1.76 / 60 * Math.sqrt(Math.max(0, elevationMeters))` in degrees.

### Functions

| Function | Signature | Summary |
| --- | --- | --- |
| `sunPosition` | `sunPosition(instant, observer, options?)` | Geocentric apparent RA/Dec/ecliptic longitude, distance (AU), dynamic semidiameter (`asin(695700 / distanceKm)`), equation of time (s), and WGS-84 topocentric geometric/apparent altitude, refraction, hour angle, and azimuth (`null` at zenith/nadir `\|alt\| >= 90 - 1e-11`). |
| `solarNoon` | `solarNoon(interval, observer, options?)` | Finds exact upper transits (`solarNoon`, `solarNoons`) and lower transits (`solarNadir`, `solarNadirs`) inside `[startUtc, endUtc)` using golden-section narrowing and derivative Brent root-finding (`< 0.05 s`). Supports `definition: "altitude_extremum"` (default) and `"meridian"`. |
| `sunEvents` | `sunEvents(interval, observer, options?)` | Ordered `rises`, `sets`, `solarNoons`, `solarNadirs`, `daylightIntervals`, `daylightSeconds`, and `status` over any half-open UTC interval `[startUtc, endUtc)` or UTC date `{ year, month, day }`. Supports `threshold: "upper_limb" \| "center"`, explicit `thresholdDeg`, `semidiameterMode: "standard" \| "dynamic"`, and `includeElevationDip`. |
| `twilight` | `twilight(interval, observer, options?)` | Computes `civil`, `nautical`, `astronomical`, and optional `customThresholds` bands with `dawns`, `dusks`, `aboveIntervals`, `bandIntervals`, `aboveSeconds`, `bandSeconds`, and explicit per-band `status`. |
| `lightWindows` | `lightWindows(interval, observer, query, options?)` | Finds exact contiguous UTC windows matching `"golden_hour"`, `"blue_hour"`, or custom `{ preset?, minAltitudeDeg?, maxAltitudeDeg?, azimuthRange?, minDurationSeconds?, altitudeMode? }` with wrap-around azimuth support (`{ startDeg: 350, endDeg: 10 }`) and strict per-window contiguous duration filtering. |

### Units and Conventions

- `latitudeDeg`: `[-90, 90]`, North positive.
- `longitudeDeg`: `[-180, 180]`, East positive.
- `elevationMeters`: `[-500, 100000]`, meters above mean sea level (default `0`).
- `azimuthDeg`: `[0, 360)` clockwise from true North (`0` North, `90` East, `180` South, `270` West), or `null` within `1e-11` deg of zenith or nadir.
- `geometricAltitudeDeg`, `apparentAltitudeDeg`: `[-90, 90]` degrees above the mathematical horizon.
- `hourAngleDeg`: `[-180, 180)` degrees (negative before upper transit, positive after).
- `distanceAu`: astronomical units (`1 AU = 149,597,870.7 km`).
- `angularSemidiameterDeg`: degrees (`asin(695700 / distanceKm)`).
- `equationOfTimeSeconds`: apparent solar time minus mean solar time in seconds.
- Intervals: half-open `[startUtc, endUtc)` so consecutive days tile cleanly with zero duplicate or missing boundary crossings.

### Error Codes and Recovery

All public functions return discriminated unions (`{ ok: true, ... } | { ok: false, code, message }`) and never throw for invalid inputs or non-occurring solar events.

| Error Code | Cause | Recovery |
| --- | --- | --- |
| `invalid_instant` | Malformed ISO string, missing `Z`/`+/-HH:MM` UTC designator, impossible date, or non-finite JD. | Supply a valid UTC ISO-8601 string with `Z`, a valid `CivilDateTimeInput`, or finite `{ jdUtc }` / `{ twoPartUtc }`. |
| `invalid_interval` | `endUtc <= startUtc`, invalid civil date shorthand, or missing start/end fields. | Ensure `endUtc` is strictly after `startUtc`. |
| `interval_too_large` | Interval span exceeds `MAX_INTERVAL_DAYS` (3660 days / 10 years). | Split multi-decade queries into chunks of 10 years or less. |
| `invalid_observer` | Non-finite or out-of-range latitude (`[-90, 90]`), longitude (`[-180, 180]`), or elevation (`[-500, 100000]`). | Clamp or validate observer coordinates before calling. |
| `invalid_refraction` | Unsupported model name or out-of-range `pressureHpa` (`[0, 2000]`) / `temperatureC` (`[-100, 100]`). | Pass `"none"`, `"saemundsson"`, `"bennett"`, or valid atmospheric values. |
| `invalid_threshold` | Non-finite or out-of-range `thresholdDeg` (`[-90, 90]`), invalid mode, or duplicate/empty custom twilight name. | Use finite thresholds in `[-90, 90]` with unique non-empty names. |
| `invalid_query` | Unknown preset, `minAltitudeDeg > maxAltitudeDeg`, `minDurationSeconds < 0`, or invalid/zero-width `azimuthRange`. | Fix query bounds so `minAltitudeDeg <= maxAltitudeDeg`, `minDurationSeconds >= 0`, and `startDeg !== endDeg`. |
| `invalid_solar_state` | Custom `solarStateProvider` threw or returned non-finite/out-of-range fields or `distanceAu <= 0`. | Validate the return payload of your `solarStateProvider`. |
| `time_scale_error` | Time-scale conversion error from `@selimcan/astronomy-calendar` (for example non-finite `dut1Seconds` or `strictCoverage: true` outside published leap-second/Delta-T coverage). | Provide finite `dut1Seconds`, update `leapSecondProvider`/`deltaTProvider`, or set `strictCoverage: false`. |

## Accuracy and Verification

Verified offline in `test/reference-verification.test.ts` against primary public-domain reference outputs from NASA/JPL Horizons (DE441) and the U.S. Naval Observatory (`rstt/oneday`):

| Reference Source | Quantity | Samples | Median Residual | Max Residual | Notes |
| --- | --- | --- | --- | --- | --- |
| NASA/JPL Horizons DE441 | Geocentric apparent RA*cos(Dec), Dec, Ecliptic Lon (2025) | 6 | `0.052 arcsec` | `0.086 arcsec` | Built-in VSOP87D (216 terms) + IERS 2010 nutation |
| NASA/JPL Horizons DE441 | Geocentric Earth-Sun distance (2025) | 2 | `1.43e-7 AU` | `2.17e-7 AU` | ~32 km max error |
| NASA/JPL Horizons DE441 | Topocentric apparent Alt & Az at Izmir (2025-06-21) | 4 | `0.00020 deg` | `0.00055 deg` | Includes WGS-84 parallax + Saemundsson refraction |
| USNO `rstt/oneday` | Sunrise, sunset, upper/lower transit, civil dawn/dusk across Equator, Izmir, New York, Tromso | 24 | `15.61 s` | `30.40 s` | USNO rounds `HH:MM` to nearest minute (+/-30 s floor); 24/24 exact minute matches |
| Built-in VSOP87D vs full `VSOP87D.ear` | Heliocentric longitude truncation error (1800-2200) | 401 | `< 0.1 arcsec` | `0.249 arcsec` | Valid across 1800-2200 (and `< 0.25 arcsec` over 1500-2500) |

## Runtime Compatibility

Pure ESM (`"type": "module"`, `"sideEffects": false`) with zero Node-only APIs, zero DOM access, zero network calls, and zero ambient clock or timezone reads:

- Node.js `>= 20.0.0`
- Modern browsers (Chromium, Firefox, Safari)
- Cloudflare Workers and Web WinterCG edge runtimes
- Deno and Bun

## Updating Time-Scale and Ephemeris Data

- **Leap seconds and Delta-T:** Pass updated `leapSecondProvider`, `deltaTProvider`, or live IERS Bulletin A `dut1Seconds` directly in `options`, or upgrade `@selimcan/astronomy-calendar`.
- **External high-order planetary ephemeris:** Pass a custom `solarStateProvider` callback in `options` without waiting for a library release.
- **Bundled VSOP87D / IERS 2010 tables:** Derived from static published catalogs (IMCCE `VSOP87D.ear` and IERS Technical Note No. 36 Tables 5.3a/5.3b); see `THIRD_PARTY_NOTICES.md`.

## License and Changelog

- License: [MIT](./LICENSE)
- Changelog: [CHANGELOG.md](./CHANGELOG.md)
- Scientific Data Notices: [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)

## Related Packages

Part of the clean-room astronomy and timekeeping TypeScript library suite by Selimcan Yazilim:

| Package | Scope |
| --- | --- |
| [`@selimcan/historical-timezone`](https://github.com/selimcancom/historical-timezone) | Deterministic IANA historical timezone wall-clock resolver, TZif parser, offset/transition engine, and civil-day interval calculator. |
| [`@selimcan/astronomy-calendar`](https://github.com/selimcancom/astronomy-calendar) | Astronomical calendar conversions, two-part Julian Dates, explicit historical cutover policies, and UTC/TAI/TT/UT1/TDB time scale transforms. |
| [`@selimcan/sky-geometry`](https://github.com/selimcancom/sky-geometry) | Pure TypeScript astronomical coordinate transforms, atmospheric refraction models, and sky map projections. |
| [`@selimcan/spk-reader`](https://github.com/selimcancom/spk-reader) | Zero-dependency random-access reader for NAIF DAF/SPK Type 2 and Type 3 Chebyshev ephemeris kernels. |
| [`@selimcan/celestial-mechanics`](https://github.com/selimcancom/celestial-mechanics) | Ephemeris evaluation, IAU 2006/2000B reference frame reduction, astrometric/apparent observation, and passage search. |
| [`@selimcan/lunar-ephemeris`](https://github.com/selimcancom/lunar-ephemeris) | Offline lunar ephemeris (ELP-2000/82), WGS-84 topocentric parallax, phase root-finding, moonrise/moonset/transit events, and moonless windows. |
| [`@selimcan/eclipse-geometry`](https://github.com/selimcancom/eclipse-geometry) | Offline solar and lunar eclipse search, local Besselian contact calculations, visibility intervals, central path generation, and antimeridian-safe GeoJSON export. |

## Security and Contributing

- Security policy and vulnerability reporting: [SECURITY.md](https://github.com/selimcancom/solar-ephemeris/blob/main/SECURITY.md)
- Contribution guidelines: [CONTRIBUTING.md](https://github.com/selimcancom/solar-ephemeris/blob/main/CONTRIBUTING.md)
- Code of conduct: [CODE_OF_CONDUCT.md](https://github.com/selimcancom/solar-ephemeris/blob/main/CODE_OF_CONDUCT.md)
