# Bancamiga pending-row filters and confirmed-receipt hiding
First tracking slice for the user's pending-row UX: hide rows that already have a confirmed receipt (linked or created) from every CSV read surface, and add preview filters that separate P2P candidates from plain gastos so the user can process each group in order. No source edits, no database changes, no push, no switches — doc-only until the parent launches implementation.

## Specs

- S1 — «Me sigue saliendo para vincularlo! ya vincule el gasto y me sigue saliendo esta el cambio p2p a bancamiga bs 9.54$ o 10.000bs»
- S2 — «Ademas en la parte de vista previa añade unos filtros que me permita ver las coincidenvias de P2P en binance!»
- S3 — «PAra poder filtrar la lista del csv, asi primero seleccionar los P2P y luego los gastos normales!»
- S4 — «PERO IMPORTANTE SI YA VINCULE ESA TRANSACCION, NO SE DEBE MOSTRAR EN LA LECTURA DEL CSV! (TEORICAMENT INTERNAMENTE GUARDAMOS LA REFERENCIA NO? CON ESO SABEMOS SI EL CAMBIO ESTA REGISTRADO Y VINCULADO!)»

## Tasks

- T1 [S1, S4] — Hide rows with a confirmed receipt (linked or locally created) from every CSV read surface: the preview list, the empty-state summary and the individual queue. Hiding is driven by the confirmed-receipt record, not by amount or reference alone, and a local successful confirmation must disappear on the next refresh. Cause on device is unknown; no financial data access or speculative backfill is in scope.
- T2 [S2, S3] — Preview filters: **Todos los pendientes** (every row the server still considers pending), **P2P** (any row that carries at least one P2P candidate, including mixed rows that also match a gasto), **Gastos** (any debit row that has no P2P candidate, including an unmatched debit; unmatched credits are excluded from gastos). Pagination, selection and confirm must remain scoped to the explicit user choices — never auto-advance into hidden rows, never post a row the filter hid, and never surface a P2P row through the individual new-row queue.

## Log

- L1: «Me sigue saliendo para vincularlo! ya vincule el gasto y me sigue saliendo esta el cambio p2p a bancamiga bs 9.54$ o 10.000bs

Ademas en la parte de vista previa añade unos filtros que me permita ver las coincidenvias de P2P en binance!
PAra poder filtrar la lista del csv, asi primero seleccionar los P2P y luego los gastos normales!

PERO IMPORTANTE SI YA VINCULE ESA TRANSACCION, NO SE DEBE MOSTRAR EN LA LECTURA DEL CSV! (TEORICAMENT INTERNAMENTE GUARDAMOS LA REFERENCIA NO? CON ESO SABEMOS SI EL CAMBIO ESTA REGISTRADO Y VINCULADO!)»
