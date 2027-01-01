# Manual transaction entry in steps: amount, data, confirmation

Implement the approved design `design/registro-movimiento/04-flujo-combinado.html` (interactive; its inline script is the behavior reference) in `/transaction/new` for manual creation. Editing (`id`), vehicle return (`vehicleExpenseReturn`) and Bancamiga individual (`bancamigaIndividual`) keep their current single-screen layout and behavior.

## Specs
- S1 — User: "Cuando yo registre el gasto manualmente ir asi [teclado primero, monto grande] pero mantener esto [control segmentado azul Gasto / Ingreso / Transferencia]". Step 1: close button, segmented control, amount, account pill, numpad with `00` / `0` / delete, "Continuar" disabled until amount > 0 and an account is selected. The currency symbol comes from the account; with no account show no symbol and "Elegir cuenta". Label bolívares `Bs`, never `BS` or `VES`.
- S2 — User: "Luego vamos a esta vista [formulario de datos]" and "ten encuenta los campos reales del formulario!". Step 2, EX/IN: Categoría (opcional), Cuenta, Concepto (opcional), Notas (opcional), Fecha. TR: Desde, Hacia, Tasa de cambio (only when currencies differ), Fecha. Tapping the amount, the header back arrow or Android hardware back returns to step 1 with everything preserved. Button "Guardar gasto" / "Guardar ingreso" / "Guardar transferencia", disabled while saving (no double submit). Field errors appear next to their field.
- S3 — User: "mantener esta vista de confiramcion me gusto". Step 3 after a successful save: check, "Gasto registrado" / "Ingreso registrado" / "Transferencia registrada", amount, category · account and concept (TR: origin → destination, amount received and rate when currencies differ), "Ver detalle" → `/transaction/<created id>`, "Registrar otro" → clean step 1 as Gasto keeping the last used account, and a close button that leaves the flow. It renders what was saved. On a failed save stay on step 2 with the data intact and show the existing error toast.
- S4 — User approved: the flow opens with "la última que usaste". Remember the account of the last successful manual save on this device, per user. An explicit `account` param wins; a remembered account that no longer exists is ignored.
- S5 — User: "quita lo de monitor solo oficial y manual, si no tenemos fuente real la quitamos". Remove the simulated MONITOR/PARALLEL source everywhere in `/transaction/new`, editing included. Manual accepts comma or dot decimals without truncating (`300,5` is 300.5); rates keep full precision.
- S6 — User approved: changing type clears the chosen category, so an expense category can never travel on an income.
- S7 — Preserve: HTTP payload shape and values, query invalidation, template prefill (amount, category, account, title, type), `type=TR` entry, account-detail entry. A prefilled template amount starts on step 2. Params prefill once: a later accounts/categories refetch or "Registrar otro" never re-applies them over the user's data.

## Tasks
- T1 [S1–S7] — Implement with tests. Route: worker, parent fix for S6 on edit. Status: automated checks pass; device check pending. Commit: the one adding this file.

## Log
- L1: User request (verbatim): "Ok pero el diseño quedara el html en el repo o guardado por ahi? Y si dale con la implementacion"
- L2: Supersedes S1 of `daily-transaction-creation.md` (all on one screen) for manual creation only: the user compared three sketches and chose the stepped flow.
- L3: Scope decision (parent): central tab button and the `/transaction/create` route stay unchanged, per L9 of `daily-transaction-creation.md`.
- L4: Evidence — tsc exit 0; full suite 880 tests, 872 pass, the same 8 failures as the baseline on `24ffec3`. S6 on edit sends `category: null` when the type changes, because omitting it on PATCH kept the stored category.
- L5: Open, pre-existing — transfers between two non-bolívar currencies (USD/USDT) multiply by the bolívar rate, and a currency without an official rate silently uses `1`. Waiting for the user's decision.
