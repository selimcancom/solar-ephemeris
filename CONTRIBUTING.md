# Contributing to @selimcan/solar-ephemeris

Thank you for contributing to `@selimcan/solar-ephemeris`.

## Development Setup

Requirements:
- Node.js `>= 20.0.0`
- `pnpm` or `npm`

Install dependencies and run all local checks:

```bash
pnpm install
pnpm run typecheck
pnpm run lint
pnpm run build
pnpm run test:coverage
```

## Engineering and Clean-Room Rules

1. **Clean-room implementations only:** Do not copy source code from GPL/LGPL, proprietary, or unattributed third-party libraries. Implement algorithms directly from published standards or primary scientific references.
2. **Primary-source verification:** Numerical or behavioral changes must include tests verified against primary references (NASA/JPL Horizons DE441 solar positions, USNO rstt/oneday tables, IMCCE VSOP87D).
3. **Structured errors:** Public APIs validate untrusted input and return discriminated error results (`ok: false`) rather than throwing on invalid input.
4. **Runtime portability:** Keep core exports pure TypeScript ESM (`"sideEffects": false`) with zero Node-only built-ins outside explicit `./node` subpaths.
5. **Documentation:** Update `README.md`, `CHANGELOG.md`, and `THIRD_PARTY_NOTICES.md` (when data tables change) alongside code changes.

## Pull Request Checklist

- `typecheck`, `lint`, `build`, and `test:coverage` pass locally with zero warnings.
- New edge cases or bug fixes include targeted regression tests.
- Public API changes keep TypeScript declarations strict and documented with units and sign conventions.
