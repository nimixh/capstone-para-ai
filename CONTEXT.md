# AI Movement Coaching

This context describes non-medical, camera-and-voice yoga and running-in-place coaching for people practicing at home.

## Language

**Practitioner**:
A generally healthy adult who uses the product for yoga or running-in-place practice at home.
_Avoid_: Patient, athlete, subject

**Yoga Coaching Session**:
An explicitly started period in which a Practitioner follows a short Guided Routine with camera-derived observations and spoken coaching.
_Avoid_: Workout, monitoring session

**Guided Routine**:
A curated sequence of yoga poses and transitions intended to be completed within one Yoga Coaching Session.
_Avoid_: Program, workout plan

**Camera Preview**:
An explicitly enabled period outside a Yoga Coaching Session or Running Coaching Session in which camera output and ephemeral local pose sensing help the Practitioner frame themselves without producing Pose Events, Coach Context, voice interaction, or retained data.
_Avoid_: Session, recording

**Wellness Coaching**:
Conservative, non-medical guidance about form, pacing, rest, and stopping that does not diagnose injury, prescribe treatment, or guarantee safe alignment.
_Avoid_: Medical advice, clinical guidance, diagnosis

**Pose Observation**:
A confidence-qualified estimate of the Practitioner's visible body configuration at a moment during a Yoga Coaching Session.
_Avoid_: Ground truth, diagnosis

**Target Pose Profile**:
Broad, pose-specific ranges used to compare Pose Observations for coaching; matching the profile does not certify correct or safe alignment.
_Avoid_: Perfect pose, safe alignment

**Pose Deviation**:
A directional, confidence-qualified difference between a persistent Pose Observation and a Target Pose Profile.
_Avoid_: Defect, injury risk

**Pose Event**:
A meaningful lifecycle change in a Pose Observation or Pose Deviation that may inform coaching without prescribing a response.
_Avoid_: Frame update, coaching instruction

**Coach Context**:
A coalesced summary of a coaching session, including confidence-qualified pose or cadence observations, made available for grounded coaching.
_Avoid_: Camera feed, event history

**Session Outcome**:
The terminal reason a Yoga Coaching Session or Running Coaching Session finished, distinguishing completion, Practitioner choice, discomfort, setup or sensing failure, and unrecoverable interruption.
_Avoid_: Progress score, diagnosis

**Coaching Cue**:
A brief Wellness Coaching response grounded in an observed session condition or Pose Deviation.
_Avoid_: Correction order, diagnosis

**Coach Agent**:
The in-app conversational agent on the Home tab that reasons over the Practitioner's stored health data (nutrition, activity, wellbeing, and Yoga Coaching Session records) through Agent Tools. Distinct from the session-side coaching logic that reacts to Pose Events during a Yoga Coaching Session.
_Avoid_: Chatbot, assistant, the AI

**Agent Tool**:
A named function the Coach Agent may invoke to read or change the Practitioner's stored health data or to trigger an in-app action (e.g. opening a Yoga Coaching Session). Every Agent Tool is a typed wrapper over domain or record-layer logic — never direct database access. In the current demo build, Agent Tools execute immediately without a confirmation step.
_Avoid_: API endpoint, command

**Seed Data**:
The deterministic, generated demo dataset that stands in for real health data behind a dev toggle, so the app remains demoable without live data sources.
_Avoid_: Test fixtures, mock data in production paths


**Running Coaching Session**:
An explicitly started period of running in place with camera-derived rhythm estimates, a target beat, and conservative spoken pacing guidance.
_Avoid_: VO2 max test, outdoor GPS run

**Estimated Cadence**:
A confidence-qualified estimate of alternating steps per minute during a Running Coaching Session.
_Avoid_: Speed, distance pace, ground-truth step count

**Target Rhythm**:
A Practitioner-selected cadence and optional gradual progression, expressed as steps per minute and an audible beat.
_Avoid_: Prescribed pace, fitness score
