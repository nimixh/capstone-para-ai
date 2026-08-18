# Photo food logging: cheapest reliable Expo pipeline

## TL;DR

For a demo, use a server-side proxy calling **OpenAI `gpt-4.1-mini`** with one normalized JPEG and strict JSON Schema output. It is not a calorie meter: image-only portion and hidden-ingredient estimates are often wrong, especially for mixed dishes, oils, sauces, and occluded foods. Treat every value as an editable estimate and require confirmation before SQLite save.

At a typical 1024-ish image and a short 150–300-token JSON response, a rough estimate is **$0.001–$0.002 per call for `gpt-4.1-mini`**, or roughly **$0.15–$0.30/month at 5 photos/day**. `gpt-4o-mini` can be cheaper on text-token rates but its high-detail image token tariff is unusually large; `gpt-4o-mini` low detail is about **$0.0006/call** under the assumptions below. Gemini 2.5 Flash is competitive at about **$0.0005–$0.001/call**, but structured-output and image-routing behavior should be smoke-tested on this exact proxy before making it the default.

The practical image path is: `launchCameraAsync({ mediaTypes: ["images"], quality: 0.8 })` -> `expo-image-manipulator` resize longest edge to **1024 px**, JPEG quality **0.75–0.85** -> send the file as multipart to the API route or read it into a data URL only at the proxy boundary. Do not persist the base64 string in SQLite.

## Findings

### Model comparison (pricing and model names checked 2026-08-18)

| Candidate | Structured output | Image/token behavior | Published input/output price used | Rough cost per estimate* | Accuracy/latency read |
|---|---|---|---|---:|---|
| OpenAI `gpt-4.1-mini` (2025-04-14 snapshot family) | Strong fit: OpenAI `json_schema` strict response format | Patch-based family; 32 px patches, 1,536-patch budget, 1.62 multiplier; a 1024x1024 image is 1,024 patches => about 1,659 billed image tokens | $0.40 / $1.60 per 1M input/output tokens | ~$0.0011 at 1,659 image + 300 text input + 250 output tokens | Best default for predictable schema and compact output. No provider SLA for end-to-end latency; one small 2026 external smoke test measured 1.49 s average, but this is not a guarantee. |
| OpenAI `gpt-4o-mini` | Supports Structured Outputs | Tile-based: low detail 2,833 tokens; high detail starts at 2,833 + 5,667 per 512 px tile. At low detail, the image is 512x512-equivalent | $0.15 / $0.60 per 1M input/output | ~$0.0006 low detail; ~$0.004 high detail for a 1024-ish image and 250 output tokens | Very cheap and fast for coarse recognition, but low detail may miss small ingredients and high detail is disproportionately expensive. |
| Google `gemini-2.5-flash` | Supports `responseSchema` / `responseMimeType: application/json` | Google bills image input as tokens; exact count depends on image dimensions/tiling. Google examples support inline image bytes or Files API | $0.30 / $2.50 per 1M input/output (standard paid tier) | ~$0.0005–$0.001 assuming roughly 500–1,500 image/input tokens and 250 output | Flash is designed for speed and multimodal tasks. Independent measurements vary widely; benchmark one real route rather than promising a latency number. |
| Google `gemini-2.5-flash-lite` | Same Gemini structured-output mechanism | Same general image-input path, lower-cost model | $0.10 / $0.40 per 1M input/output (verify account/pricing page before launch) | Often <$0.0003 under the same assumptions | Cheapest candidate, but use only after a food-photo eval set demonstrates acceptable item detection and portion behavior. |

*Cost assumptions: one image, 1024x1024-ish after preprocessing, 300 input text tokens, 250 output tokens, no retries, standard (non-batch) rates, USD. These are estimates, not quotes. Output can dominate Gemini because its output rate is higher. A retry doubles the cost. At 150 calls/month, even $0.004/call is only about $0.60/month.

**Accuracy honesty.** There is no reliable published apples-to-apples benchmark showing that GPT-4.1-mini or Gemini 2.5 Flash estimates calories accurately for arbitrary home meal photos. The relevant research is a warning about the task, not a model leaderboard:

* A systematic review of AI image dietary assessment reported average relative error around **40% for volume** and **31% for calories**, with absolute error around **21% for volume** and **25% for calories**; simpler single-food images tended to be easier than multiple-food images.
* A controlled 2026 report on four commercial photo calorie apps found roughly **one-third underestimation of calories and fat** on 102 carefully weighed meals. This is app-level evidence, not evidence about these APIs specifically.
* A crowdsourcing study found human calorie estimates had **57.9% mean absolute error** (136 kcal), with item-level error from 23% to 241%.
* Supervised research can report much lower error on narrow, curated fast-food datasets (for example, MAE 0.093 in one six-class study), but that does not transfer to arbitrary cuisines, mixed dishes, home portions, or invisible oil.

Therefore `confidence` should represent visual/evidence confidence, not statistical probability of calorie correctness. A high-confidence label such as “rice” can still have low calorie confidence if the serving mass is unknown.

### Structured output design

