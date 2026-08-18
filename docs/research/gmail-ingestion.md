# Gmail ingestion for Swiggy/Zomato order emails

## TL;DR

- OAuth is feasible in an Android Expo development client, but Gmail access is not ordinary sign-in: request `https://www.googleapis.com/auth/gmail.readonly`, use a native Android OAuth client (package name + signing-certificate SHA-1), and register the app scheme/deep link in the build. Expo SDK 57 docs still describe `expo-auth-session` as browser OAuth and recommend Google Sign-In for provider-specific native auth; `expo-auth-session` can nevertheless use Google’s authorization-code/PKCE flow.
- `gmail.readonly` is a sensitive/restricted mailbox-data scope in practice. For an unpublished experimental demo, configure the consent screen as External, add each tester as a test user, and expect the unverified-app warning. Verification is not required while it remains a development/test build, but public launch would require verification, privacy policy/site details, and potentially a substantial review burden.
- Use `messages.list` + Gmail `q` for the first/backfill scan and as the resilient fallback. Store a Gmail `historyId` after the scan and use `history.list(startHistoryId=...)` for periodic incremental scans; on HTTP 404/expired history, redo a bounded full query scan. Store processed Gmail message IDs as an idempotency guard.
- Public evidence is sparse and templates can change. A Zomato automation gist shows plain-text markers such as `Delivered`, `Total paid - ₹...`, and item lines containing `X`/quantity; a Swiggy order document describes order number, items, delivery address/time, total, and rating link. Treat sender/subject as discovery hints, not a stable contract; inspect the user’s actual Gmail messages.
- Start with deterministic MIME/HTML-to-text parsing and platform-specific patterns; use an LLM only as a constrained fallback for ambiguous item/restaurant extraction. Put Gmail access and LLM calls behind a server/API boundary (the planned Expo route), not device-direct OpenAI calls or a long-lived refresh token in the client.

## Findings

### 1. Android Expo OAuth mechanics

Current Expo AuthSession documentation (SDK 57 reference, retrieved 2026-08-18) says `expo-auth-session` is browser-based OAuth/OIDC and supports Android, iOS, web, and Expo Go. It requires `expo-crypto`; a standalone/development build needs an app `scheme` and a rebuild. `makeRedirectUri` examples are `my-scheme://redirect` in a development build and an `exp://.../--/redirect` URL in Expo Go. In an EAS dev client, use the custom scheme compiled into the app, not an Expo Go redirect.

For Google’s provider implementation, the platform-selected client ID is `androidClientId` on Android, `iosClientId` on iOS, and `webClientId` on web. Installed apps default to response type `code`; PKCE is enabled by default. The provider’s native fallback is `${Application.applicationId}:/oauthredirect` (for example, `com.example.app:/oauthredirect`) when running standalone/bare. Explicitly log the exact redirect URI during setup and keep the scheme/package ID consistent with app config and the Cloud client.

Google Cloud client types needed for this Android-first project:

1. Android OAuth client: Android package/application ID and SHA-1 of the certificate signing the dev client. EAS development credentials and a locally signed build can have different certificates; register the certificate actually signing the installed build (and add another client/fingerprint if needed).
2. Web OAuth client: useful for web/server-side OAuth or a backend callback. Do not put its client secret in the Expo bundle. If the planned API route exchanges authorization codes, use a server-side web client and HTTPS callback there rather than pretending an Android client is confidential.
3. iOS OAuth client: only needed if/when the same app supports iOS; it uses the bundle ID (and optional App Store/Team metadata). It is not required for an Android-only demo, despite Expo’s Google config accepting the field.

Important product-specific caveat: Expo currently recommends `@react-native-google-signin/google-signin` (or react-native-nitro-google-signin) where available because it supplies native provider-specific behavior and requires a development build/config plugin. If the team specifically chooses `expo-auth-session`, it remains viable for browser authorization-code/PKCE, but it is not the recommended native Google sign-in library.

### 2. Scope and verification friction

`gmail.readonly` permits reading the user’s messages; it is much broader than identity scopes and exposes highly sensitive personal data. The consent screen must accurately explain that order emails are read and how content is processed/stored. For an External, unpublished demo, add the Gmail account(s) to Test users. Google’s unverified-app help says development/experimental test builds do not need verification unless launched publicly, but users may see the unverified-app screen and OAuth user caps apply to unverified apps. A tester can proceed through the warning for the configured test account; this is not a production-quality onboarding experience.

