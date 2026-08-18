import { initialize, readRecords, requestExerciseRoute, requestPermission, type RecordResult, type RecordType } from 'react-native-health-connect'
import type { SQLiteDatabase } from 'expo-sqlite'
import {
  healthConnectDistance, healthConnectExercise, healthConnectHeartRate, healthConnectSleep,
  healthConnectSteps, type HealthConnectRouteLocation,
} from './domain/healthConnect'
import { getSyncCursor, setSyncCursor, upsertHealthConnectActivity, upsertHealthConnectMetric } from './db/records'

const HEALTH_CONNECT_SOURCE = 'health_connect'
const INITIAL_SYNC_WINDOW_MS = 30 * 24 * 60 * 60 * 1_000
const RESYNC_OVERLAP_MS = 10 * 60 * 1_000
// ExerciseRouteResultType.CONSENT_REQUIRED in react-native-health-connect v4.1.3.
const EXERCISE_ROUTE_CONSENT_REQUIRED = 2

const READ_PERMISSIONS = [
  { accessType: 'read', recordType: 'Steps' },
  { accessType: 'read', recordType: 'HeartRate' },
  { accessType: 'read', recordType: 'Distance' },
  { accessType: 'read', recordType: 'ExerciseSession' },
  { accessType: 'read', recordType: 'SleepSession' },
] as const

type TimeRange = { startTime: string; endTime: string }
type ReportRecord = { startTime?: string; endTime?: string; time?: string }
export type HealthConnectProbeRow = {
  label: string
  count: number
  dateRange: { start: number; end: number } | null
  routePoints?: number
  unavailable?: boolean
}
export type HealthConnectProbe = { granted: string[]; rows: HealthConnectProbeRow[] }
export type HealthConnectSyncResult = {
  startedAt: number
  completedAt: number
  activities: number
  samples: number
  granted: string[]
}

async function initializeAndRequestPermissions(): Promise<Set<string>> {
  if (!(await initialize())) throw new Error('Health Connect is unavailable on this device.')
  const granted = await requestPermission([...READ_PERMISSIONS])
  return new Set(granted.filter((permission) => permission.accessType === 'read').map((permission) => permission.recordType))
}

async function readAll<T extends RecordType>(recordType: T, range: TimeRange): Promise<RecordResult<T>[]> {
  const records: RecordResult<T>[] = []
  let pageToken: string | undefined
  do {
    const page = await readRecords(recordType, {
      timeRangeFilter: { operator: 'between', ...range },
      pageSize: 500,
      pageToken,
    })
    records.push(...page.records)
    pageToken = page.pageToken
  } while (pageToken)
  return records
}

function dateRange(records: ReportRecord[]): { start: number; end: number } | null {
  const timestamps = records.flatMap((record) => [record.startTime ?? record.time, record.endTime ?? record.time]
    .map((value) => value ? new Date(value).getTime() : Number.NaN)
    .filter(Number.isFinite))
  return timestamps.length ? { start: Math.min(...timestamps), end: Math.max(...timestamps) } : null
}

async function exerciseRoute(record: RecordResult<'ExerciseSession'>): Promise<HealthConnectRouteLocation[]> {
  const directRoute = record.exerciseRoute?.route ?? []
  if (directRoute.length > 0) return directRoute
  if (record.exerciseRoute?.type !== EXERCISE_ROUTE_CONSENT_REQUIRED || !record.metadata?.id) return []
  try {
    return await requestExerciseRoute(record.metadata.id)
  } catch {
    // Route consent is optional; retain the session when the user declines it.
    return []
  }
}

