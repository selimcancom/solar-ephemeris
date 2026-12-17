# Changelog

All notable changes to `@selimcan/solar-ephemeris` are documented in this file.

The format follows Keep a Changelog and Semantic Versioning.

## [1.0.0] - 2026-12-17

### Added

- Clean-room offline geocentric and WGS-84 topocentric solar ephemeris based on truncated VSOP87D Earth (216 periodic terms), light-time/stellar aberration, FK5 alignment, IERS Conventions (2010) lunisolar nutation (47 terms), and IAU 2006 mean obliquity (`< 0.1 arcsec` residual vs NASA/JPL Horizons DE441 in 2025, `< 0.5 arcsec` across 1800-2200).
- `sunPosition(instant, observer, options?)` returning apparent and geometric altitudes, refraction, azimuth (`null` at zenith/nadir within `1e-11` deg), geocentric RA/Dec/ecliptic longitude, Earth-Sun distance (AU), dynamic angular semidiameter, local hour angle, equation of time, and explicit `metadata`.
- `solarNoon(interval, observer, options?)` computing upper transits (`solarNoon`, `solarNoons`) and lower transits (`solarNadir`, `solarNadirs`) inside arbitrary half-open UTC intervals `[startUtc, endUtc)` or UTC civil dates via golden-section + derivative Brent root-finding (`< 0.05 s`).
- `sunEvents(interval, observer, options?)` with extremum-aware grazing contact detection, Brent root-finding (`< 0.01 s`), explicit crossing statuses (`"rises_and_sets" | "rises_only" | "sets_only" | "always_above" | "always_below"`), horizon elevation dip, standard/dynamic solar semidiameter, custom altitude thresholds, and refraction configuration.
- `twilight(interval, observer, options?)` for civil (`-6 deg`), nautical (`-12 deg`), astronomical (`-18 deg`), and custom twilight bands with dawn/dusk crossings, contiguous band windows, and per-band statuses.
- `lightWindows(interval, observer, query, options?)` supporting `"golden_hour"` (`GOLDEN_HOUR_DEFAULT`), `"blue_hour"` (`BLUE_HOUR_DEFAULT`), custom altitude bounds, clockwise azimuth sectors with 0 deg North wrap-around (`350..10`), and contiguous `minDurationSeconds` filtering.
- Pluggable `solarStateProvider` callback option across all position and event functions.
- Constants `SOLAR_THRESHOLDS`, `GOLDEN_HOUR_DEFAULT`, `BLUE_HOUR_DEFAULT`, and `computeElevationDipDeg`.
