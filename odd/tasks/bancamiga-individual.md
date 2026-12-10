# Bancamiga individual confirmation in the normal movement form
Use the existing mobile and backend feature branches and directories. No new worktree.

## Specs
- S1 — “un boton que me lleve a registrarlos uno a uno en la pantalla de registro nomal pero con la data precargada como el nombre concepto monto etc y yo solo escoger lo demas!”
- S2 — “Cuando le de a confirmar salte al siguiente en la lista del csv, o poder parar”
- S3 — “solo funcionaria para los movimientos tipo de registros nuevos! Porque los de que ya existen o esos p2p no funcionarian (o tal vez si?) para vincularlo”
- S4 — “Ok hazlo aca mismo! en esta misma branches para probarlo!”

## Tasks
- T2 [S1–S4] — Individual form launch, new-only actions, and sequential guarded saves. Commit: pending.
- T3 [S1–S4] — Verify both surfaces and same local runtime. Commit: pending.

## Log
- L1: “Ok hazlo aca mismo! en esta misma branches para probarlo!”
- L2: Preserve existing batch flow. Show locked CSV account, date, direction, title and amount on normal movement form, direction-specific category and optional notes. Save and continue in CSV order, skip leaves pending, exit keeps accepted rows. Existing matches (P2P or otherwise) must use existing explicit link review, not automatic creation. A fresh preview of identical CSV displays saved receipts.
- L3: Backend additive optional `notes` in `new` confirmation decision, omit/empty keeps old intent. `confirmed_rows` in preview is an optional array of owned same-digest receipt results `{line,status,transaction_id}` with `status` `created` or `linked`. Old payloads must be tolerated safely. Use original file and existing digest/intent app scopes. On success refresh account read state where appropriate. No automatic financial posts to local database during development.