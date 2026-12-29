# Binance P2P USD Destination Selection — Mobile Contract (T2)

## Overview

Manual per-sale destination selection for Binance P2P USD movements on the mobile app.
Each USD P2P sale requires an explicit destination choice before confirmation. No default,
no automatic first choice.

## Backend Contract (Reference)

The backend T1 contract is documented in the backend worktree. This document covers the
mobile-side implementation that consumes that contract.

### Preview Response

```json
{
  "settings": {
    "default_destination_account": 84,
    "import_from": "2026-01-01T00:00:00Z",
    "revision": 5,
    "ledger_currency": "USD",
    "source_asset": "USDT",
    "usd_accounts": [
      {"id": 1, "name": "Zinli"},
      {"id": 2, "name": "PDVSA"}
    ]
  },
  "events": [...],
  ...
}
```

**`settings.usd_accounts`**:
- Only present when `ledger_currency === "USD"`
- Each entry: `{id: number, name: string}`
- Empty array `[]` if no USD accounts available
- Malformed entries (missing id/name) are filtered at the component level

### Event Status

USD P2P sales arrive with:
```json
{
  "id": "uuid",
  "source": "p2p",
  "kind": "review",
  "status": "review",
  "reasons": ["requires_usd_destination_choice"],
  "fiat_currency": "USD",
  "destination_account": null,
  ...
}
```

The sole reason `requires_usd_destination_choice` makes the event actionable only when:
1. It's the only reason in the array
2. All existing guards are respected (no bank conflict, reviewable, etc.)

### Confirmation Body

```json
{
  "settings_revision": 5,
  "events": [
    {
      "id": "uuid",
      "fingerprint": "sha256hash",
      "destination_account": 1
    },
    {
      "id": "another-uuid",
      "fingerprint": "sha256hash"
    }
  ]
}
```

- USD P2P sales: `destination_account` is **required** (positive integer)
- Bs P2P sales: `destination_account` is **omitted** (uses default)
- Mixed batches: each event carries its own destination or omits it

## Mobile Implementation

### Service Layer

**`services/binancePendingConfirmation.ts`**:
- `BinanceConfirmationBody.events[].destination_account?: number`
- `serializeConfirmation` includes `destination_account` when present
- Validation: must be positive integer if provided

**`services/binanceService.ts`**:
- `BinanceSyncSettings.usd_accounts?: BinanceUsdAccount[]`
- `BinanceUsdAccount = {id: number, name: string}`
- `validSyncSettings` accepts `usd_accounts` as optional array

**`services/binanceHistoryPending.ts`**:
- `historyConfirmBody(entries, revision, destinations?)` accepts destination map
- Builds confirmation body with per-event `destination_account`

### UI Components

**`components/binance/BinanceUsdDestinationPicker.tsx`** (NEW):
- Full-screen modal picker
- Shows list of USD accounts from `settings.usd_accounts`
- No default selection; user must explicitly choose
- Filters malformed entries (missing id/name)
- Spanish labels: "Cuenta destino USD", "Selecciona la cuenta destino..."

**`components/binance/BinancePreviewMovements.tsx`**:
- Extended `RowActions` with `showDestinationPicker`, `onChooseDestination`, `chosenDestination`
- Shows "Seleccionar cuenta destino" button for USD P2P events
- Shows "Destino: {name} · Cambiar" after choice
- Added `requires_usd_destination_choice` to `reviewReasons` map

**`app/accounts/binance/sync/[id].tsx`**:
- State: `destinationChoices: Map<eventId, accountId>`
- State: `pickerEventId: string | null`
- Helper: `isUsdDestinationChoice(event)` identifies actionable USD events
- `eligible()` updated: USD P2P events eligible only with chosen destination
- `canPostEvent` passes `destinationChoices` to `eligible`
- `clearPreview` clears `destinationChoices`
- `describe` callback includes picker logic
- Confirmation body includes per-event `destination_account`
- Inline review shows chosen destination
- Renders `BinanceUsdDestinationPicker` modal

**`components/binance/BinanceHistoryPending.tsx`**:
- Same state pattern: `destinationChoices`, `pickerEventId`
- `isUsdDestinationChoice` helper
- `renderEntry` handles USD events: shows picker button, then selectable after choice
- `toggleSelect` requires destination for USD events
- `selectedEntries` filter overrides service `selectable: false` for USD events with choice
- `reviewItems` shows chosen destination name
- `submitConfirmation` passes `destinationChoices` to `historyConfirmBody`
- Renders `BinanceUsdDestinationPicker` modal

### User Flow

1. **Preview loads**: USD P2P events show "Selecciona cuenta destino USD"
2. **User taps picker**: `BinanceUsdDestinationPicker` modal opens
3. **User selects account**: `destinationChoices.set(eventId, accountId)`
4. **Event becomes selectable**: status shows "Destino: {name}"
5. **User selects event**: added to selection set
6. **User reviews**: shows chosen destination on each row
7. **User confirms**: confirmation body includes `destination_account` per USD event
8. **Retry stability**: persisted body includes exact destinations; retry sends same bytes

### Invariants

- **No default**: Even with one USD account, user must explicitly choose
- **No auto-selection**: First account is never auto-selected
- **Per-sale choice**: Each USD sale gets its own destination
- **Bs unaffected**: Bs P2P sales continue using `default_destination_account`
- **No fabricated eligibility**: Historical/duplicate events remain ineligible
- **Malformed filtered**: Invalid `usd_accounts` entries ignored
- **Retry stability**: Serialized body includes exact destinations; retry reuses same bytes
- **Existing links unchanged**: Already-linked events behave as before

## Testing

Behavioral tests in `tests/binance/usd-sale-destination.test.cjs`:
- RED→GREEN→PRESERVE pattern
- Two USD sales with different destinations
- One USD sale without destination (not eligible)
- No-default even with one account
- Bs P2P unaffected
- Retry stability with persisted destinations

Run tests:
```bash
NODE_PATH=/home/ifmlinares/Developer/personalProjects/Finanzas/app_movil/node_modules \
  node --test tests/binance/usd-sale-destination.test.cjs
```
