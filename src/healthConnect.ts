import { initialize, readRecords, requestExerciseRoute, requestPermission, type RecordResult, type RecordType } from 'react-native-health-connect'
import type { SQLiteDatabase } from 'expo-sqlite'
import {
  healthConnectDistance, healthConnectExercise, healthConnectHeartRate, healthConnectSleep,
  healthConnectSteps, type HealthConnectRouteLocation,
  dedupeStepsByOrigin,
} from './domain/healthConnect'
import { deleteHealthConnectStepsSince, setSyncCursor, upsertHealthConnectActivity, upsertHealthConnectMetric } from './db/records'

const HEALTH_CONNECT_SOURCE = 'health_connect'
const INITIAL_SYNC_WINDOW_MS = 30 * 24 * 60 * 60 * 1_000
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
  error?: string
  skippedDays?: string[]
}
export type HealthConnectProbe = { granted: string[]; rows: HealthConnectProbeRow[] }
export type HealthConnectSyncResult = {
  startedAt: number
  completedAt: number
  activities: number
  samples: number
  granted: string[]
  skippedDays: string[]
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
      ...(pageToken ? { pageToken } : {}),
    })
    records.push(...page.records)
    pageToken = page.pageToken
  } while (pageToken)
  return records
}

const DAY_MS = 24 * 60 * 60 * 1_000

type ResilientRead<T extends RecordType> = { records: RecordResult<T>[]; skippedDays: string[] }

/**
 * Reads all records in the range. If the platform throws "startTime must be before endTime"
 * (a corrupt record with start >= end poisons any read covering it), falls back to
 * day-by-day slices, skipping the bad day instead of losing the whole import.
 * Uses console.log (never console.error) so dev builds don't pop a LogBox toast for a handled case.
 */
async function readAllResilient<T extends RecordType>(recordType: T, range: TimeRange, now: number): Promise<ResilientRead<T>> {
  try {
    return { records: await readAll(recordType, range), skippedDays: [] }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (!message.includes('startTime must be before endTime')) throw error
    console.log(`[healthConnect] ${recordType} full read failed (${message}); falling back to daily slices`)
  }
  const records: RecordResult<T>[] = []
  const skippedDays: string[] = []
  const start = new Date(range.startTime).getTime()
  for (let day = start; day < now; day += DAY_MS) {
    const slice = { startTime: new Date(day).toISOString(), endTime: new Date(Math.min(day + DAY_MS, now)).toISOString() }
    try {
      records.push(...await readAll(recordType, slice))
    } catch (sliceError) {
      skippedDays.push(slice.startTime.slice(0, 10))
      console.log(`[healthConnect] ${recordType} skipping corrupt slice ${slice.startTime}:`, sliceError instanceof Error ? sliceError.message : sliceError)
    }
  }
  return { records, skippedDays }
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

async function readForProbe(granted: Set<string>, recordType: 'Steps' | 'HeartRate' | 'Distance' | 'ExerciseSession' | 'SleepSession', range: TimeRange, now: number): Promise<HealthConnectProbeRow> {
  const labels = {
    Steps: 'Steps', HeartRate: 'Heart rate', Distance: 'Distance', ExerciseSession: 'Exercise sessions', SleepSession: 'Sleep sessions',
  }
  if (!granted.has(recordType)) return { label: labels[recordType], count: 0, dateRange: null, unavailable: true }
  try {
    if (recordType !== 'ExerciseSession') {
      const { records, skippedDays } = await readAllResilient(recordType, range, now)
      return { label: labels[recordType], count: records.length, dateRange: dateRange(records), ...(skippedDays.length ? { skippedDays } : {}) }
    }
    const { records, skippedDays } = await readAllResilient('ExerciseSession', range, now)
    const routes = await Promise.all(records.map(exerciseRoute))
    return {
      label: labels[recordType],
      count: records.length,
      dateRange: dateRange(records),
      routePoints: routes.reduce((total, route) => total + route.length, 0),
      ...(skippedDays.length ? { skippedDays } : {}),
    }
  } catch (error) {
    console.error(`[healthConnect] probe read failed for ${recordType}:`, error)
    return { label: labels[recordType], count: 0, dateRange: null, error: error instanceof Error ? error.message : String(error) }
  }
}

/** Request the required Health Connect grants and report the real records available in the last 30 days. */
export async function probeHealthConnect(now = Date.now()): Promise<HealthConnectProbe> {
  const granted = await initializeAndRequestPermissions()
  const range = { startTime: new Date(now - INITIAL_SYNC_WINDOW_MS).toISOString(), endTime: new Date(now).toISOString() }
  const rows = await Promise.all([
    readForProbe(granted, 'Steps', range, now),
    readForProbe(granted, 'HeartRate', range, now),
    readForProbe(granted, 'Distance', range, now),
    readForProbe(granted, 'ExerciseSession', range, now),
    readForProbe(granted, 'SleepSession', range, now),
  ])
  return { granted: [...granted], rows }
}

/** Foreground, bounded, idempotent Health Connect import. The stored cursor is an ISO checkpoint. */
export async function syncHealthConnect(db: SQLiteDatabase, now = Date.now()): Promise<HealthConnectSyncResult> {
  const granted = await initializeAndRequestPermissions()
  if (granted.size === 0) throw new Error('No Health Connect read permissions were granted.')

  // Always re-read the full window: upserts are idempotent, and dedupe rules evolve —
  // a full re-read lets each sync self-heal rows imported under older logic.
  const start = now - INITIAL_SYNC_WINDOW_MS
  const range = { startTime: new Date(start).toISOString(), endTime: new Date(now).toISOString() }
  const readTyped = <T extends RecordType>(recordType: T): Promise<ResilientRead<T>> =>
    readAllResilient(recordType, range, now).catch((error: unknown) => {
      console.log(`[healthConnect] sync read failed for ${recordType}:`, error instanceof Error ? error.message : error)
      throw new Error(`${recordType}: ${error instanceof Error ? error.message : String(error)}`)
    })
  const emptyRead = <T extends RecordType>(): ResilientRead<T> => ({ records: [], skippedDays: [] })
  const [stepsR, heartRatesR, distancesR, exercisesR, sleepsR] = await Promise.all([
    granted.has('Steps') ? readTyped('Steps') : Promise.resolve(emptyRead<'Steps'>()),
    granted.has('HeartRate') ? readTyped('HeartRate') : Promise.resolve(emptyRead<'HeartRate'>()),
    granted.has('Distance') ? readTyped('Distance') : Promise.resolve(emptyRead<'Distance'>()),
    granted.has('ExerciseSession') ? readTyped('ExerciseSession') : Promise.resolve(emptyRead<'ExerciseSession'>()),
    granted.has('SleepSession') ? readTyped('SleepSession') : Promise.resolve(emptyRead<'SleepSession'>()),
  ])
  const { records: steps } = stepsR
  const { records: heartRates } = heartRatesR
  const { records: distances } = distancesR
  const { records: exercises } = exercisesR
  const { records: sleeps } = sleepsR
  const skippedDays = [...stepsR.skippedDays, ...heartRatesR.skippedDays, ...distancesR.skippedDays, ...exercisesR.skippedDays, ...sleepsR.skippedDays]

  let samples = 0
  await deleteHealthConnectStepsSince(db, start)
  for (const record of dedupeStepsByOrigin(steps)) {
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
  return { startedAt: start, completedAt: now, activities, samples, granted: [...granted], skippedDays }
}
