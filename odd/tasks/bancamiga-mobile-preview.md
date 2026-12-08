# Bancamiga statement preview in mobile
First mobile integration slice for backend issue #3. Backend preview exists at local commit `952b866`; posting and reconciliation are out of scope.

## Specs

- S1 — “Lo siguiente es conectar la vista previa con la app móvil, todavía sin guardar movimientos.” / “Ok, continua”
- S2 — “elegir tu cuenta Bancamiga, seleccionar el CSV y ver qué filas se leyeron bien y cuáles necesitan revisión.”
- S3 — “Primero lo probaría con archivos sintéticos; no hace falta tocar tu copia de producción.” and “podemos conectarla al backend local y validar el flujo en un entorno aislado.”

## Tasks

- T1 [S1–S3] — Account-scoped picker and read-only preview implemented. Commit: the implementation commit introducing this task file.
- T2 [S1–S3] — Focused, independent, and local HTTP contract checks pass; native review pending. Commit: inherits T1.

## Log

- L1: “Ok, continua”
- L2: Mobile worktree `feat/bancamiga-csv-preview` was created at merged `56ede33`; local main stays untouched. Backend contract: `docs/commands/bancamiga-csv-preview.md` in the sibling backend preview worktree.
- L3: Account has no bank identifier. The user manually selects the intended account by opening its detail; surface that account and do not infer bank identity from name.
- L4: 23 focused Node cases passed. Broad suite: 371 passed, with the same four Home performance failures on the untouched base. The mobile service uploaded a synthetic file over real HTTP to an isolated local Django backend: one accepted row, one issue, financial data unchanged. No native build or device run was performed.
- L5: Kept the picker, transport, dependency and offline verification in one behavior slice. The review diff is larger than the advisory 400 lines, mostly due to focused tests and new preview-only code.