A public launch would require production-readiness/verification work: consent-screen branding, authorized domain/ownership, homepage, terms/privacy URLs, scope justification, demo/video or test instructions as requested by Google, and possibly security/privacy review. Google’s current help also says an unverified app can be limited to 100 new users after the warning. This app is explicitly not going to stores, so keep the project in testing and do not optimize for public verification unless scope changes.

### 3. Gmail API sync choice

`messages.list` accepts Gmail search syntax through `q`, including `from:`, `subject:`, `after:`/`before:`, and `newer_than:`. A practical first scan is a bounded union such as:

- `newer_than:90d (from:(swiggy OR zomato) OR subject:(swiggy OR zomato))`
- Prefer exact sender candidates after observing the mailbox; Gmail API search differs from Gmail UI (notably alias expansion and thread-wide search).

`messages.list` returns IDs/thread IDs; fetch each candidate with `messages.get(format=FULL)` (or `RAW` if preserving MIME), parse both `text/plain` and `text/html` MIME parts, and retain the newest message’s `historyId`. Google’s sync guide explicitly recommends this full-sync pattern and caching the message content.

For periodic scans, `history.list(startHistoryId)` is the right steady-state mechanism: it returns message additions and changes after the saved cursor. Filter the returned added-message IDs through the platform/parser and fetch only those messages. Save per Gmail account: `historyId`, last successful sync time, query/version, and processed message IDs (or a hash keyed by Gmail message ID). Advance the cursor only after successful processing of the page/batch; keep enough retry state to avoid dropping messages.

History is not a durable archive: Google says records are typically available at least a week and often longer, but can expire; an out-of-range `startHistoryId` returns HTTP 404. On 404, revoked/expired credentials, or an intentionally long offline period, run a bounded full query scan and replace the cursor. For this demo, polling when the app opens or on an explicit “Scan orders” action is simpler than Gmail push notifications; push requires a backend, Pub/Sub topic, watch renewal, and still uses history.list.

Recommended flow: authorize -> `users.messages.list` bounded by date/query -> `messages.get(FULL)` -> normalize MIME -> identify platform -> deterministic parse -> optional LLM fallback -> show a reviewable proposal -> insert nutrition entry only after confirmation -> persist message ID and cursor. Subsequent app-open/periodic sync: `history.list` -> added IDs -> same pipeline -> fallback full scan if cursor invalid.

### 4. What public examples reveal about order email shape

Evidence found is not an official template contract and should be treated as observations:

- A public Zomato GitHub gist (`Dev-Dipesh/code.gs`, last active July 31, 2025) processes raw email body and searches for a restaurant with `/from (.+)/`; it takes text between `Delivered` and `Total paid -`; it treats lines containing `X` and a digit as item lines; and it extracts `/Total paid -\s*₹([\d.,]+)/`. The associated post says the raw source is Gmail/Zapier email content and reports fields date, restaurant, order items, and total paid. This is strong evidence that at least one Zomato receipt renders useful plain text, but not that every account/template does.
- The same gist’s code assumes dates like `1 January 2025` and a “Delivered” section. It also skips zero-total orders, indicating cancellation/refund/edge states need separate handling.
- A public Scribd capture titled “Gmail - Your Swiggy Order As Successfully Delivered” describes a Swiggy delivery email containing an order number, ordered items, delivery address, delivery time, total amount, and rating link. This is a secondary reproduction rather than a vendor source, and it does not establish sender address or exact HTML.
- The GitHub project `skvrahul/SwiggyOrderHooks` is not a consumer-email parser: it reverse-engineers the restaurant partner API and warns that the unofficial contract can change. It is useful as a warning not to infer a stable Swiggy customer-email/API contract from third-party code.

Sender addresses and exact subjects were not reliably exposed by the public examples. Do not hard-code guessed addresses. During provisioning, use Gmail search to inspect actual `From` and `Subject` headers and make configurable candidates. Seed subject tokens around `Swiggy`, `Zomato`, `order`, `confirmed`, `delivered`, and `cancelled`, but rely on body/platform markers after retrieval. HTML emails often have table-like presentation but Gmail can supply multipart alternatives, rewritten links, hidden tracking text, and text/plain versions; parse MIME parts rather than screen-scraping a screenshot.

