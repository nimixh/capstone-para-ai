import { isRunningSessionResult, type RunningSessionResult } from '../../shared/runProtocol'
import type { SQLiteDatabase } from 'expo-sqlite'
import { resultToActivityMeta, type SessionResult } from '../../shared/sessionProtocol'
import type { Activity, Insight, MetricSample, NutritionEntry, RoutePoint, SeedData } from '../domain/health'
import { DAY_MS, dailySeries, localDateISO, nutritionTotalForDay, sleepFromActivities, startOfDay } from '../domain/health'
import { findDuplicateActivity, resolveDuplicateSurvivor } from '../domain/dedupe'

type ActivityRow = {
  id: string; type: string; title: string; started_at: number; duration_s: number
  distance_m: number | null; calories: number; points: number; note: string | null
  route_json: string | null; source: string; meta_json: string | null
  external_id: string | null; duplicate_of: string | null
}

function toActivity(row: ActivityRow): Activity {
  return {
    id: row.id,
    type: row.type as Activity['type'],
    title: row.title,
    startedAt: row.started_at,
    durationS: row.duration_s,
    distanceM: row.distance_m,
    calories: row.calories,
    points: row.points,
    note: row.note,
    route: row.route_json ? (JSON.parse(row.route_json) as RoutePoint[]) : null,
    source: row.source as Activity['source'],
    meta: row.meta_json ? (JSON.parse(row.meta_json) as Record<string, unknown>) : null,
    externalId: row.external_id,
    duplicateOf: row.duplicate_of,
  }
}

export type DashboardData = {
  activities: Activity[]
  samples: MetricSample[]
  nutrition: NutritionEntry[]
  insights: Insight[]
  goals: Record<string, number>
}

type MetricSampleRow = Omit<MetricSample, 'meta'> & { metaJson: string | null }
type NutritionRow = Omit<NutritionEntry, 'items' | 'meta'> & { items_json: string | null; metaJson: string | null }

const NUTRITION_SELECT = 'SELECT id, occurred_at AS occurredAt, name, restaurant, platform, calories, protein_g AS proteinG, carbs_g AS carbsG, fat_g AS fatG, confidence, source, status, external_id AS externalId, meta_json AS metaJson, items_json FROM nutrition_entries'

function toMetricSample(row: MetricSampleRow): MetricSample {
  const { metaJson, ...sample } = row
  return {
    ...sample,
    meta: metaJson ? (JSON.parse(metaJson) as Record<string, unknown>) : null,
  }
}

function toNutrition(row: NutritionRow): NutritionEntry {
  let items: NutritionEntry['items'] = []
  if (row.items_json) {
    try {
      const parsed: unknown = JSON.parse(row.items_json)
      if (Array.isArray(parsed)) items = parsed.filter((i): i is NutritionEntry['items'][number] => typeof i === 'object' && i !== null && typeof (i as { name?: unknown }).name === 'string')
    } catch { /* corrupted row falls back to no items */ }
  }
  const { items_json: _itemsJson, metaJson, ...entry } = row
  return {
    ...entry,
    items,
    meta: metaJson ? (JSON.parse(metaJson) as Record<string, unknown>) : null,
  }
}

/** Everything the dashboard needs for the trailing `days`-day window. */
export async function loadDashboard(db: SQLiteDatabase, now: number, days = 14): Promise<DashboardData> {
  const since = now - days * DAY_MS
  const [activityRows, sampleRows, nutritionRows, insights, goals] = await Promise.all([
    db.getAllAsync<ActivityRow>('SELECT * FROM activities WHERE started_at >= ? ORDER BY started_at DESC', since),
    db.getAllAsync<MetricSampleRow>('SELECT id, type, value, unit, recorded_at AS recordedAt, source, external_id AS externalId, meta_json AS metaJson FROM metric_samples WHERE recorded_at >= ?', since),
    db.getAllAsync<NutritionRow>(`${NUTRITION_SELECT} WHERE occurred_at >= ? ORDER BY occurred_at DESC`, since),
    db.getAllAsync<Insight>('SELECT id, created_at AS createdAt, category, title, body FROM insights WHERE dismissed = 0 ORDER BY created_at DESC'),
    getUserGoals(db),
  ])
  return { activities: activityRows.map(toActivity), samples: sampleRows.map(toMetricSample), nutrition: nutritionRows.map(toNutrition), insights, goals }
}

