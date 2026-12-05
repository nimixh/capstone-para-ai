import { isRunningSessionResult } from '../../shared/runProtocol'
import { CadenceChart } from '../../src/running/cadence-chart'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { getDb } from '../../src/db/database'
import { getActivity } from '../../src/db/records'
import type { Activity } from '../../src/domain/health'
import { formatPose, type PoseEvent, type PoseName } from '../../src/domain/pose'
import type { SessionSummary } from '../../src/domain/sessionStats'
import { AnimatedTrace } from '../../src/dashboard/charts'
import { CountUp } from '../../src/dashboard/components'
import { RouteMap } from '../../src/dashboard/RouteMap'
import { formatDuration } from '../../src/dashboard/sections'
import { colors, radii } from '../../src/dashboard/theme'

type YogaSessionMeta = { outcome?: 'completed' | 'ended' | 'cancelled'; summary: SessionSummary; events?: PoseEvent[] }

function yogaSessionMeta(meta: Activity['meta']): YogaSessionMeta | null {
  if (!meta || typeof meta !== 'object') return null
  const value = meta as { outcome?: unknown; summary?: unknown; events?: unknown }
  if (!value.summary || typeof value.summary !== 'object') return null
  const summary = value.summary as Partial<SessionSummary>
  if (summary.version !== 1 || !Array.isArray(summary.holds) || !Array.isArray(summary.poses)) return null
  const outcome = value.outcome === 'completed' || value.outcome === 'ended' || value.outcome === 'cancelled' ? value.outcome : undefined
  return { outcome, summary: summary as SessionSummary, ...(Array.isArray(value.events) ? { events: value.events as PoseEvent[] } : {}) }
}

function formatPercentage(value: number | null): string {
  return value === null ? '—' : `${value}%`
}

