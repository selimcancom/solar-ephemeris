# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| 1.x | Yes |

## Runtime Security Model

- `@selimcan/solar-ephemeris` runs offline with zero outbound network requests, zero telemetry, and zero credential handling.
- Depends only on @selimcan/astronomy-calendar and @selimcan/sky-geometry.
- All public APIs validate caller inputs and return structured error objects instead of throwing on malformed inputs.

## Reporting a Vulnerability

Please do not open a public GitHub issue for suspected security vulnerabilities (for example, denial-of-service parsing loops, memory exhaustion on untrusted input, or prototype pollution).

Send a private report to `info@selimcan.com` with:
- Package name and exact version (`@selimcan/solar-ephemeris@x.y.z`)
- Runtime environment (Node.js version, browser, or edge runtime)
- Minimal reproduction input and observed impact

We aim to acknowledge reports within 72 hours and coordinate a fix and disclosure timeline with the reporter.