export async function getActivity(db: SQLiteDatabase, id: string): Promise<Activity | null> {
  const row = await db.getFirstAsync<ActivityRow>('SELECT * FROM activities WHERE id = ?', id)
  return row ? toActivity(row) : null
}

export async function getNutritionEntry(db: SQLiteDatabase, id: string): Promise<NutritionEntry | null> {
  const row = await db.getFirstAsync<NutritionRow>(`${NUTRITION_SELECT} WHERE id = ?`, id)
  return row ? toNutrition(row) : null
}

export async function listNutritionEntries(db: SQLiteDatabase, days = 14, now = Date.now()): Promise<NutritionEntry[]> {
  const rows = await db.getAllAsync<NutritionRow>(`${NUTRITION_SELECT} WHERE occurred_at >= ? ORDER BY occurred_at DESC`, now - days * DAY_MS)
  return rows.map(toNutrition)
}

export async function listActivities(db: SQLiteDatabase, days = 14, type?: Activity['type'], now = Date.now()): Promise<Activity[]> {
  const since = now - days * DAY_MS
  const rows = type
    ? await db.getAllAsync<ActivityRow>('SELECT * FROM activities WHERE started_at >= ? AND type = ? ORDER BY started_at DESC', since, type)
    : await db.getAllAsync<ActivityRow>('SELECT * FROM activities WHERE started_at >= ? ORDER BY started_at DESC', since)
  return rows.map(toActivity)
}

export async function listYogaSessions(db: SQLiteDatabase, days = 14, now = Date.now()): Promise<Activity[]> {
  return listActivities(db, days, 'yoga', now)
}

export async function getWellbeingTrend(db: SQLiteDatabase, metric: MetricSample['type'], days = 14, now = Date.now()): Promise<MetricSample[]> {
  const rows = await db.getAllAsync<MetricSampleRow>(
    'SELECT id, type, value, unit, recorded_at AS recordedAt, source, external_id AS externalId, meta_json AS metaJson FROM metric_samples WHERE type = ? AND recorded_at >= ? ORDER BY recorded_at ASC',
    metric, now - days * DAY_MS,
  )
  return rows.map(toMetricSample)
}

export type DailySummary = {
  dateISO: string
  moveKcal: number
  steps: number
  sleepMinutes: number
  mealsKcal: number
}

export async function getDailySummary(db: SQLiteDatabase, dateISO?: string): Promise<DailySummary> {
  const date = dateISO ? new Date(`${dateISO}T12:00:00`) : new Date()
  const dayStart = startOfDay(date.getTime())
  const [samples, activities, nutrition] = await Promise.all([
    db.getAllAsync<MetricSampleRow>('SELECT id, type, value, unit, recorded_at AS recordedAt, source, external_id AS externalId, meta_json AS metaJson FROM metric_samples WHERE recorded_at >= ? AND recorded_at < ?', dayStart, dayStart + DAY_MS),
    db.getAllAsync<ActivityRow>('SELECT * FROM activities WHERE started_at < ? AND started_at + duration_s * 1000 >= ?', dayStart + DAY_MS, dayStart),
    db.getAllAsync<NutritionRow>(`${NUTRITION_SELECT} WHERE occurred_at >= ? AND occurred_at < ?`, dayStart, dayStart + DAY_MS),
  ])
  const sampleValues = samples.map(toMetricSample)
  const day = [dayStart]
  return {
    dateISO: localDateISO(dayStart),
    moveKcal: dailySeries(sampleValues, 'active_energy', day)[0]?.value ?? 0,
    steps: dailySeries(sampleValues, 'steps', day)[0]?.value ?? 0,
    sleepMinutes: sleepFromActivities(activities.map(toActivity), day)[0]?.value ?? 0,
    mealsKcal: nutritionTotalForDay(nutrition.map(toNutrition), dayStart),
  }
}