Nutrition is a second uncertainty: order receipts generally provide dish names, quantity, price, and order metadata, not calories/macros. The parser can confidently populate `name`, restaurant, platform, occurred_at, and `items_json[{name, calories:null}]`; nutrition estimates must be separately inferred and should be visibly marked low-confidence. Do not mistake total rupees for calories.

### 5. Parsing architecture and LLM placement

Deterministic first pass:

- Decode Gmail MIME safely (base64url), choose text/plain and sanitize HTML to text while retaining table row/cell boundaries.
- Verify platform using sender/header plus body markers; extract order date/status, restaurant, item names, quantities, and totals with platform-specific versioned parsers.
- Validate output: non-empty item names, plausible quantities, no currency-to-calorie confusion, status not cancelled/refunded unless explicitly supported, and confidence thresholds.
- Store source metadata and the original Gmail message ID; avoid storing full email HTML by default because receipts include addresses and phone/payment details.

LLM fallback: send only the minimal normalized receipt text (redacting address, phone, links, email, order number where not needed) to a server-side structured-output call. Require a schema containing platform, occurred_at, restaurant, items `{name, quantity, calories|null}`, and confidence/evidence; reject unknown fields and validate post-response. Cache by content hash/template version to control cost. LLM extraction improves resilience to template drift and messy tables, but has variable cost/latency, can hallucinate item boundaries or calories, and cannot make nutrition facts authoritative. Prefer deterministic fields plus an LLM only for unresolved extraction; request nutrition estimates separately and label them estimates.

The LLM call should be server-side via the planned Expo API route/proxy or another controlled backend. Never ship an OpenAI API key in the device and do not send a Gmail refresh token to an untrusted LLM endpoint. A stronger privacy design is: device performs OAuth and Gmail fetch, sends redacted email text to the proxy; the proxy calls OpenAI and returns structured JSON. A stronger security/operational design is: backend owns token exchange/storage and Gmail fetch, while the device receives only parsed proposals. For this demo, the former is easier but requires careful token handling; the latter is preferable if the route is implemented with authenticated per-user storage.

### 6. Human provisioning checklist

1. Create/select a Google Cloud project dedicated to the demo.
2. Enable the Gmail API in APIs & Services -> Library.
3. Configure Google Auth Platform/ OAuth consent screen: app name, support/developer contact, External audience, authorized domains if applicable, privacy policy/homepage URLs when required, and the Gmail readonly scope with a clear justification.
4. Add every demo Gmail account under Test users. Expect the unverified-app warning; do not distribute broadly.
5. Create Android OAuth client ID with the exact Expo Android package/application ID and SHA-1 for the EAS dev-client signing certificate.
6. Add the app scheme in Expo config, rebuild the development client, and verify `makeRedirectUri()` equals the scheme URI used by the OAuth request. Do not use an Expo Go redirect for the EAS dev client.
7. Create a Web OAuth client only if a backend callback/token exchange is used; store its one-time-visible secret outside source control. Create an iOS client only for iOS support.
8. Decide token ownership: for device-only Gmail calls, secure short-lived tokens in platform secure storage and accept reauth; for background/periodic sync, implement a backend token vault and refresh flow. Do not assume a mobile client can safely hold a client secret.
9. Test with real Swiggy and Zomato messages: inspect headers and MIME alternatives, record redacted fixtures, test delivered/cancelled/refunded/multi-item/duplicate/thread cases, and confirm the user review step.
10. Set retention/deletion behavior for raw email-derived data, including revoke/disconnect and deletion of `items_json`/source metadata.

## Recommended default

For this non-store Android demo: use an EAS dev client with a fixed custom scheme and Android OAuth client; configure an External consent screen with a single Gmail test user; request only `gmail.readonly`; run an explicit initial 30–90-day `messages.list` query; fetch full MIME; parse deterministically; ask the user to confirm nutrition proposals; then store `historyId` plus message IDs. On later app opens, run `history.list` from the cursor and fall back to the bounded query on 404. Put OpenAI behind the planned API proxy as a constrained fallback, never as the only parser and never device-direct with a bundled key.

