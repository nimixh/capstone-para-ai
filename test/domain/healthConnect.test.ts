import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  healthConnectActivityType, healthConnectExercise, healthConnectHeartRate,
  healthConnectRoute, healthConnectSteps,
} from '../../src/domain/healthConnect'

const metadata = { id: 'hc-record-1', dataOrigin: 'com.example.provider', lastModifiedTime: '2026-08-18T09:30:00.000Z' }

test('Health Connect exercise types map to the dashboard activity vocabulary', () => {
  assert.equal(healthConnectActivityType(56), 'run')
  assert.equal(healthConnectActivityType(79), 'walk')
  assert.equal(healthConnectActivityType(37), 'hike')
  assert.equal(healthConnectActivityType(83), 'yoga')
  assert.equal(healthConnectActivityType(8), 'exercise')
})

test('Health Connect mappers preserve native IDs, provenance, and real route coordinates', () => {
  const steps = healthConnectSteps({ metadata, startTime: '2026-08-18T09:00:00.000Z', endTime: '2026-08-18T09:05:00.000Z', count: 420 })
  assert.equal(steps?.externalId, 'hc-record-1')
  assert.equal(steps?.value, 420)
  assert.equal(steps?.meta?.dataOrigin, 'com.example.provider')

  const route = healthConnectRoute([{ time: '2026-08-18T09:00:00.000Z', latitude: 12.9716, longitude: 77.5946 }])
  assert.deepEqual(route, [{ x: 77.5946, y: 12.9716, lat: 12.9716, lng: 77.5946 }])

  const activity = healthConnectExercise({
    metadata,
    startTime: '2026-08-18T09:00:00.000Z',
    endTime: '2026-08-18T09:30:00.000Z',
    exerciseType: 56,
    title: 'Morning run',
    exerciseRoute: { route: [{ time: '2026-08-18T09:00:00.000Z', latitude: 12.9716, longitude: 77.5946 }] },
  })
  assert.equal(activity?.type, 'run')
  assert.equal(activity?.durationS, 1800)
  assert.equal(activity?.route?.[0]?.lat, 12.9716)
})

test('Health Connect heart-rate records flatten to idempotent per-sample rows', () => {
  const samples = healthConnectHeartRate({
    metadata,
    startTime: '2026-08-18T09:00:00.000Z',
    endTime: '2026-08-18T09:01:00.000Z',
    samples: [
      { time: '2026-08-18T09:00:05.000Z', beatsPerMinute: 74 },
      { time: '2026-08-18T09:00:15.000Z', beatsPerMinute: 78 },
    ],
  })
  assert.deepEqual(samples.map((sample) => sample.externalId), ['hc-record-1:sample-0', 'hc-record-1:sample-1'])
  assert.deepEqual(samples.map((sample) => sample.value), [74, 78])
})
