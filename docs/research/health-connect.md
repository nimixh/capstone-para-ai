# Health Connect for an Expo React Native app

## TL;DR

- Use `react-native-health-connect` v4.1.3 (MIT; Android-only), not the deprecated `expo-health-connect` package.
- It now ships its Expo integration/config plugin; it cannot run in Expo Go. Use an Expo development/custom client and rebuild with EAS after adding the plugin.
- The plugin declares the Health Connect Android dependency/manifest integration; the package README also recommends `expo-build-properties` with compile/target SDK 36 and min SDK 26.
- On Android 14+, Health Connect is part of the framework; on older supported Android it must be installed separately. The device must have Health Connect available.
- The app must initialize the client, request per-record read permissions at runtime, and handle users granting only a subset. Reads and writes are both exposed; aggregation is exposed for common totals/averages.
- The practical first slice is Steps, HeartRate, SleepSession, ExerciseSession, ActiveCaloriesBurned, TotalCaloriesBurned, Distance, Weight, and optionally Nutrition/RestingHeartRate.
- Health Connect records are interval, instantaneous, or sample-based objects; they are not already shaped like the app tables. Preserve HC record UUID/origin and the original payload in `meta_json`.
- Foreground refresh is the safest default. `getChanges` supports incremental sync, but its tokens expire after 30 days; background reads require an extra Android permission and are not push delivery.
- Google Play health-data declarations are a distribution/compliance requirement. They are not needed merely to sideload a demo APK, but Android manifest/runtime permissions and the Health Connect UI approval still are.
- Recommended ingestion is idempotent upsert by `(source, HC metadata.id)` and a bounded foreground sync window; use `aggregateRecord`/`aggregateGroupByDuration` for dashboard totals rather than duplicating every raw step slice.

## Findings

### Library, Expo compatibility, and maintenance