Keep the model response small, explicit, nullable where the photo cannot support an answer, and reject extra properties. Use one meal object with item-level values plus assumptions and confidence. Suggested schema shape:

```json
{
  "is_food": true,
  "refusal_reason": null,
  "items": [
    {
      "name": "grilled chicken breast",
      "portion": {"value": 140, "unit": "g", "basis": "visual estimate"},
      "calories": 230,
      "protein_g": 43,
      "carbs_g": 0,
      "fat_g": 5,
      "confidence": 0.62,
      "confidence_reason": "Food identity clear; portion and cooking oil uncertain",
      "assumptions": ["skinless", "minimal absorbed oil"]
    }
  ],
  "totals": {"calories": 650, "protein_g": 43, "carbs_g": 72, "fat_g": 18},
  "overall_confidence": 0.48,
  "questions": ["Was the rice about 1 cup cooked?", "Was oil or dressing added?"]
}
```

Use numeric `confidence` constrained to 0–1, not a free-form “high/medium/low” string. Store the raw model values and the prompt/model/schema version alongside the eventual entry if possible. For the existing SQLite shape, `items_json` can contain the item objects; top-level macros/calories can be recomputed from items after user edits rather than trusting a second independent total.

Real implementation examples found by `gh_grep`:

* [mlsanigeria/naija-nutri-hub nutrition_facts.py](https://github.com/mlsanigeria/naija-nutri-hub/blob/main/src/nutritional_facts/nutritional_facts.py) uses OpenAI/Azure `response_format: { type: "json_schema", json_schema: ... }`, with `food_name`, `servings`, `portion_size`, nested `nutrition_facts`, nullable numeric calories/protein/fat/carbohydrates, and source flags.
* [Blueturboguy07/nut-ai pipeline](https://github.com/Blueturboguy07/nut-ai/blob/main/packages/pipeline/src/index.ts) is a particularly useful domain reference: it preserves `grams`, nutrient snapshots per 100 g, `isEstimate`, assumptions, resolution provenance, clamp flags, item confidence bands, and recomputes totals after edits. It explicitly models invisible absorbed oil as an estimate rather than silently hiding it.
* [Shubhamsaboo/awesome-llm-apps meal planner](https://github.com/Shubhamsaboo/awesome-llm-apps/blob/main/advanced_ai_agents/single_agent_apps/ai_recipe_meal_planning_agent/ai_recipe_meal_planning_agent.py) shows the common `calories`, `protein`, `carbohydrates`, `fat`, `fiber`, and `sodium` nutrition shape, though it is recipe/database output rather than vision output.

### Device-side image handling

* Expo SDK 57 docs expose `ImagePicker.requestCameraPermissionsAsync()` and `launchCameraAsync()`. The result asset includes `uri`, dimensions, `fileSize`, `mimeType`, and optional `base64`; `quality` is 0–1 and controls JPEG compression. Android can destroy `MainActivity` after picker completion, so handle `getPendingResultAsync()`.
* Use `expo-image-manipulator` `resize({ width: 1024 })` (height inferred), `renderAsync()`, then `saveAsync({ format: JPEG, compress: 0.8 })`. It writes to cache and returns a URI; do not ask for base64 until the upload boundary.
* OpenAI accepts JPEG/PNG/WEBP/non-animated GIF and documents a 512 MB total request payload limit. Base64 data URLs are supported, but base64 expands bytes by roughly one third and duplicates memory; a multipart file upload to the planned proxy is preferable. If the proxy only accepts JSON, use a compressed JPEG data URL and enforce a server-side byte limit (for example 5 MB) before forwarding.
* A 1024 px longest edge is enough for identifying plate-level foods. For `gpt-4.1-mini`, 1024x1024 is already below the 1,536 patch budget. For `gpt-4o-mini`, explicitly select `detail: "low"` for the cheap path; `high` incurs 2,833 base + 5,667 per tile. More pixels do not recover hidden ingredients or mass; they mostly add latency/cost.
* Send `detail: "high"` only as an opt-in retry when the first response says the image is unclear or has low confidence. Do not expose provider API keys in the Expo client.

### Confirm-before-save UX patterns

Common photo-log flows are: photo -> loading state -> recognizable item cards -> editable portion/unit and nutrition fields -> add/remove/swap item -> meal totals update locally -> explicit **Confirm/Add to diary**. Commercial examples surfaced by search include MyFitnessPal Meal Scan and Lose It! Snap It, which present suggested items for review before diary insertion; SNAQ and similar photo-first products advertise every estimate as editable. The useful pattern for this ticket is not copying a brand UI: make uncertainty visible, put the largest uncertainty (portion/oil/dressing) first, and ensure edits do not trigger another model call.

Recommended confirmation screen details:

1. Show the original photo and one card per detected item.
2. Show a confidence/estimate badge and an “assumptions” disclosure, not false precision.
3. Make portion the primary editable control; recalculate calories/macros locally from the item snapshot.
4. Offer “Not this food”, delete, and “Add missing item”.
5. Save only after an explicit button; cancel/back leaves SQLite untouched.
6. If `is_food` is false or confidence is very low, ask a short clarification or route to manual entry.

## Recommended default

**Default:** `gpt-4.1-mini` behind the planned Expo API route, strict JSON Schema, one 1024 px JPEG, short prompt, and a hard output cap. Prefer it over `gpt-4o-mini` high-detail because the image token math is easier to budget and the model family has a compact patch-based path. Prefer it over Gemini as the initial default because the app already has a clearly specified OpenAI `json_schema` contract and real OpenAI structured-output examples are easy to validate.

**Fallback:** `gemini-2.5-flash` when OpenAI times out, returns a schema refusal, or exceeds a latency threshold. Keep the same provider-neutral response contract and record `model_provider`, `model_name`, and `attempt`. Do not silently combine two model estimates; show one result and mark the provider. If cost is the overriding requirement, A/B test `gemini-2.5-flash-lite` against a small labeled photo set before switching the default.

At 5 photos/day (about 150/month), the model bill is effectively negligible: approximately **$0.10–$0.30/month** for the normal low-output path, with a pessimistic high-detail/retry case around **$0.60–$1.20/month**. The API route, storage, logging, and abuse controls will cost more than inference at demo volume.

## Open questions & risks

* Neither provider supplies a trustworthy calorie-error guarantee for arbitrary meal photos. Build a 30–50-photo local eval set spanning single items, mixed plates, bowls, sauces, drinks, cuisines, poor lighting, and occlusion; have a human record rough ground truth by weighed ingredients where possible.
* Portion size, cooking oil, sauces, restaurant recipes, and food density are not observable reliably from one RGB photo. The app must say “estimate” and support manual correction.
* Validate both providers with the exact image transport used by the proxy. A successful HTTP response is not proof that the model received the image; test that it names a known visual landmark and reject empty/no-image replies.
* Pricing and model aliases change. Pin model IDs, keep a provider adapter, and re-check official pricing before each build/release.
* Base64 in JSON can hit body-parser/proxy limits and cause memory spikes. Set client compression, proxy body limits, request timeout, retry budget, and image deletion/retention policy.
* Health data and meal photos are sensitive. The proxy needs authentication/rate limiting, TLS, redacted logs, no API key on-device, and a documented provider data-retention choice.
* Structured output guarantees shape, not truth. Validate ranges and consistency (macro calories approximately `4*protein + 4*carbs + 9*fat`), clamp impossible values, and display the validation warning rather than saving malformed output.
* If users edit portion, the server should not be called again. Save the edited final values plus the original estimate/provenance if auditability matters.

## Sources

* [OpenAI Images and vision](https://developers.openai.com/api/docs/guides/images-vision) — image inputs, data URLs/file IDs, supported formats, 512 MB request limit, detail levels, GPT-4.1/GPT-4o-mini tokenization and patch math, limitations.
* [OpenAI GPT-4o mini model/pricing](https://developers.openai.com/api/docs/models/gpt-4o-mini) — structured outputs and $0.15/M input, $0.60/M output shown in current model docs.
* [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) — strict `json_schema` response format.
* [Google Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing) — current Gemini model/token prices; verify before release.
* [Google Gemini structured output](https://ai.google.dev/gemini-api/docs/structured-output) — `responseMimeType` and `responseSchema` contract.
* [Google Gemini image understanding](https://ai.google.dev/gemini-api/docs/image-understanding) — inline bytes and Files API image input.
* [Expo ImagePicker SDK 57](https://docs.expo.dev/versions/latest/sdk/imagepicker/) — camera permissions, `launchCameraAsync`, asset fields, JPEG quality/base64, Android pending result.
* [Expo ImageManipulator SDK 57](https://docs.expo.dev/versions/latest/sdk/imagemanipulator/) — resize, JPEG compression, cache URI, `renderAsync`/`saveAsync`.
* [AI-based digital image dietary assessment methods compared](https://pmc.ncbi.nlm.nih.gov/articles/PMC10836267/) — systematic review error ranges and simpler-vs-multiple-food caveat.
* [Calorie Estimation From Pictures: Crowdsourcing Study](https://pmc.ncbi.nlm.nih.gov/articles/PMC6246963/) — 57.9% human mean absolute calorie error and item-level variation.
* [Calories Prediction from Food Images](https://cdn.aaai.org/ojs/19092/19092-13-22979-1-10-20211014.pdf) — narrow curated fast-food benchmark; illustrates why dataset-specific MAE should not be generalized.
* [2026 report on photo calorie-tracking apps](https://www.eurekalert.org/news-releases/1136415) — four apps underestimated calories/fat by about one-third on 102 controlled meals.
* [mlsanigeria structured nutrition example](https://github.com/mlsanigeria/naija-nutri-hub/blob/main/src/nutritional_facts/nutritional_facts.py) and [nut-ai pipeline](https://github.com/Blueturboguy07/nut-ai/blob/main/packages/pipeline/src/index.ts) — real code patterns for JSON schema, estimates, assumptions, confidence, and local recomputation.
* [Mobile Apps for Dietary and Food Timing Assessment](https://pmc.ncbi.nlm.nih.gov/articles/PMC10337248/) — survey of app input/editing patterns and image recognition adoption.
