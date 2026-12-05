import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { AnimatedCard, CountUp, SectionTitle } from '../../src/dashboard/components'
import { LoadingScreen, ScreenShell } from '../../src/dashboard/screen'
import { TraceCard, YogaRow, formatDuration } from '../../src/dashboard/sections'
import { colors } from '../../src/dashboard/theme'
import { useDashboard } from '../../src/dashboard/useDashboard'

export default function ExerciseScreen() {
  const { data, reload } = useDashboard()
  const router = useRouter()

  useFocusEffect(useCallback(() => { void reload() }, [reload]))

  if (!data) return <LoadingScreen />

  const movement = data.activities.filter((a) => a.type === 'walk' || a.type === 'run' || a.type === 'hike')
  const yoga = data.activities.filter((a) => a.type === 'yoga')
  const workouts = data.activities.filter((a) => a.type === 'exercise')
  const totalKm = movement.reduce((s, a) => s + (a.distanceM ?? 0), 0) / 1000
  const activeSessions = [...movement, ...yoga, ...workouts]
  const totalS = activeSessions.reduce((s, a) => s + a.durationS, 0)
  const totalPts = activeSessions.reduce((s, a) => s + a.points, 0)
  const hours = Math.floor(totalS / 3600)
  const mins = Math.round((totalS % 3600) / 60)

  return (
    <ScreenShell title="Movement" subtitle="Routes and guided practice · last 14 days" testID="exercise-screen">
      <AnimatedCard index={0} style={styles.statsCard}>
        <View style={styles.statsRow}>
          <View style={styles.stat}>
            <Text style={styles.statValue}>{totalKm.toFixed(1)}<Text style={styles.statSuffix}> km</Text></Text>
            <Text style={styles.statLabel}>Distance</Text>
          </View>
          <View style={styles.statSep} />
          <View style={styles.stat}>
            <Text style={styles.statValue}>{hours > 0 ? `${hours}h ` : ''}{mins}m</Text>
            <Text style={styles.statLabel}>Time</Text>
          </View>
          <View style={styles.statSep} />
          <View style={styles.stat}>
            <CountUp value={totalPts} style={styles.statValue} />
            <Text style={styles.statLabel}>Points</Text>
          </View>
        </View>
      </AnimatedCard>

      <View style={styles.actionRow}>
        <Pressable accessibilityRole="button" testID="exercise-start-practice" onPress={() => router.push('/session')} style={[styles.actionButton, styles.practiceButton]}>
          <Text style={[styles.practiceButtonText]}>Start practice</Text>
        </Pressable>
        <Pressable accessibilityRole="button" testID="exercise-start-run" onPress={() => router.push('/track')} style={[styles.actionButton, styles.runButton]}>
          <Text style={[styles.runButtonText]}>Start run</Text>
        </Pressable>
      </View>

      <SectionTitle title="Walks & runs" detail={`${movement.length}`} />
      {movement.map((a, i) => <TraceCard key={a.id} activity={a} index={1 + i} />)}
      {movement.length === 0 ? <Text style={styles.emptyText}>No walks or runs yet. GPS tracking will record routes here.</Text> : null}

      <SectionTitle title="Guided practice" detail={`${yoga.length}`} />
      {yoga.map((a, i) => <YogaRow key={a.id} activity={a} index={movement.length + 1 + i} />)}
      {yoga.length === 0 ? <Text style={styles.emptyText}>No guided sessions yet. Start one from Summary.</Text> : null}
      {workouts.length > 0 ? <SectionTitle title="Other workouts" detail={`${workouts.length}`} /> : null}
      {workouts.map((a, i) => <YogaRow key={a.id} activity={a} index={movement.length + yoga.length + 1 + i} />)}
      <View style={styles.bottomPad} />
    </ScreenShell>
  )
}

const styles = StyleSheet.create({
  statsCard: { marginTop: 18 },
  actionRow: { flexDirection: 'row', gap: 10, marginTop: 14 },
  actionButton: { flex: 1, paddingVertical: 15, borderRadius: 12, alignItems: 'center' },
  practiceButton: { backgroundColor: colors.lime },
  practiceButtonText: { color: '#141a0d', fontWeight: '700', fontSize: 15 },
  runButton: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  runButtonText: { color: colors.orange, fontWeight: '600', fontSize: 15 },
  statsRow: { flexDirection: 'row', alignItems: 'center' },
  stat: { flex: 1, alignItems: 'center' },
  statSep: { width: StyleSheet.hairlineWidth, height: 34, backgroundColor: colors.border },
  statValue: { color: colors.text, fontSize: 24, fontWeight: '700' },
  statSuffix: { fontSize: 13, color: colors.textDim, fontWeight: '500' },
  statLabel: { marginTop: 4, color: colors.textDim, fontSize: 12 },
  emptyText: { color: colors.textDim, fontSize: 13, lineHeight: 20, marginBottom: 8 },
  bottomPad: { height: 24 },
})
