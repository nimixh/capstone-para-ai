import { isRunningSessionResult } from '../../shared/runProtocol'
import { useRouter } from 'expo-router'
import * as AuthSession from 'expo-auth-session'
import * as Google from 'expo-auth-session/providers/google'
import * as WebBrowser from 'expo-web-browser'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import type { DashboardData } from '../db/records'
import type { SourceSyncStatus } from '../db/records'
import { getDb } from '../db/database'
import type { Activity, NutritionEntry } from '../domain/health'
import { dailySeries, nutritionTotalForDay, startOfDay } from '../domain/health'
import type { HealthConnectProbe, HealthConnectSyncResult } from '../healthConnect'
import { ensureGmailAccessToken, GMAIL_ANDROID_CLIENT_ID, GMAIL_REDIRECT_URI, GMAIL_SCOPES, storePendingGmailAuth } from '../gmail/gmailAuth'
import { syncGmailOrders, type GmailSyncResult } from '../gmail/gmailSync'
import { MacroBar, ProgressRings, RouteTrace } from './charts'
import { AnimatedCard, BrandChip, CountUp, InsightCard, SectionTitle } from './components'
import { Chevron, GmailLogo, Icon } from './icons'
import { colors, radii } from './theme'
import type { GeminiConfig, RealtimeConfig } from '../coach/config'

const INTAKE_TARGET = 2200

WebBrowser.maybeCompleteAuthSession()

