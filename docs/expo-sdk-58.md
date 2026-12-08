# Expo SDK 58 migration

This document records the dependency and runtime changes that move the mobile app from
Expo SDK 54 (`expo@~54.0.33`) to Expo SDK 58 (`expo@~58.1.1`), the evidence used to
choose each version, and the checks that back the change. The npm contract
(`package-lock.json`, lockfileVersion 3) is preserved; no pnpm lockfile or
`--legacy-peer-deps`/`--force` install is part of this migration.

## Dependency alignment

Every Expo-managed dependency was set to the version range that the installed SDK
publishes in `expo/bundledNativeModules.json`, instead of copying ranges by hand:

| Group | Example | SDK 58 range |
| --- | --- | --- |
| Expo core | `expo` | `~58.1.1` |
| Expo modules | `expo-notifications`, `expo-router`, `expo-splash-screen` | `~58.1.11`, `~58.0.34`, `~58.0.15` |
| React runtime | `react`, `react-dom`, `react-native` | `19.3.0`, `19.3.0`, `0.88.1` |
| Native runtime | `react-native-reanimated`, `react-native-worklets`, `react-native-screens` | `4.7.1`, `0.13.0`, `~4.30.1` |
| Tooling | `typescript`, `eslint-config-expo`, `@types/react` | `~6.0.3`, `~58.0.4`, `~19.3.0` |

`expo-build-properties@~58.0.12` is added because SDK 58 no longer applies
`android.usesCleartextTraffic` from `app.json`. The app talks to a plain-HTTP API, so the
setting moves into the `expo-build-properties` plugin to keep Android cleartext access.

`newArchEnabled` and `android.edgeToEdgeEnabled` are removed from `app.json`: both are
always on in SDK 58 and the fields are no longer read.

Expo Router 58 no longer depends on the standalone `@react-navigation/*` packages and
ships its own fork (`expo-router/react-navigation`, `expo-router/js-tabs`). The three
standalone packages are removed, which keeps a single navigation/theme context at
runtime.

## Runtime compatibility

- **Notifications (Expo Go).** SDK 58 Expo Go does not support remote push and the
  deprecated `Constants.appOwnership` value is `null` there. Both startup entry points
  use `isRunningInExpoGo()` and skip permission, channel, token, listener and backend
  work in Expo Go and on web. Native builds keep the existing registration,
  in-app presentation and notification-response handling unchanged.
- **Single registration owner.** `usePushNotifications` owns device registration; the
  root layout only installs the presentation/link listeners and catches link-opening
  rejections. Android channel setup is awaited before permissions and token, and every
  async continuation is fenced after unmount.
- **Notification channels.** Channel creation stays ahead of permission and token
  requests on Android, and every step's failure is contained instead of surfacing as an
  unhandled rejection.

### Adapters required by SDK 58 types

React Native 0.88 narrowed three prop types that this project used loosely, and Expo
Router 58 moved the navigation contexts. Each adapter is one line and keeps the existing
behavior (typed refresh callbacks, tap handling, accessibility labels, color values):

| File | Change |
| --- | --- |
| `app/(tabs)/_layout.tsx` | `Ionicons` color narrowed to a string before passing the `ColorValue` tab tint |
| `app/budgets/index.tsx`, `app/category/index.tsx`, `app/debts/index.tsx` | `onRefresh` awaits the query `refetch` so it matches `() => void \| Promise<void>` |
| `components/ui/SelectModal.tsx` | `ListFooterComponent={paginationFooter() ?? undefined}` |
| `components/ui/TemplateModal.tsx` | `useIsFocused` imported from the Expo Router react-navigation fork |
| `components/haptic-tab.tsx`, `components/ui/icon-symbol.tsx` | Expo Router 58 / `expo-symbols` 58 type imports |

## Tooling entry conditions

The migration was verified with Node `22.23.1` and npm `10.9.8`. `expo@58.1.1` declares
`engines.node` as `^22.13.0 || ^24.3.0 || ^26.0.0 || >=27.0.0`, so an older Node release
must be upgraded before installing or running the SDK 58 CLI.

## Verification

All commands ran in a privacy-scrubbed copy of the tree materialized with
`git ls-files -z` plus the new test/doc files: no `.env*`, `google-services.json`,
signing material, ignored native folders, device or real API. The snapshot was installed
from this repository's `package-lock.json` with scripts disabled, so no repository-wide
install happened in the worktree.

```sh
npm ci --ignore-scripts --no-audit --no-fund   # added 1256 packages, exit 0
npx expo install --check                        # Dependencies are up to date, exit 0
npx tsc --noEmit                                # 0 errors
node --test tests/*/*.test.cjs                  # 378 tests, 374 pass, 4 fail (baseline)
npx expo export --platform android --output-dir dist  # 1 Hermes bundle, exit 0
```

`tests/system/*.test.cjs` (29 tests, all passing) covers Expo Go startup, the single
registration owner, failure containment and unmount fencing, the SDK 58 adapters,
dependency/lock alignment, the single NativeWind css-interop runtime, unchanged npm
scripts and build pipeline, and the preserved Android cleartext setting.

`expo-env.d.ts` is generated by `expo start`, is git-ignored, and is already listed in
`tsconfig.json`; SDK 58 type-checks the `global.css` side-effect import through it, so a
fresh checkout needs one `expo start` before `tsc --noEmit` is meaningful.

The four failing tests are deterministic on the clean base commit and unrelated to the
SDK migration (identical names and counts before and after):

- `dashboard renders available sections while each independent query is loading`
- `dashboard isolates initial query errors and retries without showing false zeroes or empty states`
- `Home tab uses its new title and home icons without changing the other tabs`
- `recent activity shows only the first ten API-ordered records, or all records when fewer exist`

## Custom builds must be rebuilt

Expo Go for SDK 58 opens the project directly, but any custom native artifact built for
SDK 54 — a development client, an EAS build, or a local `android/`/`ios/` project — must
be rebuilt (and the native folders regenerated where they are kept locally) because the
SDK 54 native project and its Gradle/AGP versions are not compatible with SDK 58. This
migration did not run a native build, prebuild, device install or signing step.