export type NutritionPatch = {
  name: string
  restaurant: string | null
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
}

/** User-corrected values win over the imported estimate, so confidence becomes 1. */
export async function updateNutritionEntry(db: SQLiteDatabase, id: string, patch: NutritionPatch): Promise<void> {
  await db.runAsync(
    "UPDATE nutrition_entries SET name = ?, restaurant = ?, calories = ?, protein_g = ?, carbs_g = ?, fat_g = ?, confidence = 1, source = ?, status = 'confirmed' WHERE id = ?",
    patch.name, patch.restaurant, patch.calories, patch.proteinG, patch.carbsG, patch.fatG, 'manual', id,
  )
}

export async function deleteNutritionEntry(db: SQLiteDatabase, id: string): Promise<void> {
  await db.runAsync('DELETE FROM nutrition_entries WHERE id = ?', id)
}

export type NewNutritionEntry = Omit<NutritionEntry, 'id' | 'occurredAt' | 'externalId'> & { id?: string; occurredAt?: number }

export async function insertNutritionEntry(db: SQLiteDatabase, entry: NewNutritionEntry): Promise<NutritionEntry> {
  const nutrition: NutritionEntry = {
    ...entry,
    id: entry.id ?? recordId('meal'),
    occurredAt: entry.occurredAt ?? Date.now(),
    externalId: null,
  }
  await db.runAsync(
    'INSERT INTO nutrition_entries (id, occurred_at, name, restaurant, platform, calories, protein_g, carbs_g, fat_g, confidence, source, items_json, external_id, meta_json, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    nutrition.id, nutrition.occurredAt, nutrition.name, nutrition.restaurant, nutrition.platform, nutrition.calories, nutrition.proteinG, nutrition.carbsG, nutrition.fatG,
    nutrition.confidence, nutrition.source, JSON.stringify(nutrition.items), nutrition.externalId, nutrition.meta ? JSON.stringify(nutrition.meta) : null, nutrition.status,
  )
  return nutrition
}

/** Idempotent Gmail import: the unique (source, external_id) index makes re-syncing a no-op for known messages. */
export async function insertGmailNutritionEntry(db: SQLiteDatabase, entry: Omit<NutritionEntry, 'id'> & { id?: string }): Promise<NutritionEntry | null> {
  const nutrition: NutritionEntry = { ...entry, id: entry.id ?? recordId('meal') }
  const outcome = await db.runAsync(
    'INSERT OR IGNORE INTO nutrition_entries (id, occurred_at, name, restaurant, platform, calories, protein_g, carbs_g, fat_g, confidence, source, items_json, external_id, meta_json, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    nutrition.id, nutrition.occurredAt, nutrition.name, nutrition.restaurant, nutrition.platform ?? null, nutrition.calories, nutrition.proteinG, nutrition.carbsG, nutrition.fatG,
    nutrition.confidence, nutrition.source, JSON.stringify(nutrition.items), nutrition.externalId ?? null, nutrition.meta ? JSON.stringify(nutrition.meta) : null, nutrition.status,
  )
  return outcome.changes > 0 ? nutrition : null
}

/** Demo cleanup: generated meal fixtures never belong next to real imports. */
export async function deleteSeedNutrition(db: SQLiteDatabase): Promise<void> {
  await db.runAsync("DELETE FROM nutrition_entries WHERE source = 'seed'")
}

