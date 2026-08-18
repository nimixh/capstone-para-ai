import type { PoseEvent } from '../src/domain/pose'
import type { SessionSummary } from '../src/domain/sessionStats'

export const SESSION_HISTORY_KEY = 'capstone-session-history-v1'

export type SessionResult = {
  version: 1
  id: string
  moduleId: string
  moduleTitle: string
  startedAt: string
  completedAt: string
  durationMs: number
  outcome: 'completed' | 'ended' | 'cancelled'
  progress: {
    round: number
    step: number
    totalRounds: number
    totalSteps: number
  }
  analysis: {
    eventCount: number
    completedHolds: number
    interruptions: number
  }
  summary?: SessionSummary
  events?: PoseEvent[]
}

export type SessionActivityMeta = {
  outcome: SessionResult['outcome']
  completedHolds: number
  interruptions: number
  summary?: SessionSummary
  events?: PoseEvent[]
}

/** Maps a bridge result to the durable activity metadata without requiring optional v1 details. */
export function resultToActivityMeta(result: SessionResult): SessionActivityMeta {
  return {
    outcome: result.outcome,
    completedHolds: result.analysis.completedHolds,
    interruptions: result.analysis.interruptions,
    ...(result.summary ? { summary: result.summary } : {}),
    ...(result.events ? { events: result.events } : {}),
  }
}

export type SessionBridgeMessage =
  | { version: 1; type: 'session.ready'; moduleId: string }
  | { version: 1; type: 'session.started'; sessionId: string; startedAt: string }
  | { version: 1; type: 'session.ended'; result: SessionResult }

export function parseSessionBridgeMessage(raw: string): SessionBridgeMessage | null {
  try {
    const value = JSON.parse(raw) as Partial<SessionBridgeMessage>
    if (value.version !== 1 || typeof value.type !== 'string') return null
    if (value.type === 'session.ready' && typeof value.moduleId === 'string') return value as SessionBridgeMessage
    if (value.type === 'session.started' && typeof value.sessionId === 'string' && typeof value.startedAt === 'string') return value as SessionBridgeMessage
    if (value.type !== 'session.ended') return null
    const result = value.result as SessionResult | undefined
    if (!result || result.version !== 1 || typeof result.id !== 'string' || typeof result.moduleId !== 'string') return null
    if (!['completed', 'ended', 'cancelled'].includes(result.outcome)) return null
    if (!Number.isFinite(result.durationMs) || !result.progress || !result.analysis) return null
    return value as SessionBridgeMessage
  } catch {
    return null
  }
}

export function parseDashboardHistory(raw: string | null): SessionResult[] {
  try {
    const value = raw ? JSON.parse(raw) : []
    if (!Array.isArray(value)) return []
    return value.filter((item): item is SessionResult => {
      if (!item || item.version !== 1 || typeof item.id !== 'string' || typeof item.moduleId !== 'string') return false
      return ['completed', 'ended', 'cancelled'].includes(item.outcome) && Number.isFinite(item.durationMs)
    }).slice(0, 20)
  } catch {
    return []
  }
}
