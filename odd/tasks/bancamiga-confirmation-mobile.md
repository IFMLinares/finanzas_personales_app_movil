# Mobile selection and confirmation for Bancamiga
Isolated Expo 58 worktree. Backend authoritative contract and both-order evidence live in `backend-worktrees/bancamiga-confirmation/odd/tasks/bancamiga-confirmation.md`. No launch or changes to the user's main/Docker until an explicit activation step.

## Specs

- S1 — “Registrar como nuevo” / “Un débito se guarda como gasto y un crédito como ingreso, con la categoría que elijas.”
- S2 — “Vincular a un movimiento existente” / “La fila del CSV queda conciliada con ese movimiento. **No se crea otro registro ni se vuelve a tocar el saldo.**” / “Dejar pendiente” / “No se guarda ni se vincula nada.”
- S3 — “**Si Bancamiga llegó primero** y ya guardaste el abono como ingreso, al confirmar la coincidencia se reemplaza ese ingreso por el lado bancario de la transferencia **en una sola operación**.”
- S4 — “Antes de confirmar, la app te muestra qué va a crear, qué va a vincular y cuánto cambia cada saldo. Y volver a subir el mismo CSV o tocar **Confirmar** dos veces no puede duplicar nada.”

## Tasks

- T0 [S1–S4] — Preserve tested read-only local-main UI as isolated baseline (byte parity except one EOF blank line, 57 tests passed). Commit: `1d4e0d5`.
- T1 [S1,S2,S4] — Mobile bank selection and explicit confirmed creation/link requests. Commit: pending.
- T2 [S3,S4] — Mobile Binance review for explicit bank-first income conversion, using the authoritative zero-bank-delta plan. Commit: pending.

## Log

- L1: “Perfecto, continua”
- L2: Mobile base is `172362f` with Expo 58 and HTTP preview, then only scoped Bancamiga files copied from local main. User-owned compact Binance history layout edits in local main remain there; any eventual activation must merge them, not overwrite the file.
- L3: Backend `671411d` handles normal bank row confirmation and `82c7674` both order guards/conversion. Use exact API from backend docs: bank reuses original multipart file+statement_sha256+JSON decisions; Binance dedicated event bank-reconciliation GET/POST validates fingerprints. Never use live API or real files in tests. No promotion of changes, data migration, or confirmation in the user's Docker.