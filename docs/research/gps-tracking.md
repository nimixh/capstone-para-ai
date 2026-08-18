# GPS run/walk tracking in an Expo Android dev client

## TL;DR

`expo-location` can record a run while the app is backgrounded or the screen is off by registering a `TaskManager` task with `Location.startLocationUpdatesAsync` and an Android foreground service. Start it while the app is visibly foregrounded, request precise foreground location first, show the required persistent notification, and use a development build (not Expo Go) containing the native permissions/config. This is feasible for a demo, but it is not a guarantee against OEM battery-management policies, force-stop, permission revocation, or service destruction.

For a 30–60 minute run, use `Accuracy.High`, `timeInterval: 5000`, and `distanceInterval: 5` (or `10` for a battery-friendlier walk). Treat these as request constraints, not a promise: Android may deliver later/fewer points and GPS can be noisy. Android's current Expo implementation applies both interval and distance constraints and does not expose useful deferred batching; Expo's deferred-update fields are iOS-only in the current types.

Store a delta-encoded Google polyline string plus route metadata in `route_json`, rather than verbose raw objects. Keep raw samples only temporarily if needed for debugging. Render the route with `react-native-maps` only if the demo can provision/restrict a Google Maps key in the dev-client build; a keyless SVG/polyline view is much lower-burden.

Deduplicate a local GPS activity against Health Connect's `ExerciseSessionRecord` using the Health Connect record id/package and, where available, `metadata.clientRecordId`; otherwise match exercise type plus overlapping start/end windows and comparable distance. Do not use distance alone.

## Findings

### 1. Expo location capabilities and Android background behavior

- Current Expo Location exposes `Accuracy.Lowest` (~3 km), `Low` (~1 km), `Balanced` (~100 m), `High` (~10 m desired target), `Highest` (best available), and `BestForNavigation` (highest accuracy using additional sensor data). These are quality/power intents, not guarantees. Low accuracy can avoid power-hungry providers such as GPS; urban canyons, trees, buildings, device mode, and Samsung power management can materially reduce accuracy.
- `startLocationUpdatesAsync(taskName, options)` registers a native location consumer that emits `{ data: { locations }, error }` to a Task Manager task. It is the right API for continuous tracking; `watchPositionAsync` is foreground-only.
- `TaskManager.defineTask` must run at module/global initialization, not inside a screen component. On a background launch, no React component may be mounted; if the task is not defined in the loaded JS bundle, Task Manager warns and unregisters the orphaned task.
- On Android, `foregroundService: { notificationTitle, notificationBody, notificationColor?, killServiceOnDestroy? }` requests Expo Location's foreground service. The notification is persistent while recording. `killServiceOnDestroy: false` is the relevant setting to avoid intentionally stopping the service when the host activity is destroyed, but it cannot defeat force-stop, OEM policy, or OS resource decisions.
- Native permissions include `ACCESS_COARSE_LOCATION` and `ACCESS_FINE_LOCATION`. Foreground-service tracking additionally needs `FOREGROUND_SERVICE`; Android 14/API 34 requires `FOREGROUND_SERVICE_LOCATION`. Expo's config supports an `androidForegroundServiceIcon` build-time asset.
- Start the foreground service from a visible app state. Android 12+ restricts background starts, and Android 14's while-in-use permission rules can throw if a location foreground service is created from the background. Expo's current Android implementation explicitly rejects a foreground-service start when the app is not foregrounded.
- A foreground service is the mechanism that makes screen-off/background tracking realistic in a dev client. Reliability verdict: good enough for a supervised Samsung demo when started in-app and the notification remains visible; not production-grade reliability across arbitrary OEM settings. A user force-stop prevents normal background work until relaunch. Test lock-screen, Home, app-switcher swipe, battery saver, approximate-location choice, and a 60-minute run on the target Samsung device.
- `ACCESS_BACKGROUND_LOCATION` is the alternative for background location without the user-initiated foreground service, but it adds a more restrictive permission flow and Google Play policy/review burden. It is unnecessary for this demo's user-started foreground service path, assuming the required foreground-service permissions are in the build.

### 2. Sampling, battery, and accuracy trade-offs

