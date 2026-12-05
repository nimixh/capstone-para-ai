# Para AI — Capstone Video Script

Target length: **8:30** (range 7:10–9:10). Narration is timed at roughly 140 words per minute.
Record at 1080p/30 fps, 16:9. Use a clean desktop, hide notifications, and keep the phone mirrored with `scrcpy` at a readable scale.

**Before recording**

- Load demo data on the phone (steps, one walk, one run, one meal, one chat exchange).
- Sign in to Gemini and confirm the Coach Agent and yoga voice both connect.
- Put the report open at the title page, architecture figure, and results table.
- Have the mentor photo and team slide ready on the first slide.
- Close other apps, enable Do Not Disturb, and disable notification pop-ups.

**Suggested capture setup (Linux)**

```bash
# Mirror the phone for the live demo
scrcpy --max-size 1280 --stay-awake --no-audio

# Record the desktop + mirrored phone
wf-recorder -f capstone-demo.mp4 -r 30
```

---

## 1. Project and team — 0:00–0:10

**On screen:** Title slide with project name, team, roll numbers, mentor photo.

**Narration**

> This is Para AI — a personalised health monitor that watches your movement, remembers your day, and explains what it sees. Built by five students, mentored by Dr. Vinod K. Bhalla.

**Cue:** Cut to the team slide for two seconds, then straight into the problem.

---

## 2. Problem definition — 0:10–1:30

**On screen:** Split screen: fitness app icons on one side, a blank camera view on the other.

**Narration**

> Most health apps are good at exactly one thing. One counts steps. Another logs food. A third shows a workout video. Your actual day is spread across all of them, and none of them can answer a simple question like: “I ran today — what should I eat, and did my yoga form actually improve?”
>
> The people who feel this most are students and young professionals exercising at home. They do not have a coach standing beside them, and they are often exercising in a hostel room with a phone propped against a bottle. They need feedback that is immediate, private, and honest about what a phone camera can and cannot see.
>
> This matters because the gap is not motivation — it is context. A generic plan does not know your sleep, your meals, or your last session. And a camera that guesses confidently is worse than one that says “I cannot see you.” So the problem is: can one phone app unify the record, converse about it, and coach movement without overstating what it knows?

---

## 3. Challenges — 1:30–2:30

**On screen:** Quick cuts: WebView camera preview, pose skeleton, bridge code, test output.

**Narration**

> Four challenges shaped the engineering.
>
> First, camera sensing inside a mobile app. The pose engine runs in a WebView, so camera access needs a secure origin, the right orientation, and a MediaPipe model that loads reliably. Lighting, loose clothing, and a half-visible body all break naive detection.
>
> Second, time. A saved meal can be corrected tomorrow; a stale cadence value is misleading within a second. We needed a session lifecycle with explicit consent, hold validation, pause, recovery, and a clean terminal result — not a counter that runs forever.
>
> Third, grounding the language model. The Coach Agent must answer from stored records and act only through typed tools. It cannot invent a meal entry or skip a yoga hold. We also migrated providers mid-project, which forced us to separate chat, structured parsing, and live voice behind narrow adapters.
>
> Fourth, integration. Health Connect permissions, SQLite migrations, Gmail OAuth, and Android lifecycle behaviour each fail in their own way. On the physical phone we also hit a subtle ordering bug: the session config was injected after the page module had already read it, so the app reported a missing API key. The fix was to place the config ahead of the engine in the document itself.
>
> The practical difficulty was testing all of this without a lab. We used deterministic fixtures, browser checks, and bounded phone walks — and we report only what those actually show.

---

## 4. Proposed solution — 2:30–4:15

**On screen:** Architecture slide, then the stack slide.

**Narration**

> Para is one Android app with four layers.
>
> At the top, an Expo and React Native interface: Home, Food, Move, and Body. Everything the practitioner sees is built from one local record.
>
> Below that, a bundled web engine handles the camera. MediaPipe Pose produces landmarks; our code turns them into geometric features and confidence-qualified pose events. The same engine estimates running cadence from alternating steps and drives the beat. The native app and the engine talk through a versioned bridge protocol.
>
> The middle layer is the record: SQLite tables for activities, metric samples, nutrition, conversations, messages, insights, and goals. Health Connect and Gmail feed it; the dashboard reads it.
>
> The top layer is the Coach Agent. It receives the date and the practitioner's goals, answers from typed read tools, and writes only through validated tools such as `logMeal` or a session transition. The model can propose; local code decides.
>
> The stack is TypeScript end to end: Expo and React Native, expo-sqlite, MediaPipe Tasks Vision, Gemini 4 for chat and Gemini 4 Live for spoken coaching, Health Connect, and the Gmail API. Tests run on the Node test runner.
>
> Three decisions are worth calling out. First, confidence gates: a pose is only “recognised” when the required joints are visible and stable. Second, abstention: with no body in frame, the run saves zero steps and shows a dash instead of a fabricated cadence. Third, local authority: session rules and record writes stay on the device, even when the language model is in the loop.