Do not promise automatic background sync yet: Android scheduling, refresh-token custody, Gmail history expiry, email-template drift, and nutrition uncertainty are all separate reliability problems. “Auto-propose” with an explicit review is the appropriate demo behavior.

## Open questions & risks

- What exact Swiggy/Zomato sender addresses and subjects occur in the target tester’s mailbox, and do they vary by locale, order state, or account age?
- Does the target account receive receipts as multipart HTML/plain text, and are item names/quantities present in both? Obtain redacted fixtures before finalizing regexes.
- Does `gmail.readonly` currently trigger restricted-scope verification for the chosen consent configuration, and will Google’s console classify the project differently after scope review? Treat current test-user/unverified behavior as the safe assumption and re-check the console before implementation.
- How will the app store/refresh Gmail tokens? Device-only storage limits background behavior; backend storage increases privacy and breach impact.
- Gmail history retention is not guaranteed beyond roughly a week; missed scans require full resync and dedupe.
- Gmail search `from:` values must be learned from real headers; subject/body search is not a guarantee of platform identity.
- Order receipts contain PII (address, phone, payment/order identifiers). Redaction, retention, revoke, deletion, and proxy logging must be designed before sending text to an LLM.
- Calories/macros are generally absent from receipts. Estimates can be materially wrong, especially for restaurant portion sizes and customizations; confidence must describe the nutrition estimate, not merely the parse.
- Thread updates/cancellations can create multiple messages for one order. Use message IDs plus an order identifier/content hash and define whether later status messages update or suppress a proposal.
- The Expo docs recommend native Google Sign-In over AuthSession. Confirm the chosen library and SDK version against the project’s actual Expo SDK before implementation.

## Sources

- [Expo AuthSession SDK 57 docs](https://docs.expo.dev/versions/latest/sdk/auth-session/) — browser OAuth, scheme/development-build behavior, `makeRedirectUri`, PKCE, Google provider client IDs; retrieved 2026-08-18.
- [Expo Google authentication guide](https://docs.expo.dev/guides/google-authentication/) — current recommendation for native Google Sign-In libraries and development-build/config-plugin requirement.
- [Google Gmail API: Synchronize clients](https://developers.google.com/workspace/gmail/api/guides/sync) — full vs partial sync, historyId, history expiry/404; last updated 2026-07-22.
- [Google Gmail API: Search and filter messages](https://developers.google.com/workspace/gmail/api/guides/filtering) — `q` syntax, sender/subject/date filtering and Gmail API/UI differences; last updated 2026-07-22.
- [Google OAuth 2.0 for web server applications](https://developers.google.com/identity/protocols/oauth2/web-server) — scopes, code exchange, redirect matching, offline tokens, verification considerations.
- [Google Cloud: Manage OAuth clients](https://support.google.com/cloud/answer/15549257) — public vs private clients, Android package/SHA-1, iOS bundle ID, client-secret handling; current 2026 page.
- [Google Cloud: Unverified apps](https://support.google.com/cloud/answer/7454865) — development-app exception, unverified warning, test/public user limits and verification prerequisites.
- [Dev-Dipesh GitHub gist: Zomato order-history parser](https://gist.github.com/Dev-Dipesh/65fe40f16acdd806eaa0355ac518dc7c) — real parsing markers `Delivered`, `Total paid - ₹`, item lines with quantity `X`, restaurant/date assumptions; last active 2025-07-31.
- [Dev-Dipesh gist post: Zomato Order History into Insights](https://gist.github.com/Dev-Dipesh/65fe40f16acdd806eaa0355ac518dc7c) — Gmail/Zapier source and reported extracted fields.
- [Scribd: Gmail - Your Swiggy Order As Successfully Delivered](https://www.scribd.com/document/553079101/Gmail-Your-Swiggy-order-as-successfully-delivered) — secondary reproduction describing Swiggy order number/items/address/delivery time/total/rating content.
- [skvrahul/SwiggyOrderHooks](https://github.com/skvrahul/SwiggyOrderHooks) — real Swiggy-related code; restaurant-partner API, not consumer email; useful contract/TOS volatility warning.
