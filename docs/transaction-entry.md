# Manual transaction entry

Screen: `app/transaction/new.tsx`. State, queries, the mutation and the payload live there; the step views live in `components/transaction/`.

## Steps (manual creation)

1. **Amount** (`AmountStep`): Gasto / Ingreso / Transferencia, amount, account, keypad. "Continuar" needs an amount above zero and an account. The currency symbol comes from the account (`Bs` for bolivars, none without an account).
2. **Data** (`DataStep`): expense and income show Categoría, Cuenta, Concepto, Notas and Fecha; transfers show Desde, Hacia, Tasa de cambio (only when currencies differ) and Fecha. The amount, the header arrow and Android hardware back return to step 1 without losing data. A failed save stays here.
3. **Confirmation** (`ConfirmationStep`): shows what was saved, with "Ver detalle" (only if the response has an id), "Registrar otro" and close.

Changing the type clears the category (and, in the steps, the destination account). A template with an amount opens on step 2. Route params prefill once.

## Modes that keep the single screen

- Editing (`id`)
- Vehicle expense return (`vehicleExpenseReturn`)

These never read or write the last-used account.

## Bancamiga individual registration (`bancamigaIndividual`)

Each CSV row opens directly on the data step (`DataStep` with `imported`); there is no amount or confirmation step.

- Type, amount, account and date come from the CSV: visible with a lock icon and disabled. The account name and currency of the session stand in until accounts load.
- Order: Categoría (required), Descripción del CSV (read-only), Concepto, Notas with its combined counter, Cuenta, Fecha.
- Footer (`ImportedRowFooter`): "Omitir" and "Guardar y continuar". The header shows "Fila N de M" over the rows that can be registered. The header close and Android hardware back leave to the preview, and do nothing while a row is saving.
- Errors are pinned above the scrolling fields. Each row starts scrolled to the top.

The last-used account is neither read nor written. Queue and payload rules are in `docs/bancamiga-csv-preview.md`.

## Last-used account

`services/lastTransactionAccount.ts` stores the account of the last successful manual save under `transaction.last-account.<userId>` (SecureStore; `localStorage` on web). It is per device.

An explicit `account` param wins. A late read never replaces an account already chosen, a deleted account is ignored, and storage errors are ignored.

## Exchange rate sources

- **Oficial**: the rate from the dashboard summary. Only offered when one account is in bolívares and the rate exists.
- **Manual**: typed by the user, with a comma or a dot as the decimal separator. Thousands separators and other text are rejected.

Rates are sent and shown with full precision.
When the official rate does not apply, the manual rate starts empty and is required. Changing the currency pair discards the previous rate; a typed rate is never replaced by a refresh.

## Shared components

The amount step uses `CustomNumpad` with `confirmBelow`. Accounts and categories use `SelectModal`, which shows a search from 8 options on, except in paginated lists.