---

## 5. Workflow diagram — 4:15–5:00

**On screen:** The end-to-end architecture/workflow figure from the report. Trace it with the cursor.

**Narration**

> Here is the end-to-end flow.
>
> Inputs enter on the left: the phone camera, Health Connect, Gmail, and the practitioner's own entries. The camera path becomes landmarks, then features, then pose or cadence events. Those events enter the session engine, which enforces consent, hold duration, pause, and terminal outcomes.
>
> Only a validated result crosses the bridge into the native app. It is written to SQLite as an activity with its metadata and confidence. The dashboard and the Coach Agent both read that same record.
>
> When the practitioner asks a question, the agent selects a typed tool, the local layer executes it against SQLite, and the answer is generated from the returned data. When the practitioner asks to start a session, the agent can only request a transition; the local lifecycle still decides whether it is allowed.
>
> So the diagram has one rule: sensing produces evidence, evidence becomes a qualified record, and only the record can be spoken about.

---

## 6. Live demo — 5:00–7:00

**On screen:** Phone mirror, full screen. Move deliberately; pause between taps.

**Narration and actions**

> Let's use it. This is the Home dashboard: today's steps, activity, sleep, and the Coach card, all from the local database.
>
> **Open Coach.** Ask: “How many steps have I taken today?” You can see the tool call — `getDailySummary` — and the answer is built from the stored count, not guessed. Now: “What should I eat after a run?” The reply is grounded in today's record and gives a practical recovery range.
>
> **Open Food.** Here is a meal photo estimate. Each item carries a confidence, and the entry is saved as pending review — because a photo estimates, it does not prove what was eaten. Gmail orders arrive through the same review path.
>
> **Open Move, then Start practice.** Enable the camera. The engine loads the pose model and shows the framing guide. Meet the coach — this is Gemini Live, speaking over the live session. Stand in Mountain. The skeleton locks on, the hold ring fills, and the coach can respond. Step out of frame: recognition closes and the app stops claiming a pose. That abstention is the feature.
>
> **End the session.** It saves a Standing practice activity.
>
> **Optional if time allows — Start run.** Portrait setup, camera on, start. Step in place and the cadence estimate and beat respond. Pause, then end and save. With nobody in frame, the same flow saves zero steps and a dash — no invented number.
>
> Everything you just saw is one record: the dashboard, the coach, and the session history all read the same SQLite tables.

---

## 7. Results and outcomes — 7:00–8:00

**On screen:** Results table from the report, then the test output and phone screenshots.

**Narration**

> What is actually verified?
>
> Fifty-six automated tests pass: thirty-eight domain and protocol tests, and eighteen web, audio, and camera tests. They cover session lifecycle, hold validation, bridge parsing, cadence abstention and recovery, pose gating, metronome timing, and audio conversion.
>
> On the physical phone, the yoga flow reached a live Gemini session with camera, pose detection, and spoken coaching connected. The running flow saved a real session to SQLite and displayed it in Movement history. When the practitioner was out of frame, it correctly saved zero steps and showed a dash.
>
> The report documents the design, the test cases, and the limits in seventy-six pages.
>
> The honest result is this: the mechanisms work end to end, and the uncertainty handling works. We have not measured cadence accuracy against a counted reference, and we have not run a user study. Those are the next experiments, not claims we are making today.
>
> The impact is a low-cost, private starting point: one phone, one local record, and feedback that says what it can see.

---

## 8. Conclusion — 8:00–8:40

**On screen:** Closing slide with the team and mentor.

**Narration**

> Three takeaways. First, separating sensing from meaning made the product testable: pose coordinates are not a pose, and a model suggestion is not a session transition. Second, abstention is a design feature — an honest dash builds more trust than a confident wrong number. Third, a local record is what lets a coach feel personal without shipping the whole health history to a server.
>
> Future work is clear: outdoor GPS as a distinct mode, more poses and exercises, cadence validation against manual counts, a recruited usability study, and an iOS build.
>
> We thank our mentor, Dr. Vinod K. Bhalla, and the Computer Science and Engineering Department at Thapar Institute for their guidance. Thank you for watching.

---

## Editing notes

- Keep the live demo uncut where possible; speed-ramp only setup taps.
- Add a lower-third with the tool name whenever a Coach tool call appears.
- Blur any personal notifications, phone numbers, or email addresses.
- Caption the key numbers: 56 tests · 38 + 18 · 76-page report · 0 fabricated cadence.
- If running short, drop the optional running segment and give the time to the demo.
- If running long, trim the challenges section before trimming the demo.