Expo passes `timeInterval` (milliseconds) and `distanceInterval` (meters) to Android's location request. In the current Expo Android implementation, both are set on the same request; the provider can satisfy either/both according to Android provider behavior, so values should be viewed as minimum/requested thresholds rather than exact cadence.

Recommended profiles:

| Use case | accuracy | timeInterval | distanceInterval | Expected trade-off |
|---|---:|---:|---:|---|
| Run/walk default | `High` | 5,000 ms | 5 m | About 12 points/minute when moving; good route detail, moderate battery use |
| Battery-friendlier walk | `High` | 10,000 ms | 10 m | About 6 points/minute; less jitter and battery cost, more corner-cutting |
| Very detailed demo route | `Highest` | 2,000–3,000 ms | 3–5 m | More power, little real-world benefit when GPS accuracy is poor |
| Avoid | `BestForNavigation` for all sessions | 1,000 ms | 0–1 m | Navigation-grade power draw and noisy redundant points for a health-history demo |

Use `High` rather than `BestForNavigation` as the default. A 5-second/5-meter request does not mean exactly 5-second samples: Android fused location may batch, delay, coalesce, or produce an inaccurate fix. Persist timestamps and reported `accuracy` with samples if diagnostics matter. Filter obviously bad fixes before distance accumulation (for example, reject non-finite coordinates, accuracy worse than roughly 50–75 m, and implausible jumps/speeds; retain enough evidence to avoid deleting a legitimate sprint).

Expo's `deferredUpdatesDistance`, `deferredUpdatesTimeout`, and `deferredUpdatesInterval` exist in `LocationTaskOptions`, but are annotated iOS-only in current Expo types. Do not design Android route semantics around deferred updates. Android's current request sets max update delay to the requested interval, so this is not a configurable long batch window in Expo Location.

### 3. Route storage in `route_json`

The existing `route_json TEXT` can hold a JSON object such as `{ "format":"polyline", "points":720, "encoded":"..." }`. Store `started_at`, duration, distance, and quality summary in the activity columns/meta; avoid duplicating every sample as verbose JSON.

Illustrative point counts for a 1-hour activity:

| Requested cadence | Points/hour | Compact raw `[lat,lng]` JSON* | Raw object JSON* | Encoded polyline estimate** |
|---:|---:|---:|---:|---:|
| 2 s | 1,800 | ~41 KB | ~90–145 KB | ~18–36 KB |
| 5 s | 720 | ~16.6 KB | ~36–58 KB | ~7–14 KB |
| 10 s | 360 | ~8.3 KB | ~18–29 KB | ~4–7 KB |
| 15 s | 240 | ~5.5 KB | ~12–19 KB | ~2.5–5 KB |
| 30 s | 120 | ~2.8 KB | ~6–10 KB | ~1.2–2.5 KB |

*Assumes six decimal places, approximately 23 bytes per compact coordinate pair including punctuation; actual JSON varies with sign and formatting. Raw object estimate assumes keys like `lat`, `lng`, `timestamp`, and optionally `accuracy`, at roughly 50–80 bytes/sample. **Polyline estimate assumes typical walking/running deltas, roughly 10–20 encoded characters per point; actual size depends on movement, precision, and latitude. These are planning estimates, not limits.

Google's encoded polyline algorithm stores latitude/longitude deltas as variable-length ASCII characters, normally at 5 decimal places (~1.1 m latitude resolution). It is substantially smaller than raw objects and is directly usable by map polyline components after decoding. If preserving sub-meter/raw GPS diagnostics is important, store a second compressed/debug payload or a short-lived raw sample log, not verbose production route JSON.

Before encoding, simplify the track with a conservative Douglas–Peucker tolerance (for example 3–5 m for a run route), but only after distance/statistics are computed from the filtered samples. Simplification is for display/storage and must not change the authoritative distance. A time/distance stride (e.g. retain at most one point per 5–10 seconds and preserve turns) is simpler but less geometrically controlled.

### 4. Map rendering

