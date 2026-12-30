# Vehicle Expense Entry

> Route-level gate architecture for linking existing expenses to vehicle history records.

## Overview

The vehicle expense entry feature allows users to link an existing expense (from the transaction detail screen) to a vehicle's history without creating a duplicate expense. This preserves the original expense and balance while associating it with vehicle maintenance/fuel records.

## Architecture

### Route-Level Gate Pattern

The implementation uses a **route-level gate** pattern in `HistoryRoutes.tsx` to validate and claim the link token **before** mounting `HistoryForm`. This ensures:

1. **Token validation occurs before form initialization** - The gate claims the token synchronously during the route's render phase
2. **Immutable launch object** - Once claimed, the launch object is passed as an immutable prop to `HistoryForm`
3. **No silent fallback** - Invalid/stale tokens show an error state, never falling back to the ordinary wizard
4. **Clean state initialization** - `HistoryForm` receives the launch object at mount time, allowing proper initialization of date and financial state

### Key Components

#### 1. Token Generation (`utils/vehicleExpenseLinkEntry.ts`)

The `beginExpenseLinkEntry()` function creates a scoped token that binds:
- **User ID** - Prevents cross-user token reuse
- **Vehicle ID** - Prevents cross-vehicle token reuse
- **Server origin** - Prevents cross-environment token reuse
- **Expense data** - Validates the expense is eligible (type, account, category, no transfers)

Token lifecycle:
```typescript
// Generate token (transaction detail screen)
const token = beginExpenseLinkEntry(userId, vehicleId, serverOrigin, expenseData);

// Navigate with token
router.push(`/vehicles/${vehicleId}/history/create?linkToken=${token}`);

// Claim token (route-level gate)
const launch = claimExpenseLinkEntry(token, userId, vehicleId, serverOrigin);
```

#### 2. Route-Level Gate (`components/vehicles/HistoryRoutes.tsx`)

The `CreateRecord` component implements the gate logic:

```typescript
function CreateRecord({ parent, kind, linkToken }) {
  // Extract userId and serverOrigin from context

  // Gate state machine: 'idle' | 'loading' | 'ready' | 'error'
  const [gate, setGate] = useState(() => {
    if (!linkToken) return { status: 'idle' };

    // Validate and claim token
    const launch = claimExpenseLinkEntry(token, userId, parent, serverOrigin);
    if (!launch) return { status: 'error', message: '...' };

    return { status: 'ready', launch };
  });

  // Render based on gate state
  if (gate.status === 'error') return <ErrorState />;
  if (gate.status === 'ready') return <HistoryForm launch={gate.launch} />;
  return <OrdinaryWizard />;
}
```

#### 3. Form Integration (`components/vehicles/HistoryForm.tsx`)

`HistoryForm` accepts an optional `launch` prop of type `ExpenseLinkLaunch`:

```typescript
interface ExpenseLinkLaunch {
  expense: ExpenseOption;  // Immutable expense data from token
}

function HistoryForm({ launch, ... }) {
  const linkedExpenseData = launch?.expense ?? null;
  const linkOnly = !!linkedExpenseData;

  // Initialize state from launch object
  const [date, setDate] = useState(linkedExpenseData?.date || '');
  const [financial, setFinancial] = useState(() => {
    if (linkedExpenseData) {
      return { mode: 'existing_expense', expense: linkedExpenseData.id };
    }
    return { mode: 'no_cost' };
  });

  // Lock UI when in link-only mode
  // - Date is locked to expense date
  // - Financial mode is locked to existing_expense
  // - Category selector may be disabled (depending on requirements)
}
```

### Server Origin Resolution

The server origin is obtained from the active API client's base URL:

```typescript
import { API_BASE_URL } from '@/api/apiBaseUrl';

const serverOrigin = API_BASE_URL;
```

This ensures consistency with the active backend configuration and avoids relying on potentially unset Axios defaults.

## User Flow

1. **Transaction Detail Screen** (`app/transaction/[id].tsx`)
   - User views an existing expense
   - "Vincular a vehículo" button appears if expense is eligible
   - User taps button → Vehicle picker modal opens

2. **Vehicle Selection**
   - User selects target vehicle
   - System generates scoped token with user/vehicle/server/expense
   - Navigation to history create route with `linkToken` parameter

3. **Route-Level Gate**
   - `HistoryRoutes.tsx` validates and claims token
   - If valid: `HistoryForm` mounts with `launch` prop
   - If invalid: Error state displayed (no silent fallback)

4. **History Form**
   - Date pre-filled and locked to expense date
   - Financial mode locked to `existing_expense`
   - User fills required fields (category, liters for fuel, etc.)
   - User completes wizard → Save with `existing_expense` mode

5. **Backend Processing**
   - Server receives `existing_expense` financial intent
   - Creates vehicle history record linked to existing expense
   - No new expense created, no balance modification

## Testing Strategy

### Test Coverage

1. **Token Utility Tests** (`tests/vehicles/expense-link-entry.test.cjs`)
   - Token generation and validation
   - Scope enforcement (user/vehicle/server)
   - One-shot consumption
   - Eligibility checks

2. **Gate Integration Tests** (`tests/vehicles/expense-link-gate.test.cjs`)
   - Valid launch object initializes form correctly
   - Form works normally without launch object
   - Token is one-shot and cannot be reused

3. **Existing Test Preservation**
   - All 234 vehicle tests pass
   - No regression in ordinary wizard flow
   - No regression in history list/detail flows

### Test Harness Considerations

The test harness requires mocks for:
- `@/contexts/AuthContext` - User context for token scope
- `@/api/apiBaseUrl` - Server origin for token scope
- `@/utils/vehicleExpenseLinkEntry` - Token utility functions

