import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { parseDashboardHistory, parseSessionBridgeMessage, resultToActivityMeta, type SessionResult } from '../../shared/sessionProtocol'

const result: SessionResult = {
  version: 1,
  id: 'session-1',
  moduleId: 'guided-movement-standing-v1',
  moduleTitle: 'Standing practice',
  startedAt: '2026-08-16T12:00:00.000Z',
  completedAt: '2026-08-16T12:05:00.000Z',
  durationMs: 300_000,
  outcome: 'completed',
  progress: { round: 2, step: 7, totalRounds: 2, totalSteps: 7 },
  analysis: { eventCount: 20, completedHolds: 13, interruptions: 2 },
  summary: {
    version: 1,
    id: 'session-1',
    completedAt: '2026-08-16T12:05:00.000Z',
    durationMs: 300_000,
    completed: true,
    holds: [],
    poses: [{ pose: 'chair', attempts: 2, completedHolds: 2, validatedMs: 40_000, targetMs: 40_000, averageMatch: 87, steadiness: 92, averageVisibility: 96, corrections: 1 }],
  },
  events: [{ type: 'pose_entered', atMs: 2_000, observation: { pose: 'chair', confidence: 0.9 } }],
}

test('accepts a valid web session result and rejects unrelated messages', () => {
  assert.deepEqual(parseSessionBridgeMessage(JSON.stringify({ version: 1, type: 'session.ended', result })), { version: 1, type: 'session.ended', result })
  assert.equal(parseSessionBridgeMessage('{bad'), null)
  assert.equal(parseSessionBridgeMessage(JSON.stringify({ version: 1, type: 'unknown' })), null)
})

test('dashboard history keeps only valid versioned session results', () => {
  assert.deepEqual(parseDashboardHistory(JSON.stringify([result, { version: 0, id: 'old' }])), [result])
})

test('maps optional session summary and pose events into activity metadata', () => {
  assert.deepEqual(resultToActivityMeta(result), {
    outcome: 'completed',
    completedHolds: 13,
    interruptions: 2,
    summary: result.summary,
    events: result.events,
  })
  const { summary: _summary, events: _events, ...legacyResult } = result
  assert.deepEqual(resultToActivityMeta(legacyResult), { outcome: 'completed', completedHolds: 13, interruptions: 2 })
})
