# Keyless route-map rendering options for Expo React Native

Research date: 2026-08-18. Scope: Android-first Expo dev-client demo; no store launch requirement.

## TL;DR

Use a `react-native-webview` containing a locally bundled Leaflet HTML/JS/CSS page and load only the visible OSM tiles at runtime. It is genuinely keyless, keeps the existing native dependency surface small, and gives Leaflet route fitting and gestures. The map must visibly attribute OSM and should be treated as online-only.

`react-native-maps` does not become keyless merely because `UrlTile` points at OSM: on Android its default native provider is Google Maps, and the library’s installation docs require a Google Maps Android SDK API key. `UrlTile` is an overlay, not a replacement for the native provider. `expo-maps` has the same Google-key problem on Android and is currently alpha in the latest Expo docs (SDK 57 docs endpoint).

Manual compositing is technically keyless but is the least attractive implementation: the app must implement Web Mercator tile math, viewport/gesture behavior, image loading/caching, and SVG alignment itself. It is reasonable only for a fixed, non-interactive thumbnail.

## Findings

| Option | Keyless on Android? | Interaction / route overlay | Main implementation and operational cost | Assessment for this demo |
|---|---|---|---|---|
| WebView + Leaflet + OSM | Yes; tile requests go to the configured tile host, not Google | Leaflet supplies pan/zoom and `L.polyline`; WebView is a nested gesture surface inside the surrounding `ScrollView`, so give it a fixed height and decide whether map gestures should capture touches | One native dependency; bundle Leaflet HTML, JS, and CSS locally. Tile requests still need network at view time. | **Recommended default** |
| `react-native-maps` + `UrlTile` | **No on Android with the normal provider**; Android uses Google Maps and requires its SDK key | Native gestures and `Polyline`/`UrlTile`; nested scrolling can still need testing | Adds native map provider/build configuration and a Google Cloud key/billing setup despite using OSM imagery | Reject for a keyless ticket |
| Manual RN tile grid + SVG | Yes | No map gestures unless implemented; fixed route thumbnail is feasible | Fetch visible 256px PNG tiles, calculate XYZ coordinates, position them in a world-pixel canvas, and project the route into the same canvas. Add caching, cancellation, bounds, antimeridian/pole handling, and attribution | Acceptable only as a static thumbnail; otherwise bespoke complexity is too high |
| `expo-maps` | **No** for Android: it exposes Google Maps on Android and requires an Android Google Maps API key | Native Google map supports polylines and gestures | Latest docs describe the package as alpha and development-build-only; custom raster tile sources are not exposed in the documented Android `GoogleMaps.View` API | Not a keyless option |

### 1. WebView + Leaflet: local bundle and runtime behavior

This can be keyless without a CDN. Leaflet can be installed from npm and its production JavaScript/CSS copied into an app asset or embedded into the HTML string supplied to WebView. `react-native-webview` supports `source={{html: ...}}` and a `baseUrl`; therefore the HTML/Leaflet runtime does not need to be downloaded from a CDN. An `expo-asset`-managed local HTML file is also possible, but Android local-file loading has caveats in the WebView documentation: Android local HTML normally needs `file:///android_asset/`, and the guide notes that local HTML files are not consistently straightforward across platforms. For this Expo demo, an inline/generated HTML document with the bundled Leaflet JS/CSS is the lower-risk packaging shape; do not use remote script tags.

The tiles remain network resources loaded by Leaflet when the map is viewed, e.g. `https://tile.openstreetmap.org/{z}/{x}/{y}.png`. Use `L.tileLayer` with visible attribution and a route `L.polyline`. Fit the map to route bounds after initialization. Set a fixed map height; otherwise a WebView or map div can collapse to zero height.

A WebView inside a React Native `ScrollView` creates competing vertical gestures. A small map can be made non-interactive (`scrollWheelZoom: false`, disable dragging/touch zoom) if it is only a visual route context. If interaction is desired, keep the map at a bounded height, test one-finger vertical drag versus parent scrolling on the Samsung device, and provide an explicit map area/gesture affordance. Messages between the page and RN are available through WebView’s messaging API if route data or resize events need to cross the boundary.

### 2. The `react-native-maps` key question — answered with evidence

**Verdict: `UrlTile` does not remove the Android Google-provider API-key requirement.**