export async function confirmPendingNutritionEntry(db: SQLiteDatabase, id: string, patch?: Partial<NutritionPatch>): Promise<NutritionEntry | null> {
  const current = await getNutritionEntry(db, id)
  if (!current) return null
  if (patch && Object.keys(patch).length > 0) {
    await updateNutritionEntry(db, id, {
      name: patch.name ?? current.name,
      restaurant: patch.restaurant === undefined ? current.restaurant : patch.restaurant,
      calories: patch.calories ?? current.calories,
      proteinG: patch.proteinG ?? current.proteinG,
      carbsG: patch.carbsG ?? current.carbsG,
      fatG: patch.fatG ?? current.fatG,
    })
  } else {
    await db.runAsync("UPDATE nutrition_entries SET status = 'confirmed' WHERE id = ?", id)
  }
  return getNutritionEntry(db, id)
}

export async function insertActivity(db: SQLiteDatabase, activity: Activity): Promise<void> {
  await db.runAsync(
    'INSERT OR REPLACE INTO activities (id, type, title, started_at, duration_s, distance_m, calories, points, note, route_json, source, meta_json, external_id, duplicate_of) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    activity.id, activity.type, activity.title, activity.startedAt, activity.durationS,
    activity.distanceM, activity.calories, activity.points, activity.note,
    activity.route ? JSON.stringify(activity.route) : null, activity.source,
    activity.meta ? JSON.stringify(activity.meta) : null,
    activity.externalId, activity.duplicateOf,
  )
}

type HealthConnectMetric = Omit<MetricSample, 'id'> & { source: 'health_connect'; externalId: string }
type HealthConnectActivity = Omit<Activity, 'id' | 'duplicateOf'> & { source: 'health_connect'; externalId: string }

/** Upsert a Health Connect sample by its stable native record identifier. */
export async function upsertHealthConnectMetric(db: SQLiteDatabase, sample: HealthConnectMetric): Promise<void> {
  const existing = await db.getFirstAsync<{ id: string }>(
    'SELECT id FROM metric_samples WHERE source = ? AND external_id = ?',
    sample.source, sample.externalId,
  )
  if (existing) {
    await db.runAsync(
      'UPDATE metric_samples SET type = ?, value = ?, unit = ?, recorded_at = ?, meta_json = ? WHERE id = ?',
      sample.type, sample.value, sample.unit, sample.recordedAt, sample.meta ? JSON.stringify(sample.meta) : null, existing.id,
    )
    return
  }
  await db.runAsync(
    'INSERT INTO metric_samples (id, type, value, unit, recorded_at, source, external_id, meta_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    recordId('metric'), sample.type, sample.value, sample.unit, sample.recordedAt, sample.source, sample.externalId, sample.meta ? JSON.stringify(sample.meta) : null,
  )
}

/** Upsert an imported activity and mark overlapping lower-priority activities as duplicates. */
export async function upsertHealthConnectActivity(db: SQLiteDatabase, activity: HealthConnectActivity): Promise<void> {
  const existing = await db.getFirstAsync<ActivityRow>(
    'SELECT * FROM activities WHERE source = ? AND external_id = ?',
    activity.source, activity.externalId,
  )
  const candidate: Activity = {
    ...activity,
    id: existing?.id ?? recordId('activity'),
    duplicateOf: existing?.duplicate_of ?? null,
  }

  if (!existing) {
    const overlapRows = await db.getAllAsync<ActivityRow>(
      'SELECT * FROM activities WHERE started_at BETWEEN ? AND ?',
      candidate.startedAt - 10 * 60 * 1_000,
      candidate.startedAt + 10 * 60 * 1_000,
    )
    const duplicate = findDuplicateActivity(candidate, overlapRows.map(toActivity))
    if (duplicate) {
      const survivor = resolveDuplicateSurvivor(candidate, duplicate)
      if (survivor.id === candidate.id) {
        await db.runAsync('UPDATE activities SET duplicate_of = ? WHERE id = ?', candidate.id, duplicate.id)
      } else {
        candidate.duplicateOf = duplicate.id
      }
    }
  }
  await insertActivity(db, candidate)
}

