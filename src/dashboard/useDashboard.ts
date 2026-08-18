import AsyncStorage from '@react-native-async-storage/async-storage'
import { useCallback, useState } from 'react'
import { SESSION_HISTORY_KEY as SESSION_RESULT_HISTORY_KEY, parseDashboardHistory, type SessionResult } from '../../shared/sessionProtocol'
import { getDb } from '../db/database'
import { clearAllData, clearSeedData, hasAnyData, importLegacySessions, insertSeedData, loadDashboard, type DashboardData } from '../db/records'
import { generateSeedData } from '../domain/health'
import { SESSION_HISTORY_KEY as SESSION_SUMMARY_HISTORY_KEY, parseSessionHistory, type SessionSummary } from '../domain/sessionStats'

const LEGACY_IMPORT_KEY = 'capstone-legacy-import-v2'
export const DASHBOARD_DAYS = 14

function legacySummaryToResult(summary: SessionSummary): SessionResult {
  const completedAtMs = new Date(summary.completedAt).getTime()
  const startedAtMs = Number.isFinite(completedAtMs) ? Math.max(0, completedAtMs - summary.durationMs) : Date.now()
  const lastHold = summary.holds[summary.holds.length - 1]
  return {
    version: 1,
    id: summary.id,
    moduleId: 'legacy-yoga-coach-v1',
    moduleTitle: 'Guided practice',
    startedAt: new Date(startedAtMs).toISOString(),
    completedAt: summary.completedAt,
    durationMs: summary.durationMs,
    outcome: summary.completed ? 'completed' : 'ended',
    progress: {
      round: lastHold?.round ?? 1,
      step: (lastHold?.step ?? 0) + 1,
      totalRounds: Math.max(1, ...summary.holds.map((hold) => hold.round)),
      totalSteps: Math.max(1, ...summary.holds.map((hold) => hold.step + 1)),
    },
    analysis: {
      eventCount: 0,
      completedHolds: summary.poses.reduce((total, pose) => total + pose.completedHolds, 0),
      interruptions: summary.holds.reduce((total, hold) => total + hold.interruptions, 0),
    },
    summary,
  }
}

export function useDashboard() {
  const [data, setData] = useState<DashboardData | null>(null)

  const reload = useCallback(async () => {
    const db = await getDb()
    const imported = await AsyncStorage.getItem(LEGACY_IMPORT_KEY)
    if (!imported) {
      const [legacyResults, legacySummaries] = await Promise.all([
        AsyncStorage.getItem(SESSION_RESULT_HISTORY_KEY).then(parseDashboardHistory),
        AsyncStorage.getItem(SESSION_SUMMARY_HISTORY_KEY).then(parseSessionHistory),
      ])
      await importLegacySessions(db, [...legacyResults, ...legacySummaries.map(legacySummaryToResult)])
      await AsyncStorage.setItem(LEGACY_IMPORT_KEY, '1')
    }
    if (!(await hasAnyData(db))) await insertSeedData(db, generateSeedData(Date.now()))
    setData(await loadDashboard(db, Date.now(), DASHBOARD_DAYS))
  }, [])

  const reseed = useCallback(async () => {
    const db = await getDb()
    await clearSeedData(db)
    await insertSeedData(db, generateSeedData(Date.now()))
    setData(await loadDashboard(db, Date.now(), DASHBOARD_DAYS))
  }, [])

  const clear = useCallback(async () => {
    const db = await getDb()
    await clearAllData(db)
    setData(await loadDashboard(db, Date.now(), DASHBOARD_DAYS))
  }, [])

  return { data, reload, reseed, clear }
}