Evidence from the current `react-native-maps` sources/docs (read 2026-08-18):

* `docs/installation.md` says: “On Android, one has to use Google Maps … which in turn requires you to obtain an API key for the Android SDK.” The same page says Google billing-account setup is required and shows the Android manifest `com.google.android.geo.API_KEY` entry.
* `docs/mapview.md` says `provider` is Google when set to `"google"`, while leaving it unset uses the native framework: MapKit on iOS and **GoogleMaps on Android**. Thus omitting `PROVIDER_GOOGLE` on Android does not switch to an OSM-native provider.
* The `UrlTile` README/docs example accepts a URL template such as `http://c.tile.openstreetmap.org/{z}/{x}/{y}.png`; current source `src/MapUrlTile.tsx` documents the HTTPS-compatible `{x}`, `{y}`, `{z}` template and exports `MapUrlTile` through `src/index.ts`.
* Current `src/MapUrlTile.tsx` decorates the component with the Google provider on Android using `USES_DEFAULT_IMPLEMENTATION`. That is an overlay attached to the provider’s map implementation; it is not a standalone tile renderer and does not bypass Google Maps initialization.

So an Android `MapView` plus OSM `UrlTile` still needs a working Google Maps Android SDK configuration/key. `mapType="none"` can hide the Google basemap in some setups, but it does not turn the component into a keyless OSM canvas; do not rely on it for this requirement.

### 3. Manual tile compositing

OSM standard tiles are 256x256 PNGs in XYZ/Slippy format: `https://tile.openstreetmap.org/{z}/{x}/{y}.png`. At zoom `z`, `n = 2^z`; for longitude `lon` and latitude `lat` (degrees):

* `x = floor((lon + 180) / 360 * n)`
* `y = floor((1 - asinh(tan(lat * pi / 180)) / pi) / 2 * n)`

For route overlay alignment, use fractional world coordinates rather than only tile indices: `worldX = ((lon + 180)/360) * n * 256`; `worldY = ((1 - asinh(tan(latRad))/pi)/2) * n * 256`. Choose a zoom/bounds, subtract a viewport origin, render only intersecting tiles, and draw the SVG polyline using those same local pixel coordinates. Clamp latitude to Web Mercator’s approximately ±85.0511°.

A simple fixed thumbnail may need roughly 4–16 visible tiles depending on route extent and zoom. A pannable/zoomable implementation becomes a map engine: tile requests need cancellation and caching, tiles need correct z/x/y wrapping, route coordinates need reprojecting whenever zoom/origin changes, and the image grid must remain synchronized with SVG. Direct `<Image>` requests also make it harder to meet OSM’s identification and caching requirements than a browser/Leaflet path.

### 4. `expo-maps` state

The latest Expo Maps documentation available at the latest docs endpoint is version v57.0.0 and labels `expo-maps` **alpha**, development-build-only, not Expo Go. It describes Apple Maps on iOS and Google Maps on Android. Android setup explicitly requires a Google Cloud project, Maps SDK for Android enabled, an Android-restricted API key, and a new development build. The documented Android view API exposes Google map options, markers, polygons, circles, and polylines; it does not document a custom raster tile URL/source or OSM tile layer. It is therefore neither keyless nor a suitable OSM renderer for this ticket.

### 5. OSM tiles, attribution, and alternative hosts

The OSMF Tile Usage Policy says standard tiles must use exactly `https://tile.openstreetmap.org/{z}/{x}/{y}.png`, provide visible licence attribution, send a distinct application-identifying User-Agent, honor HTTP caching (or cache at least seven days when necessary), and avoid bulk downloading/prefetch/offline features. Normal human interactive viewing of the current viewport with modest browser-like look-ahead is listed as permitted. Availability is best effort with no SLA, and access may be blocked if use harms the service.

At minimum show a visible, non-hidden link/text such as `© OpenStreetMap contributors`, linking to `https://www.openstreetmap.org/copyright`; include it in the map UI rather than only in an unrelated About screen. Do not prefetch route areas or build an offline tile pack from OSM standard tiles.

