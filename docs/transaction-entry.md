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
- Bancamiga individual registration (`bancamigaIndividual`)

These never read or write the last-used account.

## Last-used account

`services/lastTransactionAccount.ts` stores the account of the last successful manual save under `transaction.last-account.<userId>` (SecureStore; `localStorage` on web). It is per device.

An explicit `account` param wins. A late read never replaces an account already chosen, a deleted account is ignored, and storage errors are ignored.

## Exchange rate sources

- **Oficial**: the rate from the dashboard summary. If that currency has no rate, the value falls back to `1`.
- **Manual**: typed by the user, with a comma or a dot as the decimal separator. Thousands separators and other text are rejected.

Rates are sent and shown with full precision.