The leading library is [`matinzd/react-native-health-connect`](https://github.com/matinzd/react-native-health-connect). At research time (2026-08-18), the repository `package.json` reports version **4.1.3**, MIT license, 251 commits on `main`, and an Expo example. Its README says v2 requires React Native 0.71+ (latest patch), Health Connect requires minSdk 26, and the package supports old and new architecture.

For Expo, the current README explicitly says:

- the package **cannot be used in Expo Go**;
- custom managed apps are supported;
- as of v4, Expo integration is inside `react-native-health-connect`; `expo-health-connect` is deprecated;
- add `"react-native-health-connect"` to `expo.plugins`;
- add `expo-build-properties` and set Android compile/target SDK 36 and min SDK 26 if needed;
- run prebuild/rebuild and create a new EAS development build (`eas build --profile development --platform android`);
- no manual `MainActivity` permission delegate setup is needed in an Expo project because the bundled Expo module registers it.

The library API includes `initialize`, `requestPermission`, `getGrantedPermissions`, `revokeAllPermissions`, `readRecords`, `readRecord`, `insertRecords`, `updateRecords`, `deleteRecords`, `deleteRecordsByUuids`, `aggregateRecord`, `aggregateGroupByDuration`, `aggregateGroupByPeriod`, `getChanges`, and exercise-route permission/request support. `readRecords` accepts an ISO time-range filter, optional data-origin filter, ordering, page size, and page token. `aggregateRecord` is not universal: only record types supported by Health Connect aggregation should be requested.

Useful real-world usage was found in [LiamMorrow/LiftLog](https://github.com/LiamMorrow/LiftLog/blob/main/app/src/services/health-export-service.android.ts), which imports `initialize`, `requestPermission`, `ExerciseSessionRecord`, and `insertRecords`. The library’s own [record types](https://github.com/matinzd/react-native-health-connect/blob/main/src/types/records.types.ts) and [aggregate types](https://github.com/matinzd/react-native-health-connect/blob/main/src/types/aggregate.types.ts) are the most reliable shape reference.

### What records look like

Common base fields are `metadata` (including HC UUID, last-modified time, client record fields, data origin, and device where available), plus either `time`, or `startTime`/`endTime`. Library value objects expose normalized unit fields such as `inKilocalories`, `inMeters`, `inKilograms`, `inGrams`, and `inMillimetersOfMercury`.

| Health Connect record | Practical shape / useful fields | Ingestion note |
|---|---|---|
| `Steps` | interval: `startTime`, `endTime`, `count: number`, `metadata` | Usually aggregate by day/hour for dashboard; raw intervals can overlap across sources. |
| `HeartRate` | interval plus `samples: [{ time, beatsPerMinute }]` | One HC record may contain many samples; flatten samples to metric rows or retain record payload and emit one row per sample. |
| `RestingHeartRate` | instantaneous `time`, `beatsPerMinute` | Good daily metric; availability depends on connected source. |
| `SleepSession` | interval, optional `title`, `notes`, `stages: [{ startTime, endTime, stage }]` | Session duration comes from start/end; stages should remain in `meta_json` unless a stage table is added. |
| `ExerciseSession` | interval, `exerciseType: number`, optional `title`, `notes`, `laps`, `segments`, `exerciseRoute` | Natural `activities` row. Exercise route requires separate route permission/request and may be absent. |
| `ActiveCaloriesBurned` | interval, `energy` (`inCalories`, `inJoules`, `inKilocalories`, `inKilojoules`) | Natural metric; choose kilocalories as canonical unit. |
| `TotalCaloriesBurned` | interval, same `energy` shape | Keep distinct from active calories; do not add them together. |
| `Distance` | interval, `distance` length (`inMeters` etc.) | Natural metric; exercise distance can also be copied to an activity only when it is clearly tied to that session. |
| `Weight` | instantaneous `time`, `weight` mass (`inKilograms`, etc.) | Natural metric; choose kilograms. |
| `Nutrition` | interval, optional `energy`, nutrient mass fields (`protein`, `totalCarbohydrate`, `totalFat`, `sugar`, etc.), `name`, `mealType` | Sparse and source-dependent; store selected nutrient values as separate metric rows and full record in metadata. |
| `Hydration` | interval, `volume` | Useful optional metric; canonicalize to liters or milliliters. |
| `Height` | instantaneous `time`, `height` length | Low-frequency profile metric. |
| `BloodPressure` | instantaneous `systolic`/`diastolic` pressure and measurement context | Health data, not needed for first fitness slice; canonicalize mmHg. |
| `OxygenSaturation` | instantaneous `percentage` | Optional wellness metric. |
| `RespiratoryRate` | instantaneous `rate` | Optional wellness metric. |
| `FloorsClimbed` | interval, `floors: number` | Useful activity metric. |
| `ElevationGained` | interval, `elevation` length | Optional activity metric. |
| `Vo2Max` | instantaneous `vo2MillilitersPerMinuteKilogram` plus method | Optional; preserve measurement method. |

The library’s aggregate result types cover, among others, active calories (`ACTIVE_CALORIES_TOTAL`), total calories (`ENERGY_TOTAL`), exercise duration (`EXERCISE_DURATION_TOTAL`), heart rate average/min/max/count, steps (`COUNT_TOTAL`), distance, hydration, weight average/min/max, nutrition totals, sleep duration (`SLEEP_DURATION_TOTAL`), floors, elevation, and speed/power/cadence. Aggregation is the right API for daily totals, but raw reads remain needed for sessions, sleep stages, HR samples, provenance, and incremental reconciliation.

### Permissions and Android reality

The flow is:

1. Ensure Health Connect is available. Android 14+ includes it in the framework; earlier Android versions use the Health Connect app from Google Play. If unavailable, show a disabled integration state rather than treating it as a generic permission denial.
2. Call `initialize()`.
3. Call `requestPermission([{ accessType: 'read', recordType: 'Steps' }, ...])` for exactly the records needed. Add write permissions only if the app writes records.
4. Check the returned grants (or `getGrantedPermissions`) because the user can approve some record types and deny others. Re-requesting should be safe and should not be treated as a one-time global grant.
5. Read with a bounded ISO time range and pagination; send the user to Health Connect settings when they need to change grants.

The Android API uses per-record manifest declarations such as `android.permission.health.READ_STEPS`, `READ_HEART_RATE`, `READ_SLEEP`, `READ_EXERCISE`, `READ_DISTANCE`, `READ_WEIGHT`, `READ_ACTIVE_CALORIES_BURNED`, and `READ_NUTRITION`; the library config plugin handles its normal manifest integration, but the runtime Health Connect permission sheet remains mandatory.

Additional access is separate:

- background read: `android.permission.health.READ_HEALTH_DATA_IN_BACKGROUND` / library permission record `BackgroundAccessPermission`;
- historical data older than 30 days: `android.permission.health.READ_HEALTH_DATA_HISTORY` (where applicable to the API/library version).

Those are not substitutes for the individual record permissions. Request only what the product actually uses. Health Connect grants control to the user and may return no data even when the API call itself succeeds.

**Play Console:** Google’s health-app declaration/access review applies when distributing through Google Play. The library README currently says Play Console is the declaration path and notes approval/whitelist propagation can take time. This project is explicitly a sideloaded demo and will not launch in stores: Play Console declaration/review is therefore not a blocker for the demo APK. It does **not** eliminate the Android manifest declarations, runtime per-record grant, Health Connect installation/availability, or user consent. Re-check Google’s policy before any future Play distribution; policy and declaration forms can change.

### Background/passive delivery

Health Connect is an on-device store and API, not a general-purpose push stream to JavaScript. The library exposes `getChanges` with a change token: it returns upsertions, deletions, `nextChangesToken`, `hasMore`, and token-expiry status. Tokens are documented by the library as expiring after **30 days**, so a durable sync must checkpoint frequently and fall back to a time-range read when expired.

Health Connect’s Android background-read permission permits reads while the app is backgrounded, but obtaining it is a separate user-sensitive permission and does not itself schedule JS work or guarantee immediate delivery. A production background sync would need Android scheduling/native lifecycle work and careful battery/privacy handling. For this demo, foreground-on-open / pull-to-refresh is realistic and testable. A later incremental sync can run on foreground using `getChanges`; do not design UI correctness around continuous passive updates.

### Proposed HC-to-existing-schema mapping

Canonical values below are numeric values in the stated unit; `recorded_at` is the HC `time` or `startTime` (for interval records, use `startTime` unless the product explicitly wants end-time semantics). Store `source = 'health_connect'`, the HC record type, metadata UUID, data origin, end time, and original record in `meta_json`.

| HC record / field | Our table | `type` string | `value` / columns | `unit` / activity fields |
|---|---|---|---|---|
| `Steps.count` | `metric_samples` | `steps` | `count` | `steps` |
| `HeartRate.samples[*]` | `metric_samples` | `heart_rate` | `beatsPerMinute` per sample | `bpm` |
| `RestingHeartRate.beatsPerMinute` | `metric_samples` | `resting_heart_rate` | bpm | `bpm` |
| `SleepSession` | `activities` | `sleep` | — | `started_at=startTime`, `duration_s=end-start`, `title`, stages in `meta_json` |
| `ExerciseSession` | `activities` | `exercise_session` (or mapped subtype) | — | `started_at`, `duration_s`, `title`, `note=notes`, route in `route_json`, exercise type/source metadata |
| `ExerciseSession.exerciseRoute.route` | `activities` | same activity row | — | `route_json` as original route points; do not create a separate activity |
| `ActiveCaloriesBurned.energy` | `metric_samples` | `active_calories` | `energy.inKilocalories` | `kcal` |
| `TotalCaloriesBurned.energy` | `metric_samples` | `total_calories` | `energy.inKilocalories` | `kcal` |
| `Distance.distance` | `metric_samples` | `distance` | `distance.inMeters` | `m` |
| `ExerciseSession` distance when unambiguously linked | `activities` | activity subtype | — | `distance_m=distance.inMeters`; avoid double counting standalone Distance records |
| `Weight.weight` | `metric_samples` | `weight` | `weight.inKilograms` | `kg` |
| `Nutrition.energy` | `metric_samples` | `nutrition_energy` | `energy.inKilocalories` | `kcal` |
| `Nutrition.protein` | `metric_samples` | `nutrition_protein` | `protein.inGrams` | `g` |
| `Nutrition.totalCarbohydrate` | `metric_samples` | `nutrition_carbohydrate` | `totalCarbohydrate.inGrams` | `g` |
| `Nutrition.totalFat` | `metric_samples` | `nutrition_fat` | `totalFat.inGrams` | `g` |
| `Hydration.volume` | `metric_samples` | `hydration` | `volume.inLiters` (or ml consistently) | `L` |
| `FloorsClimbed.floors` | `metric_samples` | `floors_climbed` | `floors` | `floors` |
| `ElevationGained.elevation` | `metric_samples` | `elevation_gained` | `elevation.inMeters` | `m` |
| `OxygenSaturation.percentage` | `metric_samples` | `oxygen_saturation` | percentage | `%` |
| `RespiratoryRate.rate` | `metric_samples` | `respiratory_rate` | rate | `breaths/min` |
| `BloodPressure.systolic/diastolic` | `metric_samples` | `blood_pressure_systolic` / `blood_pressure_diastolic` | respective pressure value | `mmHg` |
| `Vo2Max.vo2MillilitersPerMinuteKilogram` | `metric_samples` | `vo2_max` | value | `mL/kg/min` |

`id` should remain the app’s local primary key. Since the schema has no HC UUID column, put a stable identity in `meta_json` and enforce idempotence in the ingestion layer (or add a future unique/indexed external-ID field). Do not use `recorded_at` alone as identity: multiple devices/sources can emit overlapping intervals and records can be edited/deleted.

## Recommended default

Implement an Android-only `HealthConnectSource` around `react-native-health-connect` v4.1.3. Configure the plugin and SDK levels, build an EAS dev client, and gate the integration on `initialize()`/availability. Start with read permissions for `Steps`, `HeartRate`, `SleepSession`, `ExerciseSession`, `ActiveCaloriesBurned`, `TotalCaloriesBurned`, `Distance`, and `Weight`; add `RestingHeartRate` and Nutrition only if the demo UI uses them. On app foreground, request/check grants, run a bounded initial read (for example, recent 30 days unless historical permission is deliberately added), normalize units, and upsert using HC metadata ID + source. Use aggregate APIs for daily steps/calories/distance cards, raw records for sessions, sleep stages, provenance, and HR samples. Add `getChanges` checkpointing only after the foreground path works; keep foreground refresh as the correctness fallback.

## Open questions & risks

- Which Android API/library version is the actual EAS build using? Confirm compile/target SDK and Android device API; Health Connect behavior differs between Android 13 and Android 14+.
- Does the app need data older than 30 days? If yes, add the history permission and policy/UX for that sensitive request; otherwise bound the first sync.
- What is the canonical identity migration path? `meta_json` works for the demo but is weaker than a unique external-record key, especially for update/delete reconciliation.
- Aggregates can merge data from multiple origins and records can overlap; choose whether the product wants “all sources” or a selected origin and avoid summing active + total calories.
- Health Connect availability and populated data depend on installed provider apps, connected watches, user grants, and device OEM behavior; an empty result is not necessarily a bug.
- Exercise route access is separately sensitive and may require a distinct permission/request; do not assume every ExerciseSession has a route, calories, or distance.
- Nutrition is highly sparse and field-heavy; do not make it part of the first migration unless there is a concrete UI/use case.
- Background access is not passive push. Android scheduling, battery restrictions, permission review, and JS/native lifecycle make it a later enhancement.
- The library’s TypeScript types and native implementation should be pinned/retested together; public examples in the ecosystem have exposed occasional shape mismatches around rich exercise records. Treat the library’s current source as authoritative and test on a real device.
- Play distribution is out of scope for this demo, but future Play release requires current Health Connect declaration/policy review and may have approval/propagation delay.

## Sources

- [React Native Health Connect README (v4 Expo installation, requirements, API overview)](https://github.com/matinzd/react-native-health-connect)
- [React Native Health Connect package.json (version 4.1.3)](https://raw.githubusercontent.com/matinzd/react-native-health-connect/main/package.json)
- [React Native Health Connect record type definitions](https://github.com/matinzd/react-native-health-connect/blob/main/src/types/records.types.ts)
- [React Native Health Connect aggregate type definitions](https://github.com/matinzd/react-native-health-connect/blob/main/src/types/aggregate.types.ts)
- [React Native Health Connect requestPermission docs](https://matinzd.github.io/react-native-health-connect/docs/permissions)
- [React Native Health Connect getChanges docs](https://matinzd.github.io/react-native-health-connect/docs/api/methods/17-getChanges)
- [Android Developers: Health Connect data types and permissions](https://developer.android.com/health-and-fitness/guides/health-connect/plan/data-types)
- [Android Developers: Health Connect get started](https://developer.android.com/health-and-fitness/guides/health-connect/develop/get-started)
- [Android Developers: Health Connect permissions](https://developer.android.com/health-and-fitness/guides/health-connect/develop/permissions)
- [Google Play: Health Connect data access / health apps declaration](https://support.google.com/googleplay/android-developer/answer/14738291)
- [Expo: Config plugins](https://docs.expo.dev/config-plugins/plugins/)
- [LiamMorrow/LiftLog real-world Health Connect usage](https://github.com/LiamMorrow/LiftLog/blob/main/app/src/services/health-export-service.android.ts)