export async function insertManualActivity(db: SQLiteDatabase, activity: Omit<Activity, 'id' | 'source' | 'externalId' | 'duplicateOf'> & { id?: string }): Promise<Activity> {
  const record: Activity = { ...activity, id: activity.id ?? recordId('activity'), source: 'manual', externalId: null, duplicateOf: null }
  await insertActivity(db, record)
  return record
}

/** Persist a finished yoga webview session as a dashboard activity. */
export async function insertSessionResult(db: SQLiteDatabase, result: SessionResult): Promise<void> {
  await insertActivity(db, {
    id: `yoga-${result.id}`,
    type: 'yoga',
    title: result.moduleTitle,
    startedAt: new Date(result.startedAt).getTime(),
    durationS: Math.round(result.durationMs / 1000),
    distanceM: null,
    calories: Math.round((result.durationMs / 60_000) * 3.2),
    points: Math.round(result.durationMs / 60_000) * 4,
    note: null,
    route: null,
    source: 'yoga-webview',
    meta: resultToActivityMeta(result),
    externalId: null,
    duplicateOf: null,
  })
}

/** Save rhythm observations without inventing distance or energy expenditure. */
export async function insertRunningSessionResult(db: SQLiteDatabase, result: RunningSessionResult): Promise<void> {
  if (!isRunningSessionResult(result)) throw new Error('Invalid running session result.')
  await insertActivity(db, {
    id: `run-${result.id}`, type: 'run', title: 'Rhythm run', startedAt: Date.parse(result.startedAt),
    durationS: Math.round(result.durationMs / 1000), distanceM: null, calories: 0,
    points: result.steps > 0 ? Math.round(result.durationMs / 60_000) * 4 : 0,
    note: 'Camera-guided running in place. Cadence and steps are estimates.',
    route: null, source: 'camera', meta: { runningSession: result }, externalId: null, duplicateOf: null,
  })
}

export async function insertSeedData(db: SQLiteDatabase, data: SeedData): Promise<void> {
  await db.withExclusiveTransactionAsync(async () => {
    for (const a of data.activities) await insertActivity(db, a)
    for (const s of data.samples) {
      await db.runAsync(
        'INSERT OR REPLACE INTO metric_samples (id, type, value, unit, recorded_at, source, external_id, meta_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        s.id, s.type, s.value, s.unit, s.recordedAt, s.source, s.externalId, s.meta ? JSON.stringify(s.meta) : null,
      )
    }
    for (const n of data.nutrition) {
      await db.runAsync(
        'INSERT OR REPLACE INTO nutrition_entries (id, occurred_at, name, restaurant, platform, calories, protein_g, carbs_g, fat_g, confidence, source, items_json, external_id, meta_json, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        n.id, n.occurredAt, n.name, n.restaurant, n.platform, n.calories, n.proteinG, n.carbsG, n.fatG, n.confidence, n.source, JSON.stringify(n.items), n.externalId, n.meta ? JSON.stringify(n.meta) : null, n.status,
      )
    }
    for (const i of data.insights) {
      await db.runAsync('INSERT OR REPLACE INTO insights (id, created_at, category, title, body, dismissed) VALUES (?, ?, ?, ?, ?, 0)', i.id, i.createdAt, i.category, i.title, i.body)
    }
  })
}

/** Fill only empty product areas so a failed integration never leaves the demo blank. */
export async function ensureSeedData(db: SQLiteDatabase, data: SeedData): Promise<boolean> {
  const [activityTypes, sampleTypes, nutritionCount, seedNutritionCount, insightCount] = await Promise.all([
    db.getAllAsync<{ type: string }>("SELECT DISTINCT type FROM activities WHERE source = 'seed'"),
    db.getAllAsync<{ type: string }>("SELECT DISTINCT type FROM metric_samples WHERE source = 'seed'"),
    db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM nutrition_entries'),
    db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM nutrition_entries WHERE source = 'seed'"),
    db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM insights'),
  ])
  const existingActivityTypes = new Set(activityTypes.map((row) => row.type))
  const existingSampleTypes = new Set(sampleTypes.map((row) => row.type))
  const missingActivities = data.activities.filter((activity) => !existingActivityTypes.has(activity.type))
  const missingSamples = data.samples.filter((sample) => !existingSampleTypes.has(sample.type))
  const missingNutrition = (nutritionCount?.n ?? 0) === 0
  const hasSeedNutrition = (seedNutritionCount?.n ?? 0) > 0
  const missingInsights = (insightCount?.n ?? 0) === 0
  if (missingActivities.length === 0 && missingSamples.length === 0 && !missingNutrition && !hasSeedNutrition && !missingInsights) return false

  await insertSeedData(db, {
    activities: missingActivities,
    samples: missingSamples,
    nutrition: missingNutrition || hasSeedNutrition ? data.nutrition : [],
    insights: missingInsights ? data.insights : [],
  })
  return true
}