export function formatDuration(totalS: number): string {
  const m = Math.floor(totalS / 60)
  const s = totalS % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

export function formatSleep(minutes: number): string {
  return `${Math.floor(minutes / 60)}h ${Math.round(minutes % 60)}m`
}

export function dateLabel(ts: number): string {
  return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

type SectionProps = { data: DashboardData; now: number; days: number[] }

export function HeroBalance({ data, now, days }: SectionProps) {
  const burned = dailySeries(data.samples, 'active_energy', days).at(-1)?.value ?? 0
  const eaten = nutritionTotalForDay(data.nutrition, startOfDay(now))
  const steps = dailySeries(data.samples, 'steps', days).at(-1)?.value ?? 0
  const moveGoal = data.goals.move_kcal ?? 550
  const stepsGoal = data.goals.steps ?? 10_000
  return (
    <AnimatedCard index={0} style={styles.heroCard}>
      <View style={styles.heroRingsWrap}>
        <ProgressRings size={184} stroke={13} rings={[
          { color: colors.orange, progress: burned / moveGoal },
          { color: colors.green, progress: eaten / INTAKE_TARGET },
          { color: colors.blue, progress: steps / stepsGoal },
        ]} />
      </View>
      <View style={styles.heroDivider} />
      <View style={styles.heroStatsRow}>
        <HeroStat color={colors.orange} label="MOVE" value={Math.round(burned)} unit={`of ${moveGoal} kcal`} />
        <View style={styles.heroStatSep} />
        <HeroStat color={colors.green} label="INTAKE" value={eaten} unit="kcal" delay={150} />
        <View style={styles.heroStatSep} />
        <HeroStat color={colors.blue} label="STEPS" value={Math.round(steps)} unit={`of ${stepsGoal / 1000}k`} delay={300} />
      </View>
    </AnimatedCard>
  )
}

function HeroStat({ color, label, value, unit, delay = 0 }: { color: string; label: string; value: number; unit: string; delay?: number }) {
  return (
    <View style={styles.heroStat}>
      <View style={styles.heroLabelRow}>
        <View style={[styles.heroDot, { backgroundColor: color }]} />
        <Text style={[styles.heroLabel, { color }]}>{label}</Text>
      </View>
      <CountUp value={value} delay={delay} style={styles.heroValue} />
      <Text style={styles.heroUnit}>{unit}</Text>
    </View>
  )
}

/** Photo meals store their captured image URI in meta; everything else falls back to the brand chip. */
export function mealPhotoUri(entry: NutritionEntry): string | null {
  const uri = entry.meta && typeof entry.meta === 'object' ? (entry.meta as { photoUri?: unknown }).photoUri : null
  return typeof uri === 'string' && uri.length > 0 ? uri : null
}

/** Single meal row with real brand logo. Taps into the edit screen. */
export function MealRow({ entry, last = false }: { entry: NutritionEntry; last?: boolean }) {
  const router = useRouter()
  const photoUri = mealPhotoUri(entry)
  return (
    <Pressable accessibilityRole="button" testID={`meal-${entry.id}`} onPress={() => router.push(`/meal/${entry.id}`)} style={[styles.foodRow, last && styles.foodRowLast]}>
      {photoUri ? (
        <Image source={{ uri: photoUri }} style={styles.mealThumb} />
      ) : (
        <BrandChip platform={entry.platform} />
      )}
      <View style={styles.foodInfo}>
        <Text style={styles.foodName} numberOfLines={1}>{entry.name}{entry.items.length > 1 ? ` +${entry.items.length - 1} more` : ''}</Text>
        <Text style={styles.foodMeta} numberOfLines={1}>{entry.restaurant ?? 'Logged meal'}{entry.items.length > 1 ? `  ·  ${entry.items.length} items` : ''}{entry.confidence < 0.9 ? '  ·  ~estimate' : ''}</Text>
      </View>
      {entry.status === 'pending' ? <View testID={`meal-review-${entry.id}`} style={styles.reviewBadge}><Text style={styles.reviewBadgeText}>Review</Text></View> : null}
      <Text style={styles.foodKcal}>{entry.calories} <Text style={styles.foodKcalUnit}>kcal</Text></Text>
      <Chevron size={16} />
    </Pressable>
  )
}

export function MacroSummary({ entries }: { entries: NutritionEntry[] }) {
  const totals = entries.reduce((acc, e) => ({ p: acc.p + e.proteinG, c: acc.c + e.carbsG, f: acc.f + e.fatG }), { p: 0, c: 0, f: 0 })
  const macroTotal = totals.p + totals.c + totals.f
  if (macroTotal <= 0) return null
  return (
    <View style={styles.macros}>
      <MacroBar label="Protein" grams={totals.p} total={macroTotal} color={colors.blue} />
      <MacroBar label="Carbs" grams={totals.c} total={macroTotal} color={colors.green} />
      <MacroBar label="Fat" grams={totals.f} total={macroTotal} color={colors.orange} />
    </View>
  )
}

/** Data-source legend with real product icons. */
export function SourcePills() {
  return (
    <View style={styles.sourceRow}>
      <View style={styles.sourcePill}><GmailLogo size={13} /><Text style={styles.sourcePillText}>Gmail sync</Text></View>
      <View style={styles.sourcePill}><Icon name="camera" color={colors.blue} size={14} /><Text style={styles.sourcePillText}>Photo log</Text></View>
      <View style={styles.sourcePill}><Icon name="pencil" color={colors.orange} size={13} /><Text style={styles.sourcePillText}>Manual</Text></View>
    </View>
  )
}

/** Big full-width trace card for one walk/run. Tappable into the detail screen. */
export function TraceCard({ activity, index = 0 }: { activity: Activity; index?: number }) {
  const router = useRouter()
  const rhythm = isRunningSessionResult(activity.meta?.runningSession) ? activity.meta.runningSession : null
  return (
    <Pressable accessibilityRole="button" testID={`exercise-${activity.id}`} onPress={() => router.push(`/activity/${activity.id}`)}>
      <AnimatedCard index={index} style={styles.traceCard}>
        {activity.route ? <View style={styles.traceHolder}><RouteTrace route={activity.route} height={132} strokeWidth={3} /></View> : null}
        <View style={styles.traceMetaRow}>
          <View style={styles.traceTextCol}>
            <Text style={styles.traceTitle}>{activity.title}</Text>
            <Text style={styles.traceMeta}>{dateLabel(activity.startedAt)}{activity.distanceM != null ? ` · ${(activity.distanceM / 1000).toFixed(1)} km` : ''} · {formatDuration(activity.durationS)}{rhythm?.averageCadenceSpm != null ? ` · ${rhythm.averageCadenceSpm} steps/min` : ''}</Text>
          </View>
          <Text style={styles.tracePoints}>{activity.points}<Text style={styles.tracePointsUnit}> pts</Text></Text>
        </View>
      </AnimatedCard>
    </Pressable>
  )
}

/** Compact row for a guided yoga session. */
export function YogaRow({ activity, index = 0 }: { activity: Activity; index?: number }) {
  const router = useRouter()
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push(`/activity/${activity.id}`)}>
      <AnimatedCard index={index} style={styles.yogaRow}>
        <View style={styles.yogaGlyphBox}><Icon name="flame" color={colors.lime} size={20} /></View>
        <View style={styles.yogaInfo}>
          <Text style={styles.foodName}>{activity.title}</Text>
          <Text style={styles.foodMeta}>{dateLabel(activity.startedAt)} · {formatDuration(activity.durationS)}{typeof activity.meta?.outcome === 'string' ? ` · ${activity.meta.outcome}` : ''}</Text>
        </View>
        <Chevron />
      </AnimatedCard>
    </Pressable>
  )
}