`react-native-maps` is compatible with Expo SDK 53+ and react-native-maps 1.22+ through its config plugin. On Android, a Google provider map needs a Google Maps API key in the native manifest/build configuration. Current plugin configuration uses `androidGoogleMapsApiKey` (and `iosGoogleMapsApiKey` if iOS is later added); the native build must be rebuilt after changing it. Restrict the key to the Android application/package and signing certificate where possible, enable only the required Maps SDK, and expect Google Cloud billing/project setup.

For a demo dev client, this is a real provisioning burden: key, Cloud project, enabled API, restrictions, native config, and a fresh EAS/dev-client build. A missing/invalid key commonly appears as a blank/gray Android map. Do not assume an env-expression is substituted unless the app config actually resolves it; verify the generated native manifest.

A keyless alternative is a route-only screen: decode the polyline and draw an SVG path (or a React Native `View`/Canvas polyline) after normalizing points to the view bounds. It has no geographic basemap, tiles, API key, or network dependency, but can show the route, start/end markers, distance, and elapsed time. This is the recommended demo fallback.

### 5. From samples to an activity row

- **Distance:** sort samples by timestamp, reject invalid/poor-quality fixes and implausible jumps, then sum haversine distance between consecutive accepted points. Use Earth radius ~6,371,000 m. Keep the raw provider distance/accuracy diagnostics if available. A short moving median or low-pass filter can reduce jitter, but a speed/jump gate is safer than aggressively smoothing a real route.
- **Duration:** use the accepted track's first and last timestamps for elapsed duration, preferably the session's monotonic/elapsed timing if exposed. Wall-clock timestamps can jump when the device clock changes. If the app pauses recording, store pause intervals or use explicit start/resume/stop state rather than treating GPS silence as elapsed movement.
- **Calories:** GPS alone cannot produce a medically reliable calorie value. Use a transparent estimate such as MET-based energy: `kcal = MET × 3.5 × weightKg / 200 × durationMinutes`; running MET depends on pace and walking MET on speed/grade. If weight is unavailable, use a clearly labelled default or leave calories null. Health Connect may later provide a source-calculated calorie record; do not silently claim the GPS estimate is equivalent.
- **Row mapping:** `type` = run/walk, `started_at` = session start, `duration_s` = elapsed active duration, `distance_m` = filtered haversine total, `calories` = labelled estimate, `points` = product points, `route_json` = encoded polyline + format/precision/count, `source` = local GPS, and `meta_json` = sampling profile, filter counts, mean/max accuracy, and calculation version.

### 6. Overlap with Health Connect exercise sessions

Health Connect's `ExerciseSessionRecord` has a platform record `id`, `startTime`, `endTime`, `exerciseType`, and metadata. `metadata.clientRecordId` is an app-supplied stable identifier when the app itself writes the Health Connect record; it is not guaranteed for records written by another app/device. Health Connect's own deduplication uses `clientRecordId` when supplied; otherwise it uses time interval plus data type and package for its internal dedupe, which is useful context but not a cross-source identity for this app.

For a locally recorded session versus an imported Health Connect session, use this policy:

1. Match exact known source linkage first: Health Connect record id, package name, device/source metadata, or a clientRecordId that this app generated and stored in `meta_json`.
2. Otherwise require same exercise family (running/walking), temporal overlap or start-time difference within about ±5 minutes (expand to ±10 minutes for delayed imports), and end-time/duration agreement within about 10 minutes or 15%.
3. Require distance similarity when both sides have distance: absolute difference ≤500 m for short activities, or relative difference ≤10–15%; allow larger discrepancies for poor GPS, treadmill sessions, or missing route data.
4. If multiple candidates qualify, choose the highest combined time + type + distance score and mark the row `duplicate_candidate`/`needs_review` rather than deleting automatically.
5. Preserve provenance and IDs in `meta_json`; do not merge routes by concatenating them. Prefer one canonical activity row and attach the Health Connect record reference.

The ±5 minute / 10–15% thresholds are product heuristics to validate on Samsung data, not Health Connect guarantees. Start/end times are the strongest cross-source fields; distance is a supporting signal because Health Connect may use a watch, phone, treadmill, pause semantics, or a different GPS filter.

## Recommended default