export async function hasAnyData(db: SQLiteDatabase): Promise<boolean> {
  const row = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM metric_samples')
  return (row?.n ?? 0) > 0
}

export async function clearAllData(db: SQLiteDatabase): Promise<void> {
  await db.execAsync('DELETE FROM activities; DELETE FROM metric_samples; DELETE FROM nutrition_entries; DELETE FROM insights; DELETE FROM sync_state;')
}

/** Remove only demo records, preserving entries imported or created by the user. */
export async function clearSeedData(db: SQLiteDatabase): Promise<void> {
  // Insights predate source tracking and are currently generated only by the seed fixture.
  await db.execAsync("DELETE FROM activities WHERE source = 'seed'; DELETE FROM metric_samples WHERE source = 'seed'; DELETE FROM nutrition_entries WHERE source = 'seed'; DELETE FROM insights;")
}

export async function getUserGoals(db: SQLiteDatabase): Promise<Record<string, number>> {
  const rows = await db.getAllAsync<{ key: string; value: number }>('SELECT key, value FROM user_goals')
  return Object.fromEntries(rows.map((row) => [row.key, row.value]))
}

export async function listInsights(db: SQLiteDatabase): Promise<Insight[]> {
  return db.getAllAsync<Insight>('SELECT id, created_at AS createdAt, category, title, body FROM insights WHERE dismissed = 0 ORDER BY created_at DESC')
}

export async function dismissInsight(db: SQLiteDatabase, id: string): Promise<void> {
  await db.runAsync('UPDATE insights SET dismissed = 1 WHERE id = ?', id)
}

export async function setUserGoal(db: SQLiteDatabase, key: string, value: number): Promise<void> {
  await db.runAsync('INSERT OR REPLACE INTO user_goals (key, value) VALUES (?, ?)', key, value)
}

export async function getSyncCursor(db: SQLiteDatabase, source: string): Promise<{ cursor: string | null; updatedAt: number } | null> {
  return db.getFirstAsync<{ cursor: string | null; updatedAt: number }>('SELECT cursor, updated_at AS updatedAt FROM sync_state WHERE source = ?', source)
}

export async function setSyncCursor(db: SQLiteDatabase, source: string, cursor: string | null): Promise<void> {
  await db.runAsync('INSERT OR REPLACE INTO sync_state (source, cursor, updated_at) VALUES (?, ?, ?)', source, cursor, Date.now())
}

/**
 * Delete health_connect step samples recorded since `sinceMs`. Sync reads a full window and
 * re-imports deduped winners, so prior rows in the window are cleared first (delete-then-insert).
 */
export async function deleteHealthConnectStepsSince(db: SQLiteDatabase, sinceMs: number): Promise<number> {
  const result = await db.runAsync(
    `DELETE FROM metric_samples WHERE source = 'health_connect' AND type = 'steps' AND recorded_at >= ?`,
    sinceMs,
  )
  return result.changes
}

export type SourceSyncStatus = { lastSyncAt: number | null; activityRows: number; sampleRows: number }