export function InsightsPager({ data }: { data: DashboardData }) {
  if (data.insights.length === 0) return null
  return (
    <View>
      <SectionTitle title="For you" />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} snapToInterval={316} decelerationRate="fast" contentContainerStyle={styles.insightScroll}>
        {data.insights.map((i) => <InsightCard key={i.id} insight={i} width={304} />)}
      </ScrollView>
    </View>
  )
}

export function CoachCard() {
  const router = useRouter()
  return (
    <View>
      <SectionTitle title="Guided coaching" />
      <Pressable accessibilityRole="button" testID="start-session" onPress={() => router.push('/session')}>
        <AnimatedCard index={9} style={styles.heroLauncher}>
          <Text style={styles.heroIndex}>01 / GUIDED MOVEMENT</Text>
          <Text style={styles.heroTitle}>Standing practice</Text>
          <Text style={styles.heroDescription}>Camera-guided movement with a realtime voice coach. Results land in your exercise feed.</Text>
          <View style={styles.startRow}><Text style={styles.startText}>START SESSION</Text><Text style={styles.arrow}>→</Text></View>
        </AnimatedCard>
      </Pressable>
    </View>
  )
}

export function DevTools({ onClearSeed, onClear, onProbeHealthConnect, onSyncHealthConnect, healthConnectStatus, geminiConfig, onSaveGeminiConfig, realtimeConfig, onSaveRealtimeConfig }: {
  onClearSeed: () => void
  onClear: () => void
  onProbeHealthConnect: () => Promise<HealthConnectProbe>
  onSyncHealthConnect: () => Promise<HealthConnectSyncResult>
  healthConnectStatus: SourceSyncStatus | null
  geminiConfig?: GeminiConfig
  onSaveGeminiConfig?: (config: GeminiConfig) => void
  realtimeConfig?: RealtimeConfig
  onSaveRealtimeConfig?: (config: RealtimeConfig) => void
}) {
  const [apiKey, setApiKey] = useState(geminiConfig?.apiKey ?? '')
  const [model, setModel] = useState(geminiConfig?.model ?? '')
  const [realtimeApiKey, setRealtimeApiKey] = useState(realtimeConfig?.apiKey ?? '')
  useEffect(() => {
    setApiKey(geminiConfig?.apiKey ?? '')
    setModel(geminiConfig?.model ?? '')
  }, [geminiConfig])
  useEffect(() => { setRealtimeApiKey(realtimeConfig?.apiKey ?? '') }, [realtimeConfig])
  const [probe, setProbe] = useState<HealthConnectProbe | null>(null)
  const [sync, setSync] = useState<HealthConnectSyncResult | null>(null)
  const [healthError, setHealthError] = useState<string | null>(null)
  const [healthLoading, setHealthLoading] = useState(false)

  const runHealthAction = async (action: () => Promise<HealthConnectProbe | HealthConnectSyncResult>, target: 'probe' | 'sync') => {
    setHealthLoading(true)
    setHealthError(null)
    try {
      const result = await action()
      if (target === 'probe') setProbe(result as HealthConnectProbe)
      else setSync(result as HealthConnectSyncResult)
    } catch (error) {
      setHealthError(error instanceof Error ? error.message : 'Health Connect could not complete the request.')
    } finally {
      setHealthLoading(false)
    }
  }
  return (
    <View>
      <SectionTitle title="Demo tools" />
      <View style={styles.devRow}>
        <Pressable accessibilityRole="button" testID="clear-seed-data" onPress={onClearSeed} style={styles.devButton}><Text style={styles.devButtonText}>Clear seed data</Text></Pressable>
        <Pressable accessibilityRole="button" testID="clear-data" onPress={onClear} style={styles.devButton}><Text style={styles.devButtonText}>Clear all</Text></Pressable>
      </View>
      <View style={styles.healthTools}>
        <Text style={styles.azureLabel}>Health Connect</Text>
        <View style={styles.devRow}>
          <Pressable accessibilityRole="button" testID="probe-health-connect" disabled={healthLoading} onPress={() => void runHealthAction(onProbeHealthConnect, 'probe')} style={styles.devButton}><Text style={styles.devButtonText}>Probe Health Connect</Text></Pressable>
          <Pressable accessibilityRole="button" testID="sync-health-connect" disabled={healthLoading} onPress={() => void runHealthAction(onSyncHealthConnect, 'sync')} style={styles.devButton}><Text style={styles.devButtonText}>{healthLoading ? 'Working…' : 'Sync Health Connect'}</Text></Pressable>
        </View>
        {healthConnectStatus?.lastSyncAt ? <Text style={styles.devNote}>Last sync: {new Date(healthConnectStatus.lastSyncAt).toLocaleString()} · Stored: {healthConnectStatus.activityRows} activities, {healthConnectStatus.sampleRows} samples</Text> : <Text style={styles.devNote}>No Health Connect sync yet.</Text>}
        {sync ? <Text style={styles.healthReport}>Imported this sync: {sync.activities} activities, {sync.samples} samples.{sync.skippedDays.length ? ` Skipped ${sync.skippedDays.length} corrupt day(s): ${[...new Set(sync.skippedDays)].join(', ')}.` : ''}</Text> : null}
        {probe ? <View style={styles.probeReport}>{probe.rows.map((row) => <Text key={row.label} style={styles.healthReport}>{row.label}: {row.error ? `error: ${row.error}` : row.unavailable ? 'permission not granted' : `${row.count} · ${row.dateRange ? `${dateLabel(row.dateRange.start)} – ${dateLabel(row.dateRange.end)}` : 'no records'}${row.routePoints !== undefined ? ` · ${row.routePoints} GPS points` : ''}${row.skippedDays?.length ? ` · ${row.skippedDays.length} corrupt day(s) skipped` : ''}`}</Text>)}</View> : null}
        {healthError ? <Text style={styles.healthError}>{healthError}</Text> : null}
      </View>
      {geminiConfig && onSaveGeminiConfig ? (
        <View style={styles.azureFields}>
          <Text style={styles.azureLabel}>Gemini model override</Text>
          <TextInput secureTextEntry value={apiKey} onChangeText={setApiKey} autoCapitalize="none" autoCorrect={false} placeholder="Gemini API key" placeholderTextColor={colors.textFaint} style={styles.azureInput} />
          <TextInput value={model} onChangeText={setModel} autoCapitalize="none" autoCorrect={false} placeholder="Model name" placeholderTextColor={colors.textFaint} style={styles.azureInput} />
          <Pressable accessibilityRole="button" onPress={() => onSaveGeminiConfig({ apiKey, model })} style={styles.azureSave}><Text style={styles.azureSaveText}>Save Gemini override</Text></Pressable>
        </View>
      ) : null}
      {realtimeConfig && onSaveRealtimeConfig ? (
        <View style={styles.azureFields}>
          <Text style={styles.azureLabel}>Session voice coach (Gemini Live: {realtimeConfig.model})</Text>
          <TextInput secureTextEntry value={realtimeApiKey} onChangeText={setRealtimeApiKey} autoCapitalize="none" autoCorrect={false} placeholder="Realtime API key" placeholderTextColor={colors.textFaint} style={styles.azureInput} />
          <Pressable accessibilityRole="button" onPress={() => onSaveRealtimeConfig({ ...realtimeConfig, apiKey: realtimeApiKey })} style={styles.azureSave}><Text style={styles.azureSaveText}>Save realtime key</Text></Pressable>
        </View>
      ) : null}
      <GmailSyncTool />
      <Text style={styles.devNote}>Test data only. Real sources (Gmail order scanning, photo food logging, GPS run tracking, Health Connect) plug into the same tables.</Text>
    </View>
  )
}

