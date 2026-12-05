# Para AI — Personalised Health Monitoring with AI

Para is an Android prototype that brings daily health records, a conversational Coach Agent, nutrition logging, and camera-guided movement coaching into one local-first app. It was built as the CPG 2026-281 capstone project in the Computer Science and Engineering Department, Thapar Institute of Engineering and Technology, Patiala.

**Team:** Nimish Badgujar (102497027), Ayush Chutani (102303642), Rishav Kumar (102316097), Atul Raj (102103383), Harnoor Singh Antall (102483027)
**Mentor:** Dr. Vinod K. Bhalla, Associate Professor, CSED

## What it does

- **Daily record** — activities, sleep, steps, heart rate, nutrition, and wellbeing trends in a local SQLite database, with Health Connect import.
- **Coach Agent** — a grounded chat agent that answers questions from stored records and can log meals or start a session through typed tools.
- **Food** — meal-photo estimation with per-item confidence and a pending-review state; Gmail order parsing.
- **Yoga coaching** — a bundled camera engine (MediaPipe Pose) that recognises Mountain, Chair, and Warrior II, gates on visible body evidence, and runs a two-round, 5-second-hold routine with an optional spoken Gemini Live coach.
- **Running in place** — portrait camera capture, estimated cadence in steps per minute, a target beat, and a saved run summary that abstains when no practitioner is visible.

The design rule throughout is that uncertain sensing is shown as uncertain: the app abstains rather than inventing a cadence, pose, or nutrition value.

## Stack

TypeScript · Expo / React Native · expo-router · expo-sqlite · MediaPipe Tasks Vision · Gemini (chat + Live) · Health Connect · Gmail API · Node test runner

## Run it

```bash
npm install
cp .env.example .env          # add EXPO_PUBLIC_GEMINI_API_KEY
npm run build:session         # build the bundled yoga/running web engine
npm start                     # Expo dev client
```

For the Android build:

```bash
npm run prebuild:android
npm run android
```

Checks:

```bash
npm run typecheck
npm test                      # 38 domain/protocol + 18 web/audio/camera tests
```

`EXPO_PUBLIC_*` values are embedded in development builds. Do not commit `.env`.

## Repository layout

```
app/            Expo Router screens (dashboard, food, move, body, session, track)
src/            database, domain rules, Coach Agent, dashboard components
web/            bundled camera/session engine (pose, cadence, Gemini Live)
shared/         bridge protocols shared by native and web
test/           domain and protocol tests
web/test/       pose, metronome, audio and camera tests
docs/           research notes and report evidence
output/report/  final report (PDF + LaTeX source)
```

## Report

The end-semester report is at [`output/report/CPG-2026-281_Final_Report_Review_Draft.pdf`](output/report/CPG-2026-281_Final_Report_Review_Draft.pdf), with editable LaTeX in `output/report/source/`.

## Scope

This is a prototype, not a medical device. It does not diagnose, estimate clinical risk, or certify safe alignment. Camera-based cadence has not been validated against a counted reference, and the app has not been evaluated in a user study.