export async function getSourceSyncStatus(db: SQLiteDatabase, source: string): Promise<SourceSyncStatus> {
  const [cursor, activities, samples] = await Promise.all([
    getSyncCursor(db, source),
    db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM activities WHERE source = ?', source),
    db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM metric_samples WHERE source = ?', source),
  ])
  return { lastSyncAt: cursor?.updatedAt ?? null, activityRows: activities?.n ?? 0, sampleRows: samples?.n ?? 0 }
}

export async function listPendingNutrition(db: SQLiteDatabase): Promise<NutritionEntry[]> {
  const rows = await db.getAllAsync<NutritionRow>(`${NUTRITION_SELECT} WHERE status = 'pending' ORDER BY occurred_at DESC`)
  return rows.map(toNutrition)
}

export type StoredChatMessage = { id: string; role: 'system' | 'user' | 'assistant'; parts: unknown[] }
export type Conversation = { id: string; createdAt: number; title: string | null }
type ChatMessageRow = { id: string; role: StoredChatMessage['role']; parts_json: string }

export async function createConversation(db: SQLiteDatabase, id = recordId('chat')): Promise<Conversation> {
  const createdAt = Date.now()
  await db.runAsync('INSERT INTO conversations (id, created_at, title) VALUES (?, ?, NULL)', id, createdAt)
  return { id, createdAt, title: null }
}

export async function listConversations(db: SQLiteDatabase): Promise<Conversation[]> {
  return db.getAllAsync<Conversation>('SELECT id, created_at AS createdAt, title FROM conversations ORDER BY created_at DESC')
}

export async function loadConversationMessages(db: SQLiteDatabase, conversationId: string): Promise<StoredChatMessage[]> {
  const rows = await db.getAllAsync<ChatMessageRow>('SELECT id, role, parts_json FROM chat_messages WHERE conversation_id = ? ORDER BY created_at ASC', conversationId)
  return rows.flatMap((row) => {
    try {
      const parts: unknown = JSON.parse(row.parts_json)
      return Array.isArray(parts) ? [{ id: row.id, role: row.role, parts }] : []
    } catch {
      return []
    }
  })
}

/** Meal-photo data URLs must never be written to SQLite; keep only durable part types. */
function partsForStorage(parts: unknown[]): unknown[] {
  return parts.filter((part) => {
    if (typeof part !== 'object' || part === null) return true
    const candidate = part as { type?: unknown; url?: unknown }
    return !(candidate.type === 'file' && typeof candidate.url === 'string' && candidate.url.startsWith('data:'))
  })
}

export async function replaceConversationMessages(db: SQLiteDatabase, conversationId: string, messages: StoredChatMessage[]): Promise<void> {
  await db.withExclusiveTransactionAsync(async () => {
    await db.runAsync('DELETE FROM chat_messages WHERE conversation_id = ?', conversationId)
    for (const [index, message] of messages.entries()) {
      await db.runAsync(
        'INSERT INTO chat_messages (id, conversation_id, created_at, role, parts_json) VALUES (?, ?, ?, ?, ?)',
        message.id, conversationId, Date.now() + index, message.role, JSON.stringify(partsForStorage(message.parts)),
      )
    }
    const firstUserText = messages.find((message) => message.role === 'user')?.parts.find((part) => typeof part === 'object' && part !== null && (part as { type?: unknown }).type === 'text') as { text?: unknown } | undefined
    const title = typeof firstUserText?.text === 'string' ? firstUserText.text.trim().slice(0, 48) || null : null
    if (title) await db.runAsync('UPDATE conversations SET title = ? WHERE id = ? AND title IS NULL', title, conversationId)
  })
}

function recordId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/** One-time import of AsyncStorage session history into the database. Returns imported ids. */
export async function importLegacySessions(db: SQLiteDatabase, results: SessionResult[]): Promise<number> {
  let imported = 0
  for (const result of results) {
    const existing = await db.getFirstAsync<{ id: string }>('SELECT id FROM activities WHERE id = ?', `yoga-${result.id}`)
    if (!existing) {
      await insertSessionResult(db, result)
      imported += 1
    }
  }
  return imported
}
