# History controls

Replace the upper controls of Historial and the period picker. Everything else in Inicio, Historial, Detalle and the delete dialog stays as it was.

## Specs
- S1 — User: "Vamos a usar el original que tneemos! me gusta mas pero vamos a añadir esto [controles de arriba y selector de período de `design/inicio-historial-detalle/01-flujo.html`] estas dos cosa en verde ñas añadimos al original. Todo lo demás como esta". Top: title, search with a calendar button, Todos / Gastos / Ingresos / Transf., period name and movement count. Period sheet: Hoy, Esta semana, Últimos 30 días (default), Este mes, Mes anterior, Elegir fechas.
- S2 — Parent decision: pagination existed and is kept, moved to the end of the list. The 10/20/50 selector is removed because the server always answers pages of 20, so 50 hid rows and 10 offered pages that do not exist.

## Tasks
- T1 [S1, S2] — Implement with tests and check on the phone. Route: inline. Status: done. Commit: the one adding this file.

## Log
- L1: First and second sketches proposed changes to Inicio and Detalle; the user kept the originals.
- L2: Periods use local calendar days. `toISOString()` moved evenings in Venezuela to the next day.
- L3: Open, backend — the search ignores the title, and the order has no tie-breaker for movements with the same time, so their position can change between pages.