CARTO raster basemaps are a possible demo alternative, but they are not “unconditionally free OSM tiles”: the public basemap-styles example uses attribution `© OpenStreetMap, © CARTO`, and the OSM provider list identifies CARTO attribution as `Map tiles by Carto, under CC BY 3.0. Data by OpenStreetMap, under ODbL`, with registration/commercial-use terms needing verification. Use CARTO only after checking its current terms and rate limits; it does not eliminate attribution or necessarily eliminate an account/key. A provider with an explicit free/demo tier and documented mobile terms is safer than assuming any public raster URL is production-ready.

## Recommended default

Implement a bounded WebView route map with Leaflet packaged locally (no CDN JavaScript/CSS), OSM tiles fetched only for the visible viewport, the route passed into the page as data, and a visible clickable OSM attribution. Start with map gestures disabled or tightly bounded inside the parent `ScrollView`; enable pan/zoom only if the demo needs it. This meets the keyless constraint with the least bespoke geospatial code and avoids Google SDK configuration.

Expected direct cost for the demo: **$0** in library/API-key fees. Expected non-cash cost: one small native dependency/build change plus implementation/testing time; runtime requires network access and OSM tile availability. This is not a commitment that OSM’s community tile service is appropriate for a launched/high-volume product.

## Open questions & risks

* Confirm the repository’s Expo SDK/package versions before choosing the WebView install command; the research date is 2026-08-18, while Expo’s current Maps docs are v57 and alpha.
* Decide whether the route is purely a thumbnail. If yes, manual composition could avoid WebView overhead; if no, Leaflet is substantially safer than implementing gestures and reprojection in RN.
* Test WebView touch arbitration on the target Samsung device and Android version, especially a vertical drag beginning over the map.
* Test offline/poor-network presentation: show a neutral fallback/placeholder rather than assuming tiles load.
* Ensure the HTML bundle has no CDN references and that Leaflet’s local CSS/image asset handling works in the chosen WebView source mode.
* OSMF policy requests a distinct stable User-Agent for apps. A WebView/browser request may satisfy browser behavior, but native/manual fetching should be reviewed for a clear app identifier; confirm what headers the chosen path can actually control.
* OSM tiles have no SLA and can change policy or block unsuitable traffic. Revisit a hosted OSM-derived provider or self-hosted tiles if the demo becomes public or high volume.
* OSM attribution and any CARTO attribution/license text must remain visible and not be covered by route controls, clipping, or parent UI.

## Sources

* [react-native-maps installation docs](https://github.com/react-native-maps/react-native-maps/blob/master/docs/installation.md) — Android Google provider/API-key requirement, Expo plugin, billing warning.
* [react-native-maps MapView docs](https://github.com/react-native-maps/react-native-maps/blob/master/docs/mapview.md) — provider default: MapKit on iOS, GoogleMaps on Android.
* [react-native-maps UrlTile source](https://github.com/react-native-maps/react-native-maps/blob/master/src/MapUrlTile.tsx) — `{x}/{y}/{z}` URL template and Android provider decoration.
* [react-native-maps tile docs](https://github.com/react-native-maps/react-native-maps/blob/master/docs/tiles.md) — URLTile props and OSM template example.
* [Expo Maps docs (v57.0.0, alpha)](https://docs.expo.dev/versions/latest/sdk/maps/) — Android Google Maps, required API key, supported view API.
* [react-native-webview Guide](https://github.com/react-native-webview/react-native-webview/blob/master/docs/Guide.md) and [Reference](https://github.com/react-native-webview/react-native-webview/blob/master/docs/Reference.md) — inline HTML, local HTML caveats, `source` behavior.
* [Leaflet reference: TileLayer](https://leafletjs.com/reference.html) and [quick start](https://leafletjs.com/examples/quick-start/) — tile URL templates, attribution, polyline/map usage.
* [OSM Foundation Tile Usage Policy](https://operations.osmfoundation.org/policies/tiles/) — URL, attribution, User-Agent, caching, no bulk/offline tile use, no SLA.
* [OSM Slippy map tilenames](https://wiki.openstreetmap.org/wiki/Slippy_map_tilenames) — XYZ tile math, 256px tiles, Web Mercator formulas.
* [CARTO public basemap styles](https://github.com/CartoDB/basemap-styles) and [OSM raster tile provider list](https://wiki.openstreetmap.org/wiki/Raster_tile_providers) — example attribution and provider-term caveats.
