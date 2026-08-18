import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { dedupePrecedence, findDuplicateActivity, resolveDuplicateSurvivor } from '../../src/domain/dedupe'
import type { Activity } from '../../src/domain/health'

const START = new Date(2026, 7, 16, 8).getTime()

function activity(overrides: Partial<Activity> = {}): Activity {
  return {
    id: 'activity',
    type: 'run',
    title: 'Run',
    startedAt: START,
    durationS: 1_800,
    distanceM: 1_000,
    calories: 100,
    points: 100,
    note: null,
    route: null,
    source: 'health_connect',
    meta: null,
    externalId: null,
    duplicateOf: null,
    ...overrides,
  }
}

test('same source and external id is an upsert, not a duplicate', () => {
  const candidate = activity({ id: 'new', externalId: 'record-1' })
  const existing = activity({ id: 'old', externalId: 'record-1' })
  assert.equal(findDuplicateActivity(candidate, [existing]), null)
})

test('matches activities exactly ten minutes apart but not farther', () => {
  const candidate = activity()
  assert.equal(findDuplicateActivity(candidate, [activity({ id: 'boundary', startedAt: START + 10 * 60 * 1_000 })])?.id, 'boundary')
  assert.equal(findDuplicateActivity(candidate, [activity({ id: 'outside', startedAt: START + 10 * 60 * 1_000 + 1 })]), null)
})

test('matches distances within the fifteen percent boundary', () => {
  const candidate = activity({ distanceM: 1_000 })
  assert.equal(findDuplicateActivity(candidate, [activity({ id: 'boundary', distanceM: 1_150 })])?.id, 'boundary')
  assert.equal(findDuplicateActivity(candidate, [activity({ id: 'outside', distanceM: 1_151 })]), null)
})

test('treats run, walk, and hike as compatible activity types', () => {
  const candidate = activity({ type: 'run' })
  assert.equal(findDuplicateActivity(candidate, [activity({ id: 'walk', type: 'walk' })])?.id, 'walk')
  assert.equal(findDuplicateActivity(candidate, [activity({ id: 'hike', type: 'hike' })])?.id, 'hike')
})

test('uses source precedence, then earlier start time, to resolve survivors', () => {
  const manual = activity({ id: 'manual', source: 'manual', startedAt: START + 1 })
  const gps = activity({ id: 'gps', source: 'gps', startedAt: START })
  const healthConnect = activity({ id: 'health-connect', source: 'health_connect' })

  assert.equal(dedupePrecedence('manual'), 3)
  assert.equal(resolveDuplicateSurvivor(gps, manual).id, 'manual')
  assert.equal(resolveDuplicateSurvivor(healthConnect, gps).id, 'gps')
  assert.equal(resolveDuplicateSurvivor(activity({ id: 'later', source: 'seed', startedAt: START + 1 }), activity({ id: 'earlier', source: 'seed' })).id, 'earlier')
  assert.equal(findDuplicateActivity(activity({ id: 'candidate' }), [gps, manual])?.id, 'manual')
})
