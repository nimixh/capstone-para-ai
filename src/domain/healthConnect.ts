import type { Activity, ActivityType, MetricSample, RoutePoint } from './health'

type HealthConnectMetadata = {
  id?: string
  dataOrigin?: string
  lastModifiedTime?: string
}

type HealthConnectRecord = { metadata?: HealthConnectMetadata }
type IntervalRecord = HealthConnectRecord & { startTime: string; endTime: string }

export type HealthConnectStepsRecord = IntervalRecord & { count: number }
export type HealthConnectHeartRateRecord = IntervalRecord & { samples: { time: string; beatsPerMinute: number }[] }
export type HealthConnectDistanceRecord = IntervalRecord & { distance: { inMeters: number } }
export type HealthConnectRouteLocation = { time: string; latitude: number; longitude: number }
export type HealthConnectExerciseRecord = IntervalRecord & {
  exerciseType: number
  title?: string
  notes?: string
  exerciseRoute?: { route: HealthConnectRouteLocation[] }
}
export type HealthConnectSleepRecord = IntervalRecord & { title?: string; notes?: string; stages?: unknown[] }

export type ImportedMetric = Omit<MetricSample, 'id' | 'source' | 'externalId'> & { source: 'health_connect'; externalId: string }
export type ImportedActivity = Omit<Activity, 'id' | 'duplicateOf' | 'source' | 'externalId'> & { source: 'health_connect'; externalId: string }

// Values are the Android Health Connect ExerciseType constants for the app's mapped types.
const RUNNING = new Set([56, 57])
const WALKING = 79
const HIKING = 37
const YOGA = 83
const YOGA_LIKE = new Set([48, 71]) // Pilates and stretching fit the app's yoga category.

export function healthConnectActivityType(exerciseType: number): ActivityType {
  if (RUNNING.has(exerciseType)) return 'run'
  if (exerciseType === WALKING) return 'walk'
  if (exerciseType === HIKING) return 'hike'
  if (exerciseType === YOGA || YOGA_LIKE.has(exerciseType)) return 'yoga'
  return 'exercise'
}

export const PREFERRED_STEPS_ORIGIN = 'com.sec.android.app.shealth'

function localDay(iso: string): string {
  const parsed = new Date(iso)
  return Number.isFinite(parsed.getTime()) ? parsed.toLocaleDateString('en-CA') : ''
}

/**
 * Multiple HC origins can report the SAME steps (e.g. Samsung Health's daily record plus
 * per-minute phone-sensor records); summing both double-counts. Per local day, keep only
 * the origin with the highest total — a daily aggregate can finalize minutes before
 * midnight and miss late steps, which the granular origin still captures.
 * Ties resolve to the preferred origin (Samsung Health) for stability.
 */
export function dedupeStepsByOrigin<T extends IntervalRecord & { count: number }>(records: T[], preferredOrigin: string = PREFERRED_STEPS_ORIGIN): T[] {
  const originOf = (record: T): string => record.metadata?.dataOrigin ?? ''
  const sumByDayOrigin = new Map<string, number>()
  for (const record of records) {
    const key = `${localDay(record.startTime)}|${originOf(record)}`
    sumByDayOrigin.set(key, (sumByDayOrigin.get(key) ?? 0) + record.count)
  }
  const winnerByDay = new Map<string, string>()
  for (const [key, sum] of sumByDayOrigin) {
    const day = key.slice(0, 10)
    const origin = key.slice(11)
    const winner = winnerByDay.get(day)
    const winnerSum = winner === undefined ? Number.NEGATIVE_INFINITY : sumByDayOrigin.get(`${day}|${winner}`) ?? 0
    if (sum > winnerSum || (sum === winnerSum && origin === preferredOrigin)) winnerByDay.set(day, origin)
  }
  return records.filter((record) => originOf(record) === winnerByDay.get(localDay(record.startTime)))
}

/** Preserve true coordinates while retaining x/y for existing trace consumers. */
export function healthConnectRoute(points: HealthConnectRouteLocation[]): RoutePoint[] {
  return points
    .filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude))
    .map((point) => ({ x: point.longitude, y: point.latitude, lat: point.latitude, lng: point.longitude }))
}

function timestamp(value: string): number | null {
  const parsed = new Date(value).getTime()
  return Number.isFinite(parsed) ? parsed : null
}

function externalId(record: HealthConnectRecord, suffix?: string): string | null {
  const id = record.metadata?.id
  return id ? (suffix ? `${id}:${suffix}` : id) : null
}

function meta(recordType: string, record: HealthConnectRecord, extra?: Record<string, unknown>): Record<string, unknown> {
  return {
    healthConnectId: record.metadata?.id ?? null,
    dataOrigin: record.metadata?.dataOrigin ?? null,
    lastModifiedTime: record.metadata?.lastModifiedTime ?? null,
    recordType,
    record,
    ...extra,
  }
}

function metric(type: MetricSample['type'], value: number, unit: string, recordedAt: number | null, recordType: string, record: HealthConnectRecord, suffix?: string, extra?: Record<string, unknown>): ImportedMetric | null {
  const id = externalId(record, suffix)
  if (!id || recordedAt === null || !Number.isFinite(value)) return null
  return { type, value, unit, recordedAt, source: 'health_connect', externalId: id, meta: meta(recordType, record, extra) }
}

export function healthConnectSteps(record: HealthConnectStepsRecord): ImportedMetric | null {
  return metric('steps', record.count, 'steps', timestamp(record.startTime), 'Steps', record)
}

/** Health Connect heart-rate records contain many measurements, so each sample gets a stable child id. */
export function healthConnectHeartRate(record: HealthConnectHeartRateRecord): ImportedMetric[] {
  return record.samples.flatMap((sample, index) => {
    const imported = metric('heart_rate', sample.beatsPerMinute, 'bpm', timestamp(sample.time), 'HeartRate', record, `sample-${index}`, { sample })
    return imported ? [imported] : []
  })
}

export function healthConnectDistance(record: HealthConnectDistanceRecord): ImportedMetric | null {
  return metric('distance', record.distance.inMeters, 'm', timestamp(record.startTime), 'Distance', record)
}

function importedActivity(type: ActivityType, title: string, recordType: string, record: IntervalRecord, note: string | null, route: RoutePoint[] | null, extra?: Record<string, unknown>): ImportedActivity | null {
  const startedAt = timestamp(record.startTime)
  const endedAt = timestamp(record.endTime)
  const id = externalId(record)
  if (!id || startedAt === null || endedAt === null) return null
  return {
    type,
    title,
    startedAt,
    durationS: Math.max(0, Math.round((endedAt - startedAt) / 1_000)),
    distanceM: null,
    calories: 0,
    points: 0,
    note,
    route,
    source: 'health_connect',
    meta: meta(recordType, record, extra),
    externalId: id,
  }
}

export function healthConnectExercise(record: HealthConnectExerciseRecord, route?: HealthConnectRouteLocation[]): ImportedActivity | null {
  const routePoints = route ?? record.exerciseRoute?.route ?? []
  return importedActivity(
    healthConnectActivityType(record.exerciseType),
    record.title?.trim() || 'Exercise session',
    'ExerciseSession',
    record,
    record.notes ?? null,
    routePoints.length > 0 ? healthConnectRoute(routePoints) : null,
    { exerciseType: record.exerciseType },
  )
}

export function healthConnectSleep(record: HealthConnectSleepRecord): ImportedActivity | null {
  return importedActivity('sleep', record.title?.trim() || 'Sleep', 'SleepSession', record, record.notes ?? null, null, { stages: record.stages ?? [] })
}
