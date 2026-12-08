# Move the Expo SDK 58 migration to mobile main
Isolate the existing local migration on `build/expo-sdk-58` from remote mobile `main`, verify it, and deliver it by pull request. Do not mix Bancamiga feature edits or unrelated local work.

## Specs

- S1 — “La migracion a expo 58 debe estar en el repo main y en los worktrees!”
- S2 — “The installed version of Expo Go is for SDK 58.” / “The project you opened uses SDK 54.”
- S3 — “Validá y abrí el PR de Expo 58” / “Aislá la migración de los cambios ajenos, probala y abrí un PR hacia main. Tras el merge, actualizamos Bancamiga y los worktrees activos sin pisar cambios locales.”

## Tasks

- T1 [S1–S3] — Expo 58 and required runtime compatibility integrated on clean remote main. Commit: the implementation commit introducing this task file.
- T2 [S1–S3] — Independent verification complete; native review pending. Commit: inherits T1.
- T3 [S3] — Publish one SDK 58 PR and verify it; no merge or deployment. Commit: inherits T1.

## Log

- L1: “La migracion a expo 58 debe estar en el repo main y en los worktrees!”
- L2: GitHub `main` and clean `56ede33` declare Expo `~54.0.33`; the dirty main checkout declares, locks and runs `58.1.1`. No existing Expo 58 PR found. The SDK58 worktree is separate from main and Bancamiga local edits.
- L3: Historic input is `app_movil/odd/tasks/expo58-runtime-repair.md`; it records prior isolated runtime verification, but no commit or delivery. The SDK integration preserves the target repo’s npm contract rather than introducing a package-manager migration.
- L4: On the final scrubbed snapshot, clean npm install, Expo dependency check, TypeScript, 29 focused tests, and Android Hermes export passed. The full suite passed 374 tests and reproduced the same four baseline Home failures. Independent verification confirmed dependency alignment, TypeScript, and the same suite results. No native build or device check was attempted.
- L5: Keep npm lock, startup/notification fixes, required compatibility adapters, and verification together as one SDK build unit. This exceeds the advisory line budget primarily due to the generated lock and regression tests; no feature-tree or environment changes are included.
