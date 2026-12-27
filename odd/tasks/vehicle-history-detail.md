# Vehicle history detail
Only the existing vehicle history event detail in `app_movil`. Reuse existing controls and formatting. No backend changes, worktrees, outgoing link-from-expense feature, or whole-app design audit.

## Specs
- S1 — “El 1er card perfecto, fecha kiloometra y los litros! (Litros con 2 decimales nada mas!)”
- S2 — “Bs 3.790,00 (dos decimales)” / “SI quieres mostrar el monto en bs y USD bien, pero muestralo en el 1er card en bs y su equivalente pero marcando con que se pago”
- S3 — “deja "Gasto registrado" no hace falta mas! y que al clickear me permita ir a la vista detalle de ese!”
- S4 — “EL mensaje de gasto vinculado esta de mas!” / “Importe observado .... ESTA DE MAS” / “La tasa, de mas” / “FInanzas importe actual? de nuevo mas informacion redunndante” / “Proyection'?????? para que es eso? el mensaje al final?????? "Para cambiar monto, cuenta"??????? eso para que!?”
- S5 — “Haz lo del detalle de vehiculos! y luego iremos con vincular a vehiculo y luego auditaremos toda la app vista por vista por el diseño!”

## Tasks
- T1 [S1–S5] — Simplify detail summary and reuse the normal transaction-detail link; preserve existing safety/recovery and untouched flows. Commit: pending.
- T2 [S1–S5] — Verify public detail and actions, no-cost/deleted/link states, and mobile build when available.

## Log
- L1: “Haz lo del detalle de vehiculos! y luego iremos con vincular a vehiculo y luego auditaremos toda la app vista por vista por el diseño!”
- L2: Present amount and real paid account currency from compatible stored snapshot facts, with equivalent only when on the same recorded basis and present. Never project it with a new rate or present missing/mismatched values as known. Active valid link opens existing transaction; unlinked/deleted states preserve only meaningful actions/warnings. No balance or snapshot writes from viewing. Do not remove pending recovery, explicit unlink/relink, or no-cost behavior.
