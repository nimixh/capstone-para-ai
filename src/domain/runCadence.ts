/** Camera-derived rhythm estimates for running in place. No ground speed is inferred. */
export type RunLandmark = { x: number; y: number; visibility?: number; presence?: number }
export type CadenceBand = 'framing' | 'finding' | 'slower' | 'on_target' | 'faster'
export type CadenceSnapshot = {
  steps: number
  cadenceSpm: number | null
  trackingConfidence: number
  bodyVisiblePct: number
  ready: boolean
  missing: string[]
}
export type CadenceSample = { elapsedMs: number; cadenceSpm: number | null; targetSpm: number; confidence: number }

const GROUPS = [
  { name: 'shoulders', indices: [11, 12] }, { name: 'hips', indices: [23, 24] },
  { name: 'knees', indices: [25, 26] }, { name: 'ankles', indices: [27, 28] },
]
const MIN_CONFIDENCE = .58
const MIN_STEP_MS = 180
const MAX_STEP_MS = 1800

function confidence(point: RunLandmark | undefined): number {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) return 0
  const visibility = point.visibility ?? 0, presence = point.presence ?? 1
  return Number.isFinite(visibility) && Number.isFinite(presence) ? Math.max(0, Math.min(1, visibility, presence)) : 0
}

export function runFraming(landmarks: readonly RunLandmark[] | null) {
  const missing = GROUPS.filter(group => group.indices.some(i => confidence(landmarks?.[i]) < MIN_CONFIDENCE)).map(group => group.name)
  const qualities = GROUPS.flatMap(group => group.indices.map(i => confidence(landmarks?.[i])))
  return {
    ready: missing.length === 0,
    missing,
    trackingConfidence: Math.min(...qualities),
    bodyVisiblePct: Math.round(qualities.filter(c => c >= MIN_CONFIDENCE).length / qualities.length * 100),
  }
}

/** Counts alternating, confidence-qualified foot lifts with hysteresis and a rolling cadence window. */
export class CadenceTracker {
  private steps = 0
  private side = 0
  private signal = 0
  private anchorAt = 0
  private confirmed = false
  private timestamps: number[] = []
  private lastFrameAt = -Infinity
  private invalidSince: number | null = null
  private framing = runFraming(null)

  resetSignal() {
    this.side = 0; this.signal = 0; this.anchorAt = 0; this.confirmed = false; this.timestamps = []
  }

  observe(landmarks: readonly RunLandmark[] | null, now: number): CadenceSnapshot {
    if (!Number.isFinite(now) || now <= this.lastFrameAt) return this.snapshot(this.lastFrameAt)
    this.lastFrameAt = now
    this.framing = runFraming(landmarks)
    if (!landmarks || !this.framing.ready) {
      this.invalidSince ??= now
      if (now - this.invalidSince >= 400) this.resetSignal()
      return this.snapshot(now)
    }
    this.invalidSince = null
    const shoulderY = (landmarks[11].y + landmarks[12].y) / 2
    const hipY = (landmarks[23].y + landmarks[24].y) / 2
    const torso = Math.abs(hipY - shoulderY)
    if (torso < .08) { this.framing = { ...this.framing, ready: false, missing: ['upright torso'] }; this.resetSignal(); return this.snapshot(now) }
    const raw = (.6 * (landmarks[28].y - landmarks[27].y) + .4 * (landmarks[26].y - landmarks[25].y)) / torso
    this.signal = this.signal * .55 + raw * .45
    const nextSide = this.signal > .09 ? 1 : this.signal < -.09 ? -1 : 0
    if (nextSide && nextSide !== this.side) {
      const interval = now - this.anchorAt
      if (this.side === 0 || interval > MAX_STEP_MS) {
        // A stationary camera angle must not count as a step: first establish a side.
        this.side = nextSide; this.anchorAt = now; this.confirmed = false; this.timestamps = []
      } else if (interval >= MIN_STEP_MS) {
        if (!this.confirmed) { this.steps += 2; this.timestamps.push(this.anchorAt); this.confirmed = true }
        else this.steps++
        this.timestamps.push(now)
        this.side = nextSide; this.anchorAt = now
      }
    }
    this.timestamps = this.timestamps.filter(t => now - t <= 12_000).slice(-14)
    return this.snapshot(now)
  }

  snapshot(now: number): CadenceSnapshot {
    let cadenceSpm: number | null = null
    if (this.framing.ready && now - this.lastFrameAt < 500 && now - this.anchorAt < 2000 && this.timestamps.length >= 3) {
      const intervals = this.timestamps.slice(1).map((t, i) => t - this.timestamps[i]).filter(dt => dt >= MIN_STEP_MS && dt <= MAX_STEP_MS).sort((a, b) => a - b)
      if (intervals.length >= 2) {
        const mid = Math.floor(intervals.length / 2)
        const median = intervals.length % 2 ? intervals[mid] : (intervals[mid - 1] + intervals[mid]) / 2
        cadenceSpm = Math.round(60_000 / median)
      }
    }
    const framing = now - this.lastFrameAt < 500 ? this.framing : { ...this.framing, ready: false, trackingConfidence: 0, bodyVisiblePct: 0, missing: ['camera view'] }
    return { ...framing, steps: this.steps, cadenceSpm }
  }
}

export function targetCadence(baseSpm: number, elapsedMs: number, build: boolean): number {
  const base = Math.max(70, Math.min(170, Math.round(baseSpm)))
  return Math.min(180, base + (build ? Math.floor(Math.max(0, elapsedMs) / 30_000) * 5 : 0))
}
export function cadenceBand(cadenceSpm: number | null, targetSpm: number, ready: boolean): CadenceBand {
  if (!ready) return 'framing'
  if (cadenceSpm === null) return 'finding'
  const tolerance = Math.max(8, targetSpm * .07)
  return cadenceSpm < targetSpm - tolerance ? 'slower' : cadenceSpm > targetSpm + tolerance ? 'faster' : 'on_target'
}
export function cadenceGuidance(band: CadenceBand, missing: string[] = []): string {
  if (band === 'framing' && missing.includes('camera view')) return 'Camera tracking paused. Keep the app open and your full body in view.'
  if (band === 'framing') return missing.length ? `Bring your ${missing.join(', ')} into view.` : 'Step back until your full body is in view.'
  if (band === 'finding') return 'Start alternating your steps. We’re finding your rhythm.'
  if (band === 'slower') return 'Try one step on each beat. Build the rhythm gently.'
  if (band === 'faster') return 'Ease the rhythm a little. Let the beat set the pace.'
  return 'You’re with the beat. Keep that comfortable rhythm.'
}
export function summarizeCadence(samples: readonly CadenceSample[]) {
  const measured = samples.filter(s => s.cadenceSpm !== null && s.confidence >= MIN_CONFIDENCE)
  return {
    averageCadenceSpm: measured.length ? Math.round(measured.reduce((n, s) => n + s.cadenceSpm!, 0) / measured.length) : null,
    timeOnTargetPct: measured.length ? Math.round(measured.filter(s => cadenceBand(s.cadenceSpm, s.targetSpm, true) === 'on_target').length / measured.length * 100) : null,
    measurementCoveragePct: samples.length ? Math.round(measured.length / samples.length * 100) : 0,
  }
}
