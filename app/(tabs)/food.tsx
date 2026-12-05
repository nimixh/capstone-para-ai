import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { getDb } from '../../src/db/database'
import { listPendingNutrition } from '../../src/db/records'
import type { NutritionEntry } from '../../src/domain/health'
import { lastNDays, nutritionTotalForDay, startOfDay } from '../../src/domain/health'
import { BarChart } from '../../src/dashboard/charts'
import { AnimatedCard, CountUp, SectionTitle } from '../../src/dashboard/components'
import { LoadingScreen, ScreenShell } from '../../src/dashboard/screen'
import { MacroSummary, MealRow, SourcePills, dateLabel } from '../../src/dashboard/sections'
import { colors } from '../../src/dashboard/theme'
import { DASHBOARD_DAYS, useDashboard } from '../../src/dashboard/useDashboard'

const INTAKE_TARGET = 2200

function dayGroupLabel(dayStart: number, now: number): string {
  const today = startOfDay(now)
  if (dayStart === today) return 'Today'
  if (dayStart === today - 86_400_000) return 'Yesterday'
  return dateLabel(dayStart)
}

export default function FoodScreen() {
  const { data, reload } = useDashboard()
  const router = useRouter()
  const [pendingCount, setPendingCount] = useState(0)

  useFocusEffect(useCallback(() => {
    void reload()
    void (async () => setPendingCount((await listPendingNutrition(await getDb())).length))()
  }, [reload]))

  const groups = useMemo(() => {
    if (!data) return []
    const byDay = new Map<number, NutritionEntry[]>()
    for (const e of data.nutrition) {
      const d = startOfDay(e.occurredAt)
      const list = byDay.get(d) ?? []
      list.push(e)
      byDay.set(d, list)
    }
    return [...byDay.entries()].sort((a, b) => b[0] - a[0])
  }, [data])

  if (!data) return <LoadingScreen />

  const now = Date.now()
  const today = startOfDay(now)
  const week = lastNDays(now, 7)
  const todayEntries = data.nutrition.filter((e) => e.occurredAt >= today)
  const kcalToday = nutritionTotalForDay(data.nutrition, today)
  const weeklySeries = week.map((d) => ({ dayStart: d, value: nutritionTotalForDay(data.nutrition, d) }))

  return (
    <ScreenShell title="Food" subtitle={new Date(now).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })} testID="food-screen">
      <View style={styles.photoCallout}>
        <View style={styles.photoCalloutText}>
          <Text style={styles.photoEyebrow}>PHOTO TO FOOD</Text>
          <Text style={styles.photoTitle}>Snap it. Para tracks it.</Text>
          <Text style={styles.photoCopy}>Use your camera or choose a meal already in your gallery.</Text>
        </View>
        <Pressable accessibilityRole="button" testID="food-photo-log" onPress={() => router.push({ pathname: '/', params: { mealPhoto: String(Date.now()) } })} style={styles.photoButton}>
          <Text style={styles.photoButtonText}>Add photo</Text>
        </Pressable>
      </View>
      <AnimatedCard index={0} style={styles.todayCard}>
        <Text style={styles.todayLabel}>CONSUMED TODAY</Text>
        <View style={styles.todayValueRow}>
          <CountUp value={kcalToday} style={styles.todayValue} />
          <Text style={styles.todayUnit}> of {INTAKE_TARGET.toLocaleString()} kcal</Text>
        </View>
        <MacroSummary entries={todayEntries} />
        <SourcePills />
      </AnimatedCard>

      <SectionTitle title="This week" detail={`${weeklySeries.reduce((s, d) => s + d.value, 0).toLocaleString()} kcal total`} />
      <AnimatedCard index={1}>
        <BarChart series={weeklySeries} color={colors.green} height={72} />
      </AnimatedCard>

      <View style={styles.mealsHeader}>
        <Text style={styles.mealsTitle}>Meals</Text>
        <View style={styles.mealsHeaderDetail}>
          <Text style={styles.mealsLogged}>{data.nutrition.length} logged</Text>
          {pendingCount > 0 ? <View testID="pending-meals-count" style={styles.pendingCountChip}><Text style={styles.pendingCountText}>{pendingCount} to review</Text></View> : null}
        </View>
      </View>
      {groups.map(([dayStart, entries], gi) => (
        <View key={dayStart}>
          <Text style={styles.dayLabel}>{dayGroupLabel(dayStart, now)}</Text>
          <AnimatedCard index={2 + gi} style={styles.dayCard}>
            {entries.map((e, i) => <MealRow key={e.id} entry={e} last={i === entries.length - 1} />)}
          </AnimatedCard>
        </View>
      ))}
      {groups.length === 0 ? <Text style={styles.emptyText}>No meals logged yet. Gmail sync, photo logging and manual entry will fill this in.</Text> : null}
      <View style={styles.bottomPad} />
    </ScreenShell>
  )
}

const styles = StyleSheet.create({
  photoCallout: { marginTop: 18, padding: 18, borderRadius: 18, backgroundColor: '#20170d', borderWidth: 1, borderColor: '#4a3217', flexDirection: 'row', alignItems: 'center', gap: 14 },
  photoCalloutText: { flex: 1 },
  photoEyebrow: { color: colors.orange, fontSize: 9, fontWeight: '900', letterSpacing: 1.5 },
  photoTitle: { color: colors.text, fontSize: 18, fontWeight: '800', letterSpacing: -0.3, marginTop: 6 },
  photoCopy: { color: colors.textDim, fontSize: 12, lineHeight: 17, marginTop: 4 },
  photoButton: { backgroundColor: colors.orange, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 10 },
  photoButtonText: { color: '#171009', fontSize: 12, fontWeight: '900' },
  todayCard: { marginTop: 12 },
  todayLabel: { color: colors.green, fontSize: 10, fontWeight: '800', letterSpacing: 1.6 },
  todayValueRow: { flexDirection: 'row', alignItems: 'baseline', marginTop: 8 },
  todayValue: { color: colors.text, fontSize: 40, fontWeight: '700', letterSpacing: -0.5 },
  todayUnit: { color: colors.textDim, fontSize: 14 },
  mealsHeader: { marginTop: 30, marginBottom: 14, flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  mealsTitle: { color: colors.text, fontSize: 22, fontWeight: '700', letterSpacing: -0.3 },
  mealsHeaderDetail: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  mealsLogged: { color: colors.textDim, fontSize: 13 },
  pendingCountChip: { borderWidth: 1, borderColor: colors.orange, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  pendingCountText: { color: colors.orange, fontSize: 11, fontWeight: '800' },
  dayLabel: { marginTop: 18, marginBottom: 8, marginLeft: 4, color: colors.textDim, fontSize: 13, fontWeight: '700' },
  dayCard: { paddingVertical: 6 },
  emptyText: { color: colors.textDim, fontSize: 13, lineHeight: 20 },
  bottomPad: { height: 24 },
})
