import type { Activity } from './health'

const ACTIVE_TRAVEL_TYPES = new Set<Activity['type']>(['run', 'walk', 'hike'])
const TEN_MINUTES_MS = 10 * 60 * 1_000

export function dedupePrecedence(source: string): number {
  if (source === 'manual') return 3
  if (source === 'gps') return 2
  if (source === 'health_connect') return 1
  return 0
}

function compatibleTypes(a: Activity['type'], b: Activity['type']): boolean {
  return a === b || (ACTIVE_TRAVEL_TYPES.has(a) && ACTIVE_TRAVEL_TYPES.has(b))
}

function isSameExternalRecord(a: Activity, b: Activity): boolean {
  return a.externalId !== null && a.source === b.source && a.externalId === b.externalId
}

function matches(candidate: Activity, existing: Activity): boolean {
  if (isSameExternalRecord(candidate, existing)) return false
  if (!compatibleTypes(candidate.type, existing.type)) return false
  if (Math.abs(candidate.startedAt - existing.startedAt) > TEN_MINUTES_MS) return false
  if (candidate.distanceM !== null && existing.distanceM !== null) {
    if (candidate.distanceM === 0) return existing.distanceM === 0
    return Math.abs(candidate.distanceM - existing.distanceM) / candidate.distanceM <= 0.15
  }
  return true
}

export function resolveDuplicateSurvivor(a: Activity, b: Activity): Activity {
  const precedenceDifference = dedupePrecedence(a.source) - dedupePrecedence(b.source)
  if (precedenceDifference !== 0) return precedenceDifference > 0 ? a : b
  return a.startedAt <= b.startedAt ? a : b
}

export function findDuplicateActivity(candidate: Activity, existing: Activity[]): Activity | null {
  const matchesForCandidate = existing.filter((activity) => matches(candidate, activity))
  if (matchesForCandidate.length === 0) return null
  return matchesForCandidate.reduce((best, activity) => resolveDuplicateSurvivor(best, activity))
}
