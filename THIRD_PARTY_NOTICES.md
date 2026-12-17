# Third-Party Scientific Data and Reference Notices

`@selimcan/solar-ephemeris` is a clean-room TypeScript implementation under the MIT License (`LICENSE`) built directly from published astronomical theories and international physical standards.

## 1. VSOP87D Earth Heliocentric Series

- Source: Bretagnon, P., & Francou, G. (1988), "Planetary theories in rectangular and spherical variables. VSOP87 solutions", *Astronomy and Astrophysics*, 202, 309-315.
- Primary archive: Institut de Mecanique Celeste et de Calcul des Ephemerides (IMCCE / Observatoire de Paris), `ftp://ftp.imcce.fr/pub/ephem/planets/vsop87/` (`VSOP87D.ear`).
- License / Status: Published scientific mathematical ephemeris series openly distributed by IMCCE for scientific and software computation with author attribution.
- Usage: Truncated periodic series coefficients for Earth heliocentric ecliptic longitude (`L`), latitude (`B`), and radius vector (`R`) in `src/vsop87d-earth.ts`.

## 2. IERS Conventions (2010) Nutation Series (IAU 2000_R06) and Fundamental Arguments

- Source: Petit, G., & Luzum, B. (eds.) (2010), *IERS Conventions (2010)*, IERS Technical Note No. 36, Chapter 5, Tables 5.3a and 5.3b; lunisolar fundamental arguments from Simon, J.-L., Bretagnon, P., Chapront, J., Chapront-Touze, M., Francou, G., & Laskar, J. (1994), *Astronomy and Astrophysics*, 282, 663-683.
- Primary archive: International Earth Rotation and Reference Systems Service (IERS) Conventions Center (`https://iers-conventions.obspm.fr/`).
- License / Status: Published international astronomical standard coefficients openly usable with citation. This library is an independent TypeScript implementation and is neither distributed by nor endorsed by the IERS Conventions Center.
- Usage: Truncated lunisolar nutation coefficients (`deltaPsi`, `deltaEps`) in `src/nutation.ts`.

## 3. Verification Reference Values (Test Suite Only, Not Shipped in `dist`)

- NASA/JPL Horizons On-Line Ephemeris System (DE441), Solar System Dynamics Group, Jet Propulsion Laboratory (`https://ssd.jpl.nasa.gov/horizons/`). U.S. Government / NASA public-domain verification values used in `test/` only.
- U.S. Naval Observatory (USNO) Astronomical Applications Department `rstt/oneday` API (`https://aa.usno.navy.mil/`). U.S. Government public-domain verification values used in `test/` only.