function formatRouteDuration(totalS: number): string {
  const hours = Math.floor(totalS / 3600)
  const minutes = Math.floor((totalS % 3600) / 60)
  const seconds = totalS % 60
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

export default function ActivityDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const { width, height } = useWindowDimensions()
  const [activity, setActivity] = useState<Activity | null | undefined>(undefined)
  const [replayKey, setReplayKey] = useState(0)
  const [mapFailed, setMapFailed] = useState(false)

  useEffect(() => {
    setMapFailed(false)
    void (async () => setActivity(await getActivity(await getDb(), id ?? '')))()
  }, [id])

  if (activity === undefined) {
    return <View style={styles.loading}><ActivityIndicator color={colors.orange} /></View>
  }
  if (activity === null) {
    return (
      <SafeAreaView style={styles.screen}>
        <Header title="Not found" onBack={() => router.back()} />
        <View style={styles.loading}><Text style={styles.missingText}>This activity is no longer in the local database.</Text></View>
      </SafeAreaView>
    )
  }

  const traceWidth = width - 48
  const traceHeight = Math.min(height * 0.42, 420)
  const isYoga = activity.type === 'yoga'
  const yogaMeta = isYoga ? yogaSessionMeta(activity.meta) : null
  const runningResult = isRunningSessionResult(activity.meta?.runningSession) ? activity.meta.runningSession : null
  const dateStr = new Date(activity.startedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  const timeStr = new Date(activity.startedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  const route = activity.route

  const openMap = () => {
    const point = route?.find((item) => typeof item.lat === 'number' && typeof item.lng === 'number')
    if (typeof point?.lat !== 'number' || typeof point.lng !== 'number') {
      Alert.alert('Demo route', 'This generated route is shown on the map above but has no captured GPS starting point.')
      return
    }
    void Linking.openURL(`https://www.openstreetmap.org/?mlat=${point.lat}&mlon=${point.lng}#map=16/${point.lat}/${point.lng}`)
  }

  if (runningResult) {
    return <SafeAreaView style={styles.screen} edges={['top', 'bottom']}>
      <Header title="Rhythm run" onBack={() => router.back()} />
      <ScrollView contentContainerStyle={{ padding: 22, gap: 24 }}>
        <View style={styles.sheetTopRow}><Text style={styles.sheetDate}>{dateStr}</Text><Text style={styles.sheetTime}>{timeStr}</Text></View>
        <View style={{ alignItems: 'center', paddingVertical: 22, gap: 8 }}>
          <Text style={styles.yogaSectionTitle}>RUN IN PLACE / {runningResult.outcome.toUpperCase()}</Text>
          <Text selectable style={{ color: colors.orange, fontSize: 76, letterSpacing: -4, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{runningResult.averageCadenceSpm ?? '—'}</Text>
          <Text style={styles.statLabel}>Average estimated steps / minute</Text>
        </View>
        <View style={styles.statsRow}>
          <View style={styles.stat}><Text selectable style={styles.statValue}>{formatDuration(activity.durationS)}</Text><Text style={styles.statLabel}>Active time</Text></View>
          <View style={styles.stat}><Text selectable style={styles.statValue}>{runningResult.steps}</Text><Text style={styles.statLabel}>Estimated steps</Text></View>
          <View style={styles.stat}><Text selectable style={styles.statValue}>{runningResult.timeOnTargetPct === null ? '—' : `${runningResult.timeOnTargetPct}%`}</Text><Text style={styles.statLabel}>Time on beat</Text></View>
        </View>
        <View style={styles.yogaSection}>
          <Text style={styles.yogaSectionTitle}>YOUR RHYTHM</Text>
          <CadenceChart result={runningResult} width={Math.max(200, width - 74)} />
          <Text style={styles.poseMetrics}>Target: {runningResult.baseTargetSpm} steps/min{runningResult.build ? ' · gradual build' : ' · steady rhythm'}</Text>
          <Text style={styles.poseMetrics}>Cadence measured for {runningResult.measurementCoveragePct}% of the session. Time on beat uses measured intervals only.</Text>
        </View>
        <Text style={styles.sheetNote}>Camera-derived cadence and steps are estimates. Running in place measures rhythm; distance pace requires movement over a measured distance.</Text>
        <Pressable accessibilityRole="button" testID="start-another-run" style={[styles.ghostButton, { backgroundColor: colors.orange }]} onPress={() => router.push('/track')}><Text style={{ color: colors.bg, fontWeight: '700' }}>Start another run</Text></Pressable>
      </ScrollView>
    </SafeAreaView>
  }

  if (route) {
    const heroHeight = Math.min(Math.round(height * 0.34), 420)

    return (
      <SafeAreaView style={styles.screen} edges={['top', 'bottom']}>
        <Header title={activity.title} onBack={() => router.back()} />
        <ScrollView contentContainerStyle={styles.routeScrollContent} showsVerticalScrollIndicator={false}>
          <View style={styles.heroMapArea}>
            {!mapFailed ? (
              <RouteMap route={route} height={heroHeight} variant="hero" replayKey={replayKey} onError={() => setMapFailed(true)} />
            ) : (
              <View style={[styles.routeFallback, { height: heroHeight }]}>
                <AnimatedTrace route={route} width={width - 64} height={heroHeight} replayKey={replayKey} />
              </View>
            )}
            <View style={styles.routeStatsCard}>
              <View style={styles.sheetTopRow}>
                <Text style={styles.sheetDate}>{dateStr}</Text>
                <Text style={styles.sheetTime}>{timeStr}</Text>
              </View>
              <View style={styles.routeStatsRow}>
                <View style={styles.stat}>
                  <Text style={styles.routeStatValue}>{activity.distanceM == null ? '—' : `${(activity.distanceM / 1000).toFixed(1)} km`}</Text>
                  <Text style={styles.statLabel}>Distance</Text>
                </View>
                <View style={styles.stat}>
                  <Text style={styles.routeStatValue}>{formatRouteDuration(activity.durationS)}</Text>
                  <Text style={styles.statLabel}>Duration</Text>
                </View>
                <View style={styles.stat}>
                  <CountUp value={activity.points} style={styles.routeStatValue} />
                  <Text style={styles.statLabel}>Points</Text>
                </View>
              </View>
            </View>
          </View>

          <View style={styles.routeDetails}>
            {activity.note ? <Text style={styles.sheetNote}>{activity.note}</Text> : null}
            {yogaMeta ? (
              <View style={styles.yogaSection}>
                <View style={styles.yogaSectionHeader}>
                  <Text style={styles.yogaSectionTitle}>YOGA SESSION</Text>
                  <Text style={styles.yogaOutcome}>{yogaMeta.outcome ?? (yogaMeta.summary.completed ? 'completed' : 'ended')}</Text>
                </View>
                <Text style={styles.yogaDuration}>Session duration · {formatDuration(Math.round(yogaMeta.summary.durationMs / 1000))}</Text>
                {yogaMeta.summary.poses.map((pose) => (
                  <View key={`${pose.pose}-${pose.attempts}`} style={styles.poseRow}>
                    <Text style={styles.poseName}>{formatPose(pose.pose as PoseName)}</Text>
                    <Text style={styles.poseMetrics}>{pose.completedHolds}/{pose.attempts} holds · {formatPercentage(pose.averageMatch)} match · {formatPercentage(pose.steadiness)} steady</Text>
                    <Text style={styles.poseCorrections}>{pose.corrections} corrections</Text>
                  </View>
                ))}
                {yogaMeta.events ? <Text style={styles.poseEventCount}>{yogaMeta.events.length} pose events recorded</Text> : null}
              </View>
            ) : null}
            <View style={styles.buttonRow}>
              <Pressable accessibilityRole="button" testID="detail-map" style={styles.ghostButton} onPress={openMap}>
                <Text style={styles.ghostButtonText}>⌖ Map</Text>
              </Pressable>
              <Pressable accessibilityRole="button" testID="detail-replay" style={styles.ghostButton} onPress={() => setReplayKey((k) => k + 1)}>
                <Text style={[styles.ghostButtonText, { color: colors.orange }]}>▶ Replay</Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </SafeAreaView>
    )
  }

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'bottom']}>
      <Header title={activity.title} onBack={() => router.back()} />
      <View style={styles.traceArea}>
        {activity.route && !mapFailed ? (
          <RouteMap route={activity.route} replayKey={replayKey} onError={() => setMapFailed(true)} />
        ) : activity.route ? (
          <AnimatedTrace route={activity.route} width={traceWidth} height={traceHeight} replayKey={replayKey} />
        ) : (
          <View style={styles.yogaHero}>
            <Text style={styles.yogaHeroGlyph}>◉</Text>
            <Text style={styles.yogaHeroLabel}>{isYoga ? 'Guided practice' : 'No route recorded'}</Text>
          </View>
        )}
      </View>

      <View style={styles.sheet}>
        <View style={styles.sheetHandle} />
        <View style={styles.sheetTopRow}>
          <Text style={styles.sheetDate}>{dateStr}</Text>
          <Text style={styles.sheetTime}>{timeStr}</Text>
        </View>
        {activity.note ? <Text style={styles.sheetNote}>{activity.note}</Text> : null}
        <View style={styles.statsRow}>
          {activity.distanceM != null ? (
            <View style={styles.stat}>
              <Text style={styles.statValue}>{(activity.distanceM / 1000).toFixed(1)}<Text style={styles.statSuffix}> km</Text></Text>
              <Text style={styles.statLabel}>Distance</Text>
            </View>
          ) : null}
          <View style={styles.stat}>
            <Text style={styles.statValue}>{formatDuration(activity.durationS)}</Text>
            <Text style={styles.statLabel}>Duration</Text>
          </View>
          <View style={styles.stat}>
            <CountUp value={activity.points} style={styles.statValue} />
            <Text style={styles.statLabel}>Points</Text>
          </View>
        </View>
        {yogaMeta ? (
          <View style={styles.yogaSection}>
            <View style={styles.yogaSectionHeader}>
              <Text style={styles.yogaSectionTitle}>YOGA SESSION</Text>
              <Text style={styles.yogaOutcome}>{yogaMeta.outcome ?? (yogaMeta.summary.completed ? 'completed' : 'ended')}</Text>
            </View>
            <Text style={styles.yogaDuration}>Session duration · {formatDuration(Math.round(yogaMeta.summary.durationMs / 1000))}</Text>
            {yogaMeta.summary.poses.map((pose) => (
              <View key={`${pose.pose}-${pose.attempts}`} style={styles.poseRow}>
                <Text style={styles.poseName}>{formatPose(pose.pose as PoseName)}</Text>
                <Text style={styles.poseMetrics}>{pose.completedHolds}/{pose.attempts} holds · {formatPercentage(pose.averageMatch)} match · {formatPercentage(pose.steadiness)} steady</Text>
                <Text style={styles.poseCorrections}>{pose.corrections} corrections</Text>
              </View>
            ))}
            {yogaMeta.events ? <Text style={styles.poseEventCount}>{yogaMeta.events.length} pose events recorded</Text> : null}
          </View>
        ) : null}
        <View style={styles.buttonRow}>
          <Pressable accessibilityRole="button" testID="detail-map" style={styles.ghostButton} onPress={openMap}>
            <Text style={styles.ghostButtonText}>⌖ Map</Text>
          </Pressable>
          <Pressable accessibilityRole="button" testID="detail-replay" style={styles.ghostButton} onPress={() => setReplayKey((k) => k + 1)}>
            <Text style={[styles.ghostButtonText, { color: colors.orange }]}>▶ Replay</Text>
          </Pressable>
        </View>
      </View>
    </SafeAreaView>
  )
}

function Header({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <View style={styles.header}>
      <Pressable accessibilityRole="button" testID="detail-back" onPress={onBack} style={styles.headerButton}>
        <Text style={styles.headerButtonText}>‹</Text>
      </Pressable>
      <Text style={styles.headerTitle} numberOfLines={1}>{title}</Text>
      <View style={[styles.headerButton, styles.headerButtonGhost]} />
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
  missingText: { color: colors.textDim, fontSize: 14 },
  header: { height: 60, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14 },
  headerButton: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
  headerButtonGhost: { backgroundColor: 'transparent' },
  headerButtonText: { color: colors.text, fontSize: 24, marginTop: -3 },
  headerTitle: { flex: 1, textAlign: 'center', color: colors.text, fontSize: 17, fontWeight: '700' },
  traceArea: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  routeScrollContent: { paddingBottom: 22 },
  heroMapArea: { width: '100%' },
  routeFallback: { width: '100%', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
  routeStatsCard: {
    marginHorizontal: 16,
    marginTop: -28,
    padding: 18,
    backgroundColor: colors.card,
    borderRadius: radii.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    elevation: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.32,
    shadowRadius: 16,
  },
  routeStatsRow: { flexDirection: 'row', justifyContent: 'space-around', marginTop: 16, paddingTop: 16, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  routeStatValue: { color: colors.text, fontSize: 21, fontWeight: '700' },
  routeDetails: { paddingHorizontal: 22, paddingTop: 20 },
  yogaHero: { alignItems: 'center' },
  yogaHeroGlyph: { fontSize: 72, color: colors.lime },
  yogaHeroLabel: { marginTop: 14, color: colors.textDim, fontSize: 14 },
  sheet: { backgroundColor: colors.card, borderTopLeftRadius: 26, borderTopRightRadius: 26, paddingHorizontal: 22, paddingBottom: 22, paddingTop: 10 },
  sheetHandle: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: colors.border, marginBottom: 14 },
  sheetTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  sheetDate: { color: colors.text, fontSize: 20, fontWeight: '700' },
  sheetTime: { color: colors.textFaint, fontSize: 13 },
  sheetNote: { marginTop: 6, color: '#b5b5bd', fontSize: 14, fontStyle: 'italic' },
  statsRow: { flexDirection: 'row', justifyContent: 'space-around', marginTop: 20, paddingTop: 18, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  stat: { alignItems: 'center' },
  statValue: { color: colors.text, fontSize: 24, fontWeight: '600' },
  statSuffix: { fontSize: 14, color: colors.textDim },
  statLabel: { marginTop: 4, color: colors.textDim, fontSize: 12 },
  yogaSection: { marginTop: 20, padding: 14, backgroundColor: colors.cardAlt, borderRadius: radii.button, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, gap: 10 },
  yogaSectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  yogaSectionTitle: { color: colors.orange, fontSize: 10, fontWeight: '900', letterSpacing: 1.2 },
  yogaOutcome: { color: colors.textDim, fontSize: 11, fontWeight: '700', textTransform: 'uppercase' },
  yogaDuration: { color: colors.textDim, fontSize: 12 },
  poseRow: { paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  poseName: { color: colors.text, fontSize: 14, fontWeight: '700' },
  poseMetrics: { marginTop: 3, color: colors.textDim, fontSize: 12, lineHeight: 18 },
  poseCorrections: { marginTop: 2, color: colors.orange, fontSize: 11, fontWeight: '700' },
  poseEventCount: { color: colors.textFaint, fontSize: 11, fontWeight: '600' },
  buttonRow: { flexDirection: 'row', gap: 12, marginTop: 22 },
  ghostButton: { flex: 1, backgroundColor: colors.cardAlt, borderRadius: radii.button, paddingVertical: 15, alignItems: 'center' },
  ghostButtonText: { color: colors.text, fontSize: 15, fontWeight: '700' },
})
