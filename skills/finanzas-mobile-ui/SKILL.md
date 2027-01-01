---
name: finanzas-mobile-ui
description: "Trigger: UI components, money display, vehicle/Binance/Bancamiga patterns. Enforces component reuse, domain-specific formatters, and Spanish UI labels."
license: MIT
metadata:
  author: finanzas-team
  version: "1.0.0"
---

## Activation Contract

Load when implementing UI components, money display, vehicle/Binance/Bancamiga patterns, or transaction flows (`/transaction/new`, `/transaction/[id]`).

## Hard Rules

1. **Reuse UI library.** Verify no equivalent in `components/ui/{GlassCard,Typography,Input,Button,ConfirmModal,BaseBottomSheet,SelectModal,DatePickerBottomSheet}.tsx` before creating.
2. **Button caveat.** Layout wrapper only; never override shared styles via className.
3. **Money formatters.** Never `parseFloat` for display. All money shows 2 decimals. Use domain formatter: vehicle `formatMoneyAmount()` (utils/vehicleFinance.ts), Binance `formatBinanceMoney()` (utils/binanceDisplayMoney.ts), Bancamiga `formatBancamigaAmount()` (utils/bancamigaDisplayMoney.ts), general `formatCurrency()` (utils/formatters.ts).
4. **No `VES` label.** Always `Bs` for bolívares.
5. **Vehicle card.** Date and odometer as-is; liters with comma decimal (e.g., `2,50 litros`); paid currency with optional equivalent; no false conversion.
6. **Single `Gasto registrado`.** One button → `/transaction/[id]`; no duplicate banners.
7. **Precision.** Rates/wire values keep full precision.
8. **Spanish labels.** Verbatim UI strings; never translate.
9. **Conditional warnings.** Safety/actual warnings conditional; no-cost events independent.
10. **TypeScript.** Run `npx tsc --noEmit` before completion.

## Decision Gates

| If | Then |
|---|---|
| New UI component | Check `components/ui/` first |
| Money display | Use domain formatter (Rule 3) |
| Vehicle card | Apply Rule 5 (date/odometer as-is, liters comma decimal) |

## Execution Steps

1. **Reuse check.** Audit existing components before creating new ones.
2. **Domain selection.** Identify vehicle/Binance/Bancamiga/general context.
3. **Formatter selection.** Use domain-specific money formatter (see Rule 3).
4. **Component assembly.** Use GlassCard + Typography for cards; Button/Input for controls.
5. **Vehicle-specific.** Apply vehicle card rules (Rule 5): date/odometer as-is, liters comma decimal, single Gasto registrado button.
6. **Validation.** Run `npx tsc --noEmit` and relevant `.test.cjs` tests.

## Output Contract

Return files changed with exact paths, `npx tsc --noEmit` result, test results, reused components/utils with paths, and any deviations from conventions with justification.

## References

- `docs/engineering-conventions.md` — complete project conventions
- `odd/tasks/*.md` — feature requirements and specifications
- `components/ui/Button.tsx` — Button layout wrapper caveat
- `utils/formatters.ts` — general money formatting
- `utils/vehicleFinance.ts` — vehicle money formatting (`formatMoneyAmount`)
- `utils/binanceDisplayMoney.ts` — Binance money formatting (`formatBinanceMoney`)
- `utils/bancamigaDisplayMoney.ts` — Bancamiga money formatting (`formatBancamigaAmount`)
- `utils/moneyInput.ts` — money input digit handling
- `app/transaction/new.tsx` — transaction creation flow
- `app/transaction/[id].tsx` — transaction detail view
- `tests/{vehicles,binance,bancamiga}/*.test.cjs` — Node.js test suites
