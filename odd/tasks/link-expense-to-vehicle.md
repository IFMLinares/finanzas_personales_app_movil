# Link an existing expense to a vehicle from its detail
Use the existing mobile checkout/feature branch, standard movement detail and standard Vehicle register wizard. No backend changes, automatic writes, worktrees, publishing, or whole-app audit.

## Specs
- S1 — “Hagamos el punto uno de vincular a vechilo” / “Haz la parte de vincular a vehiculo”
- S2 — “es para vincular un gasto para no regitrar uno nuevo”
- S3 — “esto tiene un contra y es que luego no podriamos añadir registros sin costo no?”

## Tasks
- T1 [S1–S3] — Add expense-detail entry, existing shared vehicle selection, and scoped prefilled Vehicle form wired only to existing-expense operation. Commit: pending.
- T2 [S1–S3] — Independently verify normal/ineligible/stale/back, conditional warnings, one financial mutation via the existing vehicle link with no new expense/balance effect, and Android bundle. Commit: pending.

## Log
- L1: “Haz la parte de vincular a vehiculo”
- L2: Accepted prior design: from normal detail tap “Vincular a vehículo”; choose a vehicle and type of register, fill required data such as fuel liters, use transaction date and paid amount from the selected expense. Confirm explicitly, preserve source expense and balance, do not infer vehicle/category links. “Sin costo” stays in ordinary vehicle wizard; this entry is existing-expense only.
- L3: Reuse the shared `SelectModal`, existing vehicle list service, existing create history route, `useVehicleFinancialOperation` + pending/retry/recovery, and `mode: existing_expense`. Carry only an opaque user/vehicle/server-scoped token in navigation (alongside normal route id), reject lost/stale/mismatched context instead of falling back silently to the normal new-expense wizard. Server remains authority on current expense eligibility and duplicate links. No changes to backend or financial write service contracts.
