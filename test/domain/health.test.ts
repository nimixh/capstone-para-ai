import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  activitiesForDay, dailySeries, dailyTotal, DAY_MS, generateRoute, generateSeedData,
  lastNDays, mulberry32, nutritionTotalForDay, startOfDay,
} from '../../src/domain/health'

const NOW = new Date(2026, 7, 16, 15, 30).getTime()

test('startOfDay returns local midnight and lastNDays is ascending ending today', () => {
  const days = lastNDays(NOW, 14)
  assert.equal(days.length, 14)
  assert.equal(days[13], startOfDay(NOW))
  assert.equal(days[12], startOfDay(NOW) - DAY_MS)
  for (const d of days) assert.equal(d, startOfDay(d))
})

test('mulberry32 is deterministic', () => {
  const a = mulberry32(42)
  const b = mulberry32(42)
  for (let i = 0; i < 50; i += 1) assert.equal(a(), b())
})

test('generateRoute stays inside normalized bounds', () => {
  const rand = mulberry32(7)
  for (const p of generateRoute(rand, 40)) {
    assert.ok(p.x >= 0 && p.x <= 1, `x in bounds: ${p.x}`)
    assert.ok(p.y >= 0 && p.y <= 1, `y in bounds: ${p.y}`)
  }
})

test('generateSeedData covers 14 days and today has data', () => {
  const data = generateSeedData(NOW)
  const today = startOfDay(NOW)
  assert.equal(data.samples.length, 14 * 3)
  assert.ok(data.activities.length > 0)
  assert.ok(data.nutrition.length > 0)
  assert.ok(dailyTotal(data.samples, 'steps', today) > 0)
  const sleepActivities = data.activities.filter((activity) => activity.type === 'sleep')
  assert.equal(sleepActivities.length, 14)
  for (const sleep of sleepActivities) {
    assert.ok(sleep.durationS >= 345 * 60 && sleep.durationS <= 500 * 60)
    assert.equal(sleep.source, 'seed')
  }
  for (const a of data.activities) {
    assert.ok(['walk', 'run', 'yoga', 'sleep'].includes(a.type))
    if (a.type === 'yoga') assert.equal(a.route, null)
    else if (a.type !== 'sleep') assert.ok(a.route && a.route.length >= 10 && a.distanceM && a.distanceM > 0)
  }
  for (const n of data.nutrition) {
    assert.ok(n.calories > 0 && n.confidence >= 0.7)
    assert.ok(n.platform === 'swiggy' || n.platform === 'zomato')
  }
})

test('aggregations bucket by day correctly', () => {
  const data = generateSeedData(NOW)
  const days = lastNDays(NOW, 14)
  const series = dailySeries(data.samples, 'steps', days)
  assert.equal(series.length, 14)
  for (const { dayStart, value } of series) {
    const expected = data.samples
      .filter((s) => s.type === 'steps' && s.recordedAt >= dayStart && s.recordedAt < dayStart + DAY_MS)
      .reduce((sum, s) => sum + s.value, 0)
    assert.equal(value, expected)
  }
  const dayWithFood = days.find((d) => nutritionTotalForDay(data.nutrition, d) > 0)
  assert.ok(dayWithFood !== undefined)
  assert.ok(activitiesForDay(data.activities, days[13]!).every((a) => a.startedAt >= days[13]!))
})
