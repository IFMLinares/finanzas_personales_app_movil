# Synthetic-only Bancamiga preview over development HTTP
Local mobile follow-up for backend issue #3, on Expo SDK 58. No real statement over the new route, no network configuration or delivery changes.

## Specs

- S1 — “La conexion requiere https. No se enviara el archivo” / “en local no tenemos https! en el server tampoco tenemos dominio aun!”
- S2 — “Prueba sintética por HTTP en desarrollo” / “Mantenemos Tailscale sin cambios y preparo una excepción de desarrollo para un único origen explícito de prueba. No se habilita HTTP en producción ni se usan extractos reales.”

## Tasks

- T1 [S1–S2] — Explicitly enabled demo preview sends only the embedded synthetic statement, never a document-picker file. Commit: the implementation commit introducing this task file.
- T2 [S1–S2] — Original upload isolation, opt-in, origin boundaries and no persistence verified with synthetic probes; native review pending. Commit: inherits T1.

## Log

- L1: “La conexion requiere https. No se enviara el archivo” / “en local no tenemos https! en el server tampoco tenemos dominio aun!”
- L2: After seeing the HTTPS guard, user chose “Prueba sintética por HTTP en desarrollo”. Keep Tailscale, services, production/data, and original worktrees untouched. New worktree branches from 168be01.
- L3: Expo SDK58 native multipart conversion accepts a compact object with `bytes()` plus name/type; Web can use Blob. No need for a file picker, temporary user path, extra dependency, or a relaxed resolver for normal files. Treat the explicitly opted-in exact dev API URL as the only demo target; a private-range address alone grants nothing.
- L4: The isolated TypeScript gate and the 34 focused tests passed. The installed SDK58 worktree passed all 193 Bancamiga/Binance/system tests. Independent probes confirmed the split between normal and demo file transport; two independent probe harness limitations were checked structurally, not reported as passing tests. No real device, Tailscale network, or backend was exercised. Keep documentation, tests, and source in one security-gated unit even if it exceeds the advisory line size.