For the first demo implementation: start tracking only from a visible “Start run/walk” action after requesting precise foreground location; define the task in the app entry module; use `Accuracy.High`, `timeInterval: 5000`, `distanceInterval: 5`, and `foregroundService` with a clear persistent notification. Set `killServiceOnDestroy: false` if the intended behavior is to continue across Activity destruction, and explicitly stop the task on the user’s Stop action. Do not request `ACCESS_BACKGROUND_LOCATION` unless testing proves the foreground-service path insufficient.

Accumulate filtered samples in memory and/or a small session buffer, calculate statistics from the filtered full-resolution samples, simplify for display, encode at 5 decimal places, and save a compact polyline object to `route_json`. Use an SVG route preview for the demo unless a restricted Google Maps key and rebuilt dev client are already available. Store Health Connect record identifiers/source metadata for later dedupe and make the local GPS row source explicit.

## Open questions & risks

- Which Expo SDK/dev-client version is actually pinned? The current docs describe SDK 55/56-era APIs; verify the project's installed `expo-location`, `expo-task-manager`, Android target SDK, and config-plugin behavior before implementation.
- Samsung device model/One UI battery optimization may stop or throttle location despite a foreground notification. Is the app exempted from battery optimization for the demo? Test both screen lock and app-switcher swipe.
- Does Android 13+ notification permission affect visibility or user trust of the foreground-service notification? Verify the build's notification permission/channel behavior on the target device.
- Is `FOREGROUND_SERVICE_LOCATION` declared by the installed Expo SDK/config plugin, and does the generated manifest declare the service type correctly for target SDK 34+? Inspect the EAS build artifact.
- What does “pause” mean? GPS silence, active elapsed time, distance, calorie calculation, and Health Connect session duration must agree.
- What weight/pace source is allowed for calorie estimates, and should calories be null rather than a default estimate?
- Health Connect may import the same exercise from a watch or another app with missing distance/route, delayed availability, timezone offsets, or paused intervals. Keep candidates and provenance instead of destructive auto-dedupe.
- Polyline precision, simplification tolerance, and whether route timestamps/accuracy are needed for future analytics should be decided before data is persisted.
- `react-native-maps` key provisioning can be overkill for a demo and may fail only after a native rebuild. The SVG fallback avoids this entire class of failures.

## Sources

- [Expo Location documentation](https://docs.expo.dev/versions/latest/sdk/location) — accuracy enum meanings, permissions, foreground-service configuration, and location task options.
- [Expo Location source: `Location.ts`](https://github.com/expo/expo/blob/main/packages/expo-location/src/Location.ts) — `startLocationUpdatesAsync`, stop/status APIs, and task callback shape.
- [Expo Location Android `LocationHelpers.kt`](https://github.com/expo/expo/blob/main/packages/expo-location/android/src/main/java/expo/modules/location/LocationHelpers.kt) — Android interval/distance request mapping and update request behavior.
- [Expo TaskManager source](https://github.com/expo/expo/blob/main/packages/expo-task-manager/src/TaskManager.ts) — global `defineTask` requirement and executor lookup behavior.
- [Android: restrictions on starting foreground services from the background](https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start) — Android 12+ and Android 14 while-in-use/location start restrictions.
- [Android foreground service overview](https://developer.android.com/develop/background-work/services/fgs) — foreground-service lifecycle and user-visible notification model.
- [react-native-maps installation](https://github.com/react-native-maps/react-native-maps/blob/master/docs/installation.md) — Expo plugin and Android/iOS Google Maps API-key configuration.
- [Android Health Connect workout experiences](https://developer.android.com/health-and-fitness/health-connect/experiences/workouts) — `ExerciseSessionRecord`, `clientRecordId`, and exercise route/session workflow.
- [Android Health Connect write data](https://developer.android.com/health-and-fitness/health-connect/write-data) — record `id`, `clientRecordId`, and metadata fields.
- [Android Health Connect migration/deduplication notes](https://developer.android.com/health-and-fitness/health-connect/migration/android-13-to-14) — Health Connect dedupe behavior for client IDs and time/type/package fallback.
- [Encoded Polyline Algorithm Format](https://developers.google.com/maps/documentation/utilities/polylinealgorithm) — delta encoding and precision format.