Example test setup:
```javascript
'@/contexts/AuthContext': { useAuth: () => ({ user: { id: 5 } }) },
'@/api/apiBaseUrl': { API_BASE_URL: 'https://offline.invalid/api' },
'@/utils/vehicleExpenseLinkEntry': {
  claimExpenseLinkEntry: () => ({ expense: mockExpense })
},
```

## Design Decisions

### Why Route-Level Gate?

**Problem with Effect-Based Approach:**
The previous implementation used an effect to consume the token after mount. This caused:
- State initialization race conditions
- Date and financial state initialized with empty values
- Required re-renders to sync state after token consumption

**Route-Level Gate Solution:**
- Token consumed **before** `HistoryForm` mounts
- Launch object passed as immutable prop
- State initialized correctly on first render
- No silent fallback to ordinary wizard

### Why Immutable Launch Object?

**Risks of Mutable State:**
- Token could be consumed multiple times
- Expense data could be modified after initialization
- Race conditions between token consumption and state initialization

**Immutable Launch Object Benefits:**
- Token consumed exactly once at gate
- Expense data is read-only after claim
- Clear data flow: gate → form → save
- Easier to test and reason about

### Why No Silent Fallback?

**User Experience:**
- Invalid/stale tokens indicate a problem (expired link, wrong user, etc.)
- Silent fallback would create duplicate expenses
- Error state provides clear feedback

**Data Integrity:**
- Prevents accidental expense duplication
- Maintains audit trail of link attempts
- Server remains authority on eligibility

## Runtime Blockers Resolved

### Blocker 1: Date Normalization

**Problem**: Backend sends ISO DateTime strings (e.g., `2026-12-10T02:00:00Z`), but `buildEventPayload` requires YYYY-MM-DD format. Without normalization, dates could be off by one day due to timezone differences.

**Solution**: Added `normalizeDate()` function in `vehicleExpenseLinkEntry.ts` that:
- Accepts both YYYY-MM-DD (preserved as-is) and ISO DateTime (normalized to Caracas timezone)
- Uses `Intl.DateTimeFormat` with `timeZone: 'America/Caracas'` and `formatToParts` to extract date components
- Example: `2026-12-10T02:00:00Z` → `2026-12-09` (Caracas is UTC-4)
- Rejects malformed dates instead of producing wrong day
- Normalization happens once at token creation, ensuring consistent date throughout the flow

**Tests**: `tests/vehicles/expense-link-date-normalization.test.cjs` verifies:
- ISO DateTime normalization to Caracas date
- Timezone offset handling
- Valid YYYY-MM-DD preservation
- Malformed date rejection
- Edge cases (midnight UTC, late evening UTC)

### Blocker 2: PendingFinancial Retry Guard

**Problem**: `PendingFinancial.retry` could retry any pending operation for the same vehicle, even if it didn't match the current link intent (different expense ID, different mode, different date, etc.). This could lead to:
- Retrying a `new_expense` operation when in link-only mode
- Retrying an operation for a different expense
- Clearing/correcting operations that don't belong to the current context

**Solution**: Added `pendingMatchesLinkIntent()` function in `vehicleExpenseLinkEntry.ts` that validates:
- In non-link mode: any pending is acceptable (returns true)
- In link-only mode: pending must match exactly:
  - Action must be `'create'`
  - Financial mode must be `'existing_expense'`
  - Expense ID must match linked expense
  - Date must match linked expense date

Modified `HistoryForm.tsx` to:
- Check `pendingMatchesLinkIntent()` before rendering PendingFinancial
- Show actionable error message with navigation button when pending doesn't match
- Guard retry/correct callbacks to prevent execution on mismatched pending
- Ensure user must resolve the mismatched pending from normal vehicle history

**Tests**: `tests/vehicles/expense-link-pending-guard.test.cjs` verifies:
- Non-link mode accepts any pending
- Link mode rejects different expense ID
- Link mode rejects `new_expense` mode
- Link mode rejects different date
- Link mode rejects non-create action
- Link mode accepts matching pending
- Link mode rejects pending without financial object

## Security Considerations

### Token Scope Validation

Tokens are scoped to prevent misuse:
- **User scope** - Prevents cross-user token sharing
- **Vehicle scope** - Prevents cross-vehicle token reuse
- **Server scope** - Prevents cross-environment token reuse
- **One-shot** - Token consumed exactly once

### Expense Eligibility

Only eligible expenses can be linked:
- Must be type `EX` (expense, not income/transfer)
- Must have valid account (USD or VES)
- Must have valid category (type `EX`)
- Must not be a transfer (no destination account)

### Server Authority

The server remains the authority on:
- Current expense eligibility
- Duplicate link prevention
- Final validation of financial intent

## Future Considerations

### Potential Enhancements

1. **Token Expiration** - Add TTL to tokens to prevent indefinite reuse attempts
2. **Link History** - Track which expenses have been linked to which vehicles
3. **Batch Linking** - Allow linking multiple expenses to a vehicle in one flow
4. **Link Reversal** - Allow unlinking an expense from a vehicle (with server validation)

### Backward Compatibility

The implementation maintains backward compatibility:
- Ordinary wizard flow unchanged when no token present
- Existing tests continue to pass
- No breaking changes to API contracts

## Related Files

- `utils/vehicleExpenseLinkEntry.ts` - Token generation and validation
- `components/vehicles/HistoryRoutes.tsx` - Route-level gate implementation
- `components/vehicles/HistoryForm.tsx` - Form integration with launch prop
- `app/transaction/[id].tsx` - Entry point from transaction detail
- `tests/vehicles/expense-link-*.test.cjs` - Test coverage

## References

- Spec: `odd/tasks/link-expense-to-vehicle.md`
- Skill: `skills/finanzas-mobile-ui/SKILL.md`
- AGENTS: `AGENTS.md`