async function readForProbe(granted: Set<string>, recordType: 'Steps' | 'HeartRate' | 'Distance' | 'ExerciseSession' | 'SleepSession', range: TimeRange): Promise<HealthConnectProbeRow> {
  const labels = {
    Steps: 'Steps', HeartRate: 'Heart rate', Distance: 'Distance', ExerciseSession: 'Exercise sessions', SleepSession: 'Sleep sessions',
  }
  if (!granted.has(recordType)) return { label: labels[recordType], count: 0, dateRange: null, unavailable: true }
  if (recordType !== 'ExerciseSession') {
    const records = await readAll(recordType, range)
    return { label: labels[recordType], count: records.length, dateRange: dateRange(records) }
  }
  const records = await readAll('ExerciseSession', range)
  const routes = await Promise.all(records.map(exerciseRoute))
  return {
    label: labels[recordType],
    count: records.length,
    dateRange: dateRange(records),
    routePoints: routes.reduce((total, route) => total + route.length, 0),
  }
}

/** Request the required Health Connect grants and report the real records available in the last 30 days. */
export async function probeHealthConnect(now = Date.now()): Promise<HealthConnectProbe> {
  const granted = await initializeAndRequestPermissions()
  const range = { startTime: new Date(now - INITIAL_SYNC_WINDOW_MS).toISOString(), endTime: new Date(now).toISOString() }
  const rows = await Promise.all([
    readForProbe(granted, 'Steps', range),
    readForProbe(granted, 'HeartRate', range),
    readForProbe(granted, 'Distance', range),
    readForProbe(granted, 'ExerciseSession', range),
    readForProbe(granted, 'SleepSession', range),
  ])
  return { granted: [...granted], rows }
}

/** Foreground, bounded, idempotent Health Connect import. The stored cursor is an ISO checkpoint. */
export async function syncHealthConnect(db: SQLiteDatabase, now = Date.now()): Promise<HealthConnectSyncResult> {
  const granted = await initializeAndRequestPermissions()
  if (granted.size === 0) throw new Error('No Health Connect read permissions were granted.')

  const previous = await getSyncCursor(db, HEALTH_CONNECT_SOURCE)
  const previousTime = previous?.cursor ? new Date(previous.cursor).getTime() : Number.NaN
  const start = Number.isFinite(previousTime)
    ? Math.max(now - INITIAL_SYNC_WINDOW_MS, previousTime - RESYNC_OVERLAP_MS)
    : now - INITIAL_SYNC_WINDOW_MS
  const range = { startTime: new Date(start).toISOString(), endTime: new Date(now).toISOString() }
  const [steps, heartRates, distances, exercises, sleeps] = await Promise.all([
    granted.has('Steps') ? readAll('Steps', range) : Promise.resolve([]),
    granted.has('HeartRate') ? readAll('HeartRate', range) : Promise.resolve([]),
    granted.has('Distance') ? readAll('Distance', range) : Promise.resolve([]),
    granted.has('ExerciseSession') ? readAll('ExerciseSession', range) : Promise.resolve([]),
    granted.has('SleepSession') ? readAll('SleepSession', range) : Promise.resolve([]),
  ])

  let samples = 0
  for (const record of steps) {
    const sample = healthConnectSteps(record)
    if (sample) { await upsertHealthConnectMetric(db, sample); samples += 1 }
  }
  for (const record of heartRates) {
    for (const sample of healthConnectHeartRate(record)) {
      await upsertHealthConnectMetric(db, sample)
      samples += 1
    }
  }
  for (const record of distances) {
    const sample = healthConnectDistance(record)
    if (sample) { await upsertHealthConnectMetric(db, sample); samples += 1 }
  }

  let activities = 0
  for (const record of exercises) {
    const activity = healthConnectExercise(record, await exerciseRoute(record))
    if (activity) { await upsertHealthConnectActivity(db, activity); activities += 1 }
  }
  for (const record of sleeps) {
    const activity = healthConnectSleep(record)
    if (activity) { await upsertHealthConnectActivity(db, activity); activities += 1 }
  }

  await setSyncCursor(db, HEALTH_CONNECT_SOURCE, new Date(now).toISOString())
  return { startedAt: start, completedAt: now, activities, samples, granted: [...granted] }
}
