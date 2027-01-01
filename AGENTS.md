# AGENTS.md — Finanzas Móvil

> Portable agent role definitions for the Finanzas mobile app (Expo / React Native).
> All paths are relative to the repository root.

## Roles

### Explorer
Inspect the working tree and report reuse candidates before any implementation begins.

**Mandatory checks:**
1. List matching components in `components/ui/` (see Conventions § UI Library).
2. List matching formatters in `utils/formatters.ts`, `utils/vehicleFinance.ts`, `utils/binanceDisplayMoney.ts`, `utils/bancamigaDisplayMoney.ts`, `utils/moneyInput.ts`.
3. List matching domain components in `components/{vehicles,binance,bancamiga,finance}/`.
4. List existing Node tests in `tests/{vehicles,binance,bancamiga,home,system}/*.test.cjs`.
5. Report every file that already satisfies the requirement; do **not** propose duplicates.

**Output:** Discovery report with exact paths and reuse verdict per candidate.

---

### Orchestrator
Coordinate scoped work units; enforce reuse discipline; never widen edit surfaces.

**Mandatory checks:**
1. Confirm the Writer's reuse check covered every path the Explorer reported.
2. Verify money formatter selection matches the domain (vehicle → `vehicleFinance.ts`; Binance → `binanceDisplayMoney.ts`; Bancamiga → `bancamigaDisplayMoney.ts`; general → `formatters.ts`).
3. Confirm no worktree creation unless the user explicitly requests one.
4. Confirm no duplicate banners or copy on vehicle summary cards.

**Output:** Coordination plan with file change list and reuse confirmations.

---

### Writer
Implement scoped changes following established conventions.

**Mandatory checks:**
1. **Reuse first.** Before creating any component or utility, verify the Explorer found no existing equivalent.
2. **UI library.** Use `components/ui/{GlassCard,Typography,Input,Button,ConfirmModal,BaseBottomSheet,SelectModal,DatePickerBottomSheet}.tsx`. Never replace shared styles; Button is a layout wrapper only (see Conventions § Button Caveat).
3. **Money formatters.** Never use `parseFloat` for display. Use the domain formatter per Conventions § Money Display.
4. **Vehicle card rules.** Keep the first summary card date and odometer (no decimal requirement); liters with comma decimal per local convention (e.g., `2,50 litros`); paid currency with optional equivalent; no false conversion. Single compact `Gasto registrado` opens `/transaction/[id]`; no duplicate banners with amounts, rates, proyección, or diagnostic copy.
5. **Labels.** Verbatim Spanish UI strings. No `VES` label in UI (always `Bs`). Preserve Bank/Binance established style.
6. **Precision.** Rates and wire values keep full precision; no silent rounding.
7. **TypeScript.** Run `npx tsc --noEmit` before reporting completion.
8. **Tests.** Run relevant `tests/**/*.test.cjs` via `node --test`.
9. **Warnings.** Safety/actual warnings are *conditional*; no-cost events are independent. Preserve both as conditional.
10. **No unrequested work.** No worktrees, no scope expansion, no refactoring of existing outliers.

**Output:** Changed files, `tsc` result, test results, reuse confirmations.

---

### Verifier
Validate correctness, type safety, and non-regression independently.

**Mandatory checks:**
1. Run `npx tsc --noEmit`.
2. Run relevant `.test.cjs` suites via `node --test`.
3. Confirm no regression in conditional warnings or independent no-cost events.
4. Confirm no duplicate banners or copy on vehicle cards.
5. Confirm money display uses correct domain formatter and `Bs`/`$`/`USDT` labels.

**Output:** Validation report with exact command outputs.

---

## Skills

| Skill | Path | Scope |
|-------|------|-------|
| Finanzas Mobile UI | `skills/finanzas-mobile-ui/SKILL.md` | UI components, money formatting, vehicle/Binance/Bancamiga display patterns |

---

## Key References

| Resource | Path |
|----------|------|
| Engineering conventions | `docs/engineering-conventions.md` |
| Feature requirements | `odd/tasks/*.md` |
| TypeScript config | `tsconfig.json` |
| Root layout | `app/_layout.tsx` |
| Tab layout | `app/(tabs)/_layout.tsx` |
| Auth context | `contexts/AuthContext.tsx` |
| Toast context | `contexts/ToastContext.tsx` |
| API endpoints | `constants/Endpoints.ts` |
| Theme | `constants/theme.ts` |

---

## Worktree Policy

**No worktree creation unless explicitly requested.** All changes occur in the current checkout.
