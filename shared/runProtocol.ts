import type { CadenceBand, CadenceSample } from '../src/domain/runCadence'

export type RunningSessionResult = {
  version: 1
  mode: 'camera-running'
  id: string
  startedAt: string
  completedAt: string
  durationMs: number
  outcome: 'completed' | 'ended'
  steps: number
  averageCadenceSpm: number | null
  timeOnTargetPct: number | null
  measurementCoveragePct: number
  baseTargetSpm: number
  build: boolean
  samples: CadenceSample[]
}
export type RunningCoachContext = {
  mode: 'camera-running'
  sequence: number
  elapsed_s: number
  target_spm: number
  cadence_spm: number | null
  estimated_steps: number
  tracking_confidence: number
  pacing: CadenceBand
  update_reason: 'start' | 'pace_change' | 'target_change' | 'milestone' | 'tracking'
  natural_guidance: string
  speech_allowed: boolean
}
export type RunningBridgeMessage =
  | { version: 1; type: 'run.ready' }
  | { version: 1; type: 'run.started' }
  | { version: 1; type: 'run.ended'; result: RunningSessionResult }

const finite = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
export function isRunningSessionResult(value: unknown): value is RunningSessionResult {
  if (!value || typeof value !== 'object') return false
  const r = value as RunningSessionResult
  return r.version === 1 && r.mode === 'camera-running' && typeof r.id === 'string' && r.id.length > 0
    && typeof r.startedAt === 'string' && Number.isFinite(Date.parse(r.startedAt))
    && typeof r.completedAt === 'string' && Number.isFinite(Date.parse(r.completedAt))
    && ['completed', 'ended'].includes(r.outcome) && finite(r.durationMs, 0, 7_200_000)
    && finite(r.steps, 0, 50_000) && Number.isInteger(r.steps)
    && (r.averageCadenceSpm === null || finite(r.averageCadenceSpm, 0, 350))
    && (r.timeOnTargetPct === null || finite(r.timeOnTargetPct, 0, 100))
    && finite(r.measurementCoveragePct, 0, 100) && finite(r.baseTargetSpm, 70, 170) && typeof r.build === 'boolean'
    && Array.isArray(r.samples) && r.samples.length <= 7200 && r.samples.every(s => s && finite(s.elapsedMs, 0, r.durationMs + 1000)
      && (s.cadenceSpm === null || finite(s.cadenceSpm, 0, 350)) && finite(s.targetSpm, 70, 180) && finite(s.confidence, 0, 1))
}
export function parseRunningBridgeMessage(raw: string): RunningBridgeMessage | null {
  try {
    const m = JSON.parse(raw)
    if (m?.version !== 1) return null
    if (m.type === 'run.ready' || m.type === 'run.started') return { version: 1, type: m.type }
    return m.type === 'run.ended' && isRunningSessionResult(m.result) ? m : null
  } catch { return null }
}