/** Connects the configured test account and imports its recent food-delivery orders. */
export function GmailSyncTool() {
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [report, setReport] = useState<GmailSyncResult | null>(null)
  const [request, , promptAsync] = Google.useAuthRequest({
    androidClientId: GMAIL_ANDROID_CLIENT_ID,
    redirectUri: GMAIL_REDIRECT_URI,
    scopes: GMAIL_SCOPES,
    prompt: AuthSession.Prompt.Consent,
    extraParams: { access_type: 'offline' },
    shouldAutoExchangeCode: false,
  })

  async function syncWithToken(token: string): Promise<void> {
    try {
      const db = await getDb()
      const result = await syncGmailOrders(db, token)
      setReport(result)
      setStatus(`Scanned ${result.scanned} emails · ${result.foodOrders} food orders · ${result.imported} new meals${result.duplicates ? ` · ${result.duplicates} already imported` : ''}.`)
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Gmail sync failed.')
    } finally {
      setBusy(false)
    }
  }

  async function runSync(): Promise<void> {
    setBusy(true)
    setStatus(null)
    setReport(null)
    const token = await ensureGmailAccessToken()
    if (token) {
      await syncWithToken(token)
      return
    }

    setStatus('Opening Google sign-in…')
    if (!request?.state || !request.codeVerifier) {
      setBusy(false)
      setStatus('Google sign-in is still preparing. Try again.')
      return
    }
    await storePendingGmailAuth({ state: request.state, codeVerifier: request.codeVerifier })
    const result = await promptAsync()
    if (result.type === 'cancel' || result.type === 'dismiss') {
      setBusy(false)
      setStatus('Google sign-in was cancelled.')
    } else if (result.type === 'error') {
      setBusy(false)
      setStatus(result.error?.message ?? 'Google sign-in failed.')
    }
  }

  return (
    <View style={styles.azureFields}>
      <Text style={styles.azureLabel}>Gmail food-order sync (last 30 days)</Text>
      <Text style={styles.healthReport}>Connect your Google account, then scan recent Gmail receipts from supported food-delivery services.</Text>
      <View style={styles.devRow}>
        <Pressable accessibilityRole="button" testID="gmail-sync" disabled={busy || !request} onPress={() => void runSync()} style={styles.devButton}>
          <Text style={styles.devButtonText}>{busy ? 'Connecting…' : 'Connect and sync Gmail'}</Text>
        </Pressable>
      </View>
      {busy ? <ActivityIndicator color={colors.orange} /> : null}
      {status ? <Text style={styles.healthReport}>{status}</Text> : null}
      {report ? <Text style={styles.healthReport}>{report.imported} meals imported · {report.skipped} skipped.</Text> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  heroCard: { marginTop: 18, paddingTop: 26 },
  heroRingsWrap: { alignItems: 'center', paddingVertical: 4 },
  heroDivider: { marginTop: 22, height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  heroStatsRow: { flexDirection: 'row', paddingTop: 16 },
  heroStat: { flex: 1, alignItems: 'center' },
  heroStatSep: { width: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginVertical: 2 },
  heroLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  heroDot: { width: 6, height: 6, borderRadius: 3 },
  heroLabel: { fontSize: 10, fontWeight: '600', letterSpacing: 1 },
  heroValue: { marginTop: 6, color: colors.text, fontSize: 22, fontWeight: '700' },
  heroUnit: { marginTop: 2, color: colors.textDim, fontSize: 11 },
  foodRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  mealThumb: { width: 44, height: 44, borderRadius: 12, backgroundColor: colors.cardAlt },
  foodRowLast: { borderBottomWidth: 0 },
  foodInfo: { flex: 1, marginLeft: 12, paddingRight: 10 },
  foodName: { color: colors.text, fontSize: 15, fontWeight: '600' },
  foodMeta: { marginTop: 3, color: colors.textDim, fontSize: 12 },
  reviewBadge: { borderWidth: 1, borderColor: colors.orange, borderRadius: 999, marginRight: 8, paddingHorizontal: 7, paddingVertical: 3 },
  reviewBadgeText: { color: colors.orange, fontSize: 10, fontWeight: '800' },
  foodKcal: { color: colors.green, fontSize: 17, fontWeight: '700' },
  foodKcalUnit: { fontSize: 11, fontWeight: '500', color: colors.textDim },
  macros: { marginTop: 14, paddingTop: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  sourceRow: { flexDirection: 'row', marginTop: 16, gap: 8 },
  sourcePill: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: colors.border, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, backgroundColor: colors.cardAlt },
  sourcePillText: { color: colors.textDim, fontSize: 11, fontWeight: '600' },
  traceCard: { marginBottom: 14, paddingTop: 14, paddingHorizontal: 14, paddingBottom: 16 },
  traceHolder: { paddingBottom: 6 },
  traceMetaRow: { flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 4, marginTop: 8 },
  traceTextCol: { flex: 1, paddingRight: 12 },
  traceTitle: { color: colors.text, fontSize: 16, fontWeight: '600', letterSpacing: -0.1 },
  traceMeta: { marginTop: 4, color: colors.textDim, fontSize: 13 },
  tracePoints: { color: colors.text, fontSize: 17, fontWeight: '600', fontVariant: ['tabular-nums'] },
  tracePointsUnit: { fontSize: 11, fontWeight: '600', color: colors.textDim },
  yogaRow: { marginBottom: 12, flexDirection: 'row', alignItems: 'center', padding: 14 },
  yogaGlyphBox: { width: 40, height: 40, borderRadius: 12, backgroundColor: '#101a13', alignItems: 'center', justifyContent: 'center' },
  yogaInfo: { flex: 1, marginLeft: 14 },
  insightScroll: { paddingRight: 18 },
  heroLauncher: { backgroundColor: colors.card, minHeight: 176, justifyContent: 'space-between', borderWidth: 1, borderColor: colors.border },
  heroIndex: { color: colors.lime, fontSize: 10, fontWeight: '700', letterSpacing: 1.6 },
  heroTitle: { marginTop: 20, color: colors.text, fontSize: 22, fontWeight: '600', letterSpacing: -0.2 },
  heroDescription: { marginTop: 8, color: '#a9a9b1', fontSize: 14, lineHeight: 21 },
  startRow: { marginTop: 20, paddingTop: 14, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  startText: { color: colors.text, fontSize: 12, fontWeight: '600', letterSpacing: 1 },
  arrow: { color: colors.lime, fontSize: 20 },
  devRow: { flexDirection: 'row', gap: 10 },
  devButton: { flex: 1, borderWidth: 1, borderColor: colors.border, borderRadius: radii.button, paddingVertical: 12, alignItems: 'center' },
  devButtonText: { color: '#d5d5da', fontSize: 13, fontWeight: '600' },
  healthTools: { marginTop: 16, gap: 8 },
  probeReport: { gap: 3 },
  healthReport: { color: colors.textDim, fontSize: 11, lineHeight: 16 },
  healthError: { color: '#ff8c8c', fontSize: 11, lineHeight: 16 },
  azureFields: { marginTop: 16, gap: 8 },
  azureLabel: { color: colors.textDim, fontSize: 12, fontWeight: '700' },
  azureInput: { borderWidth: 1, borderColor: colors.border, borderRadius: radii.button, color: colors.text, backgroundColor: colors.cardAlt, fontSize: 12, paddingHorizontal: 12, paddingVertical: 10 },
  azureSave: { alignSelf: 'flex-start', borderRadius: 999, backgroundColor: colors.orange, paddingHorizontal: 13, paddingVertical: 9 },
  azureSaveText: { color: '#1a1205', fontSize: 12, fontWeight: '800' },
  devNote: { marginTop: 12, color: colors.textFaint, fontSize: 11, lineHeight: 16 },
})
