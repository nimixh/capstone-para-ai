import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { CadenceTracker, cadenceBand, summarizeCadence, targetCadence, type RunLandmark } from '../../src/domain/runCadence'
import { isRunningSessionResult, parseRunningBridgeMessage, type RunningSessionResult } from '../../shared/runProtocol'

function frame(side = 0): RunLandmark[] {
  const points = Array.from({ length: 33 }, () => ({ x: .5, y: .5, visibility: .95, presence: .95 }))
  for (const [i, x, y] of [[11,.4,.2],[12,.6,.2],[23,.45,.45],[24,.55,.45],[25,.44,.67 - side * .04],[26,.56,.67 + side * .04],[27,.44,.9 - side * .035],[28,.56,.9 + side * .035]]) points[i] = { x, y, visibility: .95, presence: .95 }
  return points
}
function jog(tracker: CadenceTracker, from = 0, to = 10_000, cadence = 120) {
  let snapshot = tracker.snapshot(from)
  for (let t = from; t <= to; t += 50) snapshot = tracker.observe(frame(Math.floor((t - from) / (60_000 / cadence)) % 2 ? -1 : 1), t)
  return snapshot
}

test('stationary full-body tracking and small jitter do not invent steps', () => {
  const tracker = new CadenceTracker()
  for (let t = 0; t <= 10_000; t += 50) tracker.observe(frame(Math.sin(t) * .02), t)
  const result = tracker.snapshot(10_000)
  assert.equal(result.steps, 0)
  assert.equal(result.cadenceSpm, null)
  assert.equal(result.ready, true)
})
test('alternating foot lifts estimate 120 steps/min and count both feet', () => {
  const result = jog(new CadenceTracker())
  assert.equal(result.cadenceSpm, 120)
  assert.ok(result.steps >= 19 && result.steps <= 21)
  assert.equal(result.trackingConfidence, .95)
})
test('a fixed camera perspective bias cannot repeatedly count a stationary foot', () => {
  const tracker = new CadenceTracker()
  for (let t = 0; t < 5000; t += 50) tracker.observe(frame(.7), t)
  assert.equal(tracker.snapshot(5000).steps, 0)
})
test('cropped or uncertain ankles suppress cadence and reset the movement window', () => {
  const tracker = new CadenceTracker()
  const good = jog(tracker)
  const cropped = frame(1); cropped[27].y = 1.2
  const first = tracker.observe(cropped, 10_100)
  assert.equal(first.cadenceSpm, null)
  assert.equal(first.ready, false)
  assert.deepEqual(first.missing, ['ankles'])
  tracker.observe(cropped, 10_600)
  const restored = tracker.observe(frame(), 10_700)
  assert.equal(restored.steps, good.steps)
  assert.equal(restored.cadenceSpm, null)
})
test('stopping movement clears the displayed cadence even when the camera stays visible', () => {
  const tracker = new CadenceTracker(); jog(tracker)
  for (let t = 10_050; t <= 13_000; t += 50) tracker.observe(frame(), t)
  assert.equal(tracker.snapshot(13_000).cadenceSpm, null)
})
test('a stalled camera cannot leave a stale pace on screen', () => {
  const tracker = new CadenceTracker(); jog(tracker)
  assert.equal(tracker.snapshot(11_000).cadenceSpm, null)
  assert.equal(tracker.snapshot(11_000).ready, false)
  assert.equal(tracker.snapshot(11_000).trackingConfidence, 0)
})
test('pause/reset retains the step total and does not include the paused gap in cadence', () => {
  const tracker = new CadenceTracker(); const before = jog(tracker)
  tracker.resetSignal()
  assert.equal(tracker.snapshot(90_000).steps, before.steps)
  assert.equal(tracker.snapshot(90_000).cadenceSpm, null)
  const after = jog(tracker, 90_000, 95_000, 100)
  assert.equal(after.cadenceSpm, 100)
  assert.ok(after.steps > before.steps)
})
test('target progression is opt-in, gradual, and capped', () => {
  assert.equal(targetCadence(110, 90_000, false), 110)
  assert.equal(targetCadence(110, 29_999, true), 110)
  assert.equal(targetCadence(110, 30_000, true), 115)
  assert.equal(targetCadence(170, 180_000, true), 180)
})
test('pacing bands distinguish missing evidence, slow cadence, target rhythm and overspeed', () => {
  assert.equal(cadenceBand(120, 120, false), 'framing')
  assert.equal(cadenceBand(null, 120, true), 'finding')
  assert.equal(cadenceBand(100, 120, true), 'slower')
  assert.equal(cadenceBand(126, 120, true), 'on_target')
  assert.equal(cadenceBand(150, 120, true), 'faster')
})
test('summary excludes unmeasured or low-confidence intervals from pacing percentages', () => {
  assert.deepEqual(summarizeCadence([
    { elapsedMs: 0, cadenceSpm: null, targetSpm: 120, confidence: .9 },
    { elapsedMs: 1000, cadenceSpm: 120, targetSpm: 120, confidence: .9 },
    { elapsedMs: 2000, cadenceSpm: 100, targetSpm: 120, confidence: .9 },
    { elapsedMs: 3000, cadenceSpm: 180, targetSpm: 120, confidence: .1 },
  ]), { averageCadenceSpm: 110, timeOnTargetPct: 50, measurementCoveragePct: 50 })
  assert.deepEqual(summarizeCadence([]), { averageCadenceSpm: null, timeOnTargetPct: null, measurementCoveragePct: 0 })
})
const result: RunningSessionResult = { version: 1, mode: 'camera-running', id: 'test', startedAt: '2026-12-05T00:00:00Z', completedAt: '2026-12-05T00:02:00Z', durationMs: 120_000, outcome: 'completed', steps: 220, averageCadenceSpm: 110, timeOnTargetPct: 95, measurementCoveragePct: 90, baseTargetSpm: 110, build: false, samples: [{ elapsedMs: 1000, cadenceSpm: 110, targetSpm: 110, confidence: .9 }] }
test('running bridge accepts a valid aggregate and rejects malformed or unrelated results', () => {
  assert.equal(isRunningSessionResult(result), true)
  assert.equal(parseRunningBridgeMessage(JSON.stringify({ version: 1, type: 'run.ended', result }))?.type, 'run.ended')
  for (const patch of [{ steps: -1 }, { steps: 1.5 }, { averageCadenceSpm: 999 }, { startedAt: 'bad' }, { measurementCoveragePct: 101 }, { mode: 'gps' }, { samples: [{ elapsedMs: 0, cadenceSpm: 110, targetSpm: 110, confidence: 2 }] }]) assert.equal(isRunningSessionResult({ ...result, ...patch }), false)
  assert.equal(parseRunningBridgeMessage('{broken'), null)
  assert.equal(parseRunningBridgeMessage(JSON.stringify({ version: 1, type: 'session.ended', result })), null)
})
