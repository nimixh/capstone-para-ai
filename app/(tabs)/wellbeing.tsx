import { useFocusEffect } from 'expo-router'
import { useCallback } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { dailySeries, lastNDays, sleepFromActivities } from '../../src/domain/health'
import { BarChart } from '../../src/dashboard/charts'
import { AnimatedCard, CountUp } from '../../src/dashboard/components'
import { LoadingScreen, ScreenShell } from '../../src/dashboard/screen'
import { formatSleep } from '../../src/dashboard/sections'
import { colors } from '../../src/dashboard/theme'
import { useDashboard } from '../../src/dashboard/useDashboard'

export default function WellbeingScreen() {
  const { data, reload } = useDashboard()

  useFocusEffect(useCallback(() => { void reload() }, [reload]))

  if (!data) return <LoadingScreen />

  const now = Date.now()
  const week = lastNDays(now, 7)
  const sleep = sleepFromActivities(data.activities, week)
  const heart = dailySeries(data.samples, 'resting_heart_rate', week)
  const steps = dailySeries(data.samples, 'steps', week)

  return (
    <ScreenShell title="Body" subtitle="Recovery signals · last 7 days" testID="wellbeing-screen">
      <AnimatedCard index={0} style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={[styles.dot, { backgroundColor: colors.blue }]} />
          <Text style={[styles.cardLabel, { color: colors.blue }]}>SLEEP</Text>
        </View>
        <Text style={styles.bigValue}>{formatSleep(sleep.at(-1)?.value ?? 0)}</Text>
        <Text style={styles.unitLabel}>last night</Text>
        <View style={styles.chart}><BarChart series={sleep} color={colors.blue} height={72} /></View>
      </AnimatedCard>

      <AnimatedCard index={1} style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={[styles.dot, { backgroundColor: colors.red }]} />
          <Text style={[styles.cardLabel, { color: colors.red }]}>RESTING HEART RATE</Text>
        </View>
        <View style={styles.valueRow}>
          <CountUp value={Math.round(heart.at(-1)?.value ?? 0)} style={styles.bigValue} />
          <Text style={styles.bpmUnit}> bpm</Text>
        </View>
        <Text style={styles.unitLabel}>today</Text>
        <View style={styles.chart}><BarChart series={heart} color={colors.red} height={72} /></View>
      </AnimatedCard>

      <AnimatedCard index={2} style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={[styles.dot, { backgroundColor: colors.green }]} />
          <Text style={[styles.cardLabel, { color: colors.green }]}>STEPS</Text>
        </View>
        <CountUp value={Math.round(steps.at(-1)?.value ?? 0)} style={styles.bigValue} />
        <Text style={styles.unitLabel}>today</Text>
        <View style={styles.chart}><BarChart series={steps} color={colors.green} height={72} /></View>
      </AnimatedCard>
      <View style={styles.bottomPad} />
    </ScreenShell>
  )
}

const styles = StyleSheet.create({
  card: { marginTop: 18 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 3.5 },
  cardLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1.6 },
  bigValue: { marginTop: 10, color: colors.text, fontSize: 40, fontWeight: '700', letterSpacing: -0.5 },
  valueRow: { flexDirection: 'row', alignItems: 'baseline' },
  bpmUnit: { color: colors.textDim, fontSize: 14 },
  unitLabel: { marginTop: 2, color: colors.textDim, fontSize: 12 },
  chart: { marginTop: 16 },
  bottomPad: { height: 24 },
})
