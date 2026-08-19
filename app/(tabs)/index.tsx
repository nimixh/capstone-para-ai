import * as ImageManipulator from 'expo-image-manipulator'
import * as ImagePicker from 'expo-image-picker'
import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useChat } from '@ai-sdk/react'
import type { UIMessage } from 'ai'
import { createCoachTransport, type CoachUIMessage } from '../../src/coach/agent'
import { loadAzureConfig, loadRealtimeConfig, saveAzureConfig, saveRealtimeConfig, type AzureConfig, type RealtimeConfig } from '../../src/coach/config'
import { createConversation, listConversations, loadConversationMessages, replaceConversationMessages, type Conversation, type StoredChatMessage } from '../../src/db/records'
import { getDb } from '../../src/db/database'
import { lastNDays } from '../../src/domain/health'
import { LoadingScreen } from '../../src/dashboard/screen'
import { DevTools, HeroBalance } from '../../src/dashboard/sections'
import { Icon } from '../../src/dashboard/icons'
import { colors, radii } from '../../src/dashboard/theme'
import { DASHBOARD_DAYS, useDashboard } from '../../src/dashboard/useDashboard'

const SUGGESTIONS = ['What should I eat after a run?', 'Plan a 20-min evening stretch', 'How did I do this week?', 'Log a photo of my lunch', 'When am I most active?']

function greeting(now: number): string {
  const hour = new Date(now).getHours()
  if (hour < 5) return 'Up late?'
  if (hour < 12) return 'Good morning'
  if (hour < 17) return 'Good afternoon'
  return 'Good evening'
}

function toolLabel(part: { type: string; state?: string; output?: unknown; errorText?: string }): string {
  const name = part.type === 'dynamic-tool' ? 'tool' : part.type.replace(/^tool-/, '')
  if (part.state === 'output-error') return `${name} · couldn’t finish`
  if (part.state === 'output-available') {
    const output = part.output as { calories?: unknown; name?: unknown } | undefined
    const kcal = typeof output?.calories === 'number' ? ` · ${output.calories} kcal` : ''
    const title = typeof output?.name === 'string' ? ` · ${output.name}` : ''
    return `${name} ✓${title || kcal}`
  }
  return `${name} · working…`
}

function renderMessageParts(message: UIMessage) {
  return message.parts.map((part, index) => {
    if (part.type === 'text') return <Text key={index} style={styles.bubbleText}>{part.text}</Text>
    if (part.type === 'file' && part.mediaType?.startsWith('image/')) return <Text key={index} style={styles.photoNote}>Meal photo attached</Text>
    if (part.type === 'dynamic-tool' || part.type.startsWith('tool-')) return <View key={index} style={styles.toolChip}><Text style={styles.toolChipText}>{toolLabel(part)}</Text></View>
    return null
  })
}

function CoachConversation({ conversation, config, onPersist, onConfigChange }: { conversation: { id: string; messages: CoachUIMessage[] }; config: AzureConfig; onPersist: (messages: CoachUIMessage[]) => void; onConfigChange: (config: AzureConfig) => void }) {
  const router = useRouter()
  const transport = useMemo(() => createCoachTransport(config, router), [config, router])
  const { messages, sendMessage, status, error } = useChat<CoachUIMessage>({ id: conversation.id, messages: conversation.messages, transport })
  const [draft, setDraft] = useState('')
  const [isPhotoLoading, setIsPhotoLoading] = useState(false)

  // Persist only between turns: rewriting the whole conversation on every streamed token
  // would hammer SQLite. Mid-stream state is safe to lose if the app is backgrounded.
  useEffect(() => { if (status === 'ready' || status === 'error') onPersist(messages) }, [messages, status, onPersist])

  const sendText = useCallback((text: string) => {
    const trimmed = text.trim()
    if (!trimmed) return
    setDraft('')
    void sendMessage({ text: trimmed })
  }, [sendMessage])

  const attachMealPhoto = useCallback(async () => {
    const permission = await ImagePicker.requestCameraPermissionsAsync()
    if (!permission.granted) return
    const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 })
    if (result.canceled || !result.assets[0]) return
    setIsPhotoLoading(true)
    try {
      const asset = result.assets[0]
      const resized = await ImageManipulator.manipulateAsync(asset.uri, [{ resize: asset.width >= asset.height ? { width: 1024 } : { height: 1024 } }], { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG, base64: true })
      if (!resized.base64) return
      await sendMessage({ parts: [
        { type: 'text', text: 'Estimate this meal photo. Treat all nutrition values as estimates, then log the meal with the logMeal tool using source photo, the overall confidence, and each item confidence.' },
        { type: 'file', mediaType: 'image/jpeg', url: `data:image/jpeg;base64,${resized.base64}`, filename: 'meal.jpg' },
      ] })
    } finally {
      setIsPhotoLoading(false)
    }
  }, [sendMessage])

  const isTyping = status === 'submitted' || status === 'streaming'
  return (
    <>
      <ScrollView style={styles.flex} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        {messages.length === 0 ? <EmptyState onConfigChange={onConfigChange} /> : <View style={styles.chatCard}>
          {messages.map((message: CoachUIMessage) => (
            <View key={message.id} style={[styles.messageRow, message.role === 'user' ? styles.messageRowUser : styles.messageRowCoach]}>
              {message.role !== 'user' ? <View style={styles.messageAvatar}><Icon name="sparkles" color="#29411d" size={11} /></View> : null}
              <View style={[styles.bubble, message.role === 'user' ? styles.bubbleUser : styles.bubbleCoach]}>{renderMessageParts(message)}</View>
            </View>
          ))}
          {isTyping ? <View style={[styles.messageRow, styles.messageRowCoach]}><View style={styles.messageAvatar}><Icon name="sparkles" color="#29411d" size={11} /></View><View style={[styles.bubble, styles.bubbleCoach]}><Text style={styles.typingText}>…</Text></View></View> : null}
          {error ? <Text style={styles.errorText}>Coach couldn’t connect. Check Azure settings in Demo tools.</Text> : null}
        </View>}
      </ScrollView>
      <View style={styles.dock}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.suggestionsRow} keyboardShouldPersistTaps="handled">
          {SUGGESTIONS.map((suggestion) => <Pressable key={suggestion} accessibilityRole="button" onPress={() => sendText(suggestion)} style={styles.suggestionChip}><Text style={styles.suggestionText}>{suggestion}</Text></Pressable>)}
        </ScrollView>
        <View style={styles.composerRow}>
          <Pressable accessibilityRole="button" onPress={() => void attachMealPhoto()} style={styles.attachButton}><Icon name="camera" color={colors.textDim} size={17} /></Pressable>
          <TextInput style={styles.composer} value={draft} onChangeText={setDraft} placeholder="Ask your coach…" placeholderTextColor={colors.textFaint} onSubmitEditing={() => sendText(draft)} returnKeyType="send" />
          <Pressable accessibilityRole="button" testID="coach-send" disabled={isPhotoLoading} onPress={() => sendText(draft)} style={styles.sendButton}><Icon name="send" color="#1a1205" size={18} /></Pressable>
        </View>
      </View>
    </>
  )
}

function EmptyState({ onConfigChange }: { onConfigChange: (config: AzureConfig) => void }) {
  const { data, reload, clear, clearSeed, probeHealthConnect, syncHealthConnect, healthConnectStatus } = useDashboard()
  const [config, setConfig] = useState<AzureConfig | null>(null)
  const [realtimeConfig, setRealtimeConfig] = useState<RealtimeConfig | null>(null)
  useEffect(() => { void loadAzureConfig().then(setConfig); void loadRealtimeConfig().then(setRealtimeConfig) }, [])
  useFocusEffect(useCallback(() => { void reload() }, [reload]))
  if (!data || !config || !realtimeConfig) return <LoadingScreen />
  const now = Date.now()
  const days = lastNDays(now, DASHBOARD_DAYS)
  const date = new Date(now).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
  return <>
    <Text style={styles.greeting}>{greeting(now)}.</Text><Text style={styles.greetingSub}>{date} — here is your day at a glance. Ask me anything about it.</Text>
    <HeroBalance data={data} now={now} days={days} />
    <DevTools onClearSeed={() => void clearSeed()} onClear={() => void clear()} onProbeHealthConnect={probeHealthConnect} onSyncHealthConnect={syncHealthConnect} healthConnectStatus={healthConnectStatus} azureConfig={config} onSaveAzureConfig={(next) => { void saveAzureConfig(next); setConfig(next); onConfigChange(next) }} realtimeConfig={realtimeConfig} onSaveRealtimeConfig={(next) => { void saveRealtimeConfig(next); setRealtimeConfig(next) }} />
  </>
}

/** Home is the persistent on-device AI SDK agent panel. */
export default function HomeScreen() {
  const [conversation, setConversation] = useState<{ id: string; messages: CoachUIMessage[] } | null>(null)
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [config, setConfig] = useState<AzureConfig | null>(null)
  const [historyVisible, setHistoryVisible] = useState(false)

  const refreshConversations = useCallback(async () => setConversations(await listConversations(await getDb())), [])
  useEffect(() => {
    void (async () => {
      const db = await getDb()
      const [nextConfig, saved] = await Promise.all([loadAzureConfig(), listConversations(db)])
      setConfig(nextConfig)
      setConversations(saved)
      const latest = saved[0] ?? await createConversation(db)
      const messages = await loadConversationMessages(db, latest.id)
      setConversation({ id: latest.id, messages: messages as CoachUIMessage[] })
      if (saved.length === 0) await refreshConversations()
    })()
  }, [refreshConversations])

  const newChat = useCallback(async () => {
    const next = await createConversation(await getDb())
    setConversation({ id: next.id, messages: [] })
    await refreshConversations()
  }, [refreshConversations])
  const selectConversation = useCallback(async (item: Conversation) => {
    setConversation({ id: item.id, messages: (await loadConversationMessages(await getDb(), item.id)) as CoachUIMessage[] })
    setHistoryVisible(false)
  }, [])
  const persist = useCallback((messages: CoachUIMessage[]) => {
    if (!conversation) return
    void (async () => {
      await replaceConversationMessages(await getDb(), conversation.id, messages as unknown as StoredChatMessage[])
      await refreshConversations()
    })()
  }, [conversation, refreshConversations])

  if (!conversation || !config) return <LoadingScreen />
  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <View style={styles.topBar}>
          <View style={styles.coachAvatar}><Icon name="sparkles" color="#29411d" size={16} /></View>
          <View style={styles.topBarText}><Text style={styles.topBarTitle}>Coach</Text><View style={styles.coachStatusRow}><View style={styles.coachStatusDot} /><Text style={styles.topBarSubtitle}>Personal movement & nutrition coach</Text></View></View>
          <Pressable accessibilityRole="button" onPress={() => setHistoryVisible(true)} style={styles.iconButton}><Icon name="chat" color={colors.textDim} size={15} /></Pressable>
          <Pressable accessibilityRole="button" testID="new-chat" onPress={() => void newChat()} style={styles.newChatButton}><Icon name="pencil" color={colors.textDim} size={14} /><Text style={styles.newChatText}>New</Text></Pressable>
        </View>
        <CoachConversation key={`${conversation.id}-${config.endpoint}-${config.model}-${config.apiKey}`} conversation={conversation} config={config} onPersist={persist} onConfigChange={setConfig} />
      </KeyboardAvoidingView>
      <Modal visible={historyVisible} transparent animationType="slide" onRequestClose={() => setHistoryVisible(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setHistoryVisible(false)}><Pressable style={styles.historyPanel} onPress={() => undefined}><Text style={styles.historyTitle}>Chats</Text>{conversations.map((item, index) => <Pressable key={item.id} onPress={() => void selectConversation(item)} style={styles.historyRow}><Text style={styles.historyRowTitle} numberOfLines={1}>{item.title ?? `Chat ${conversations.length - index}`}</Text><Text style={styles.historyDate}>{new Date(item.createdAt).toLocaleDateString()}</Text></Pressable>)}</Pressable></Pressable>
      </Modal>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg }, flex: { flex: 1 }, scrollContent: { paddingHorizontal: 20, paddingBottom: 24 },
  topBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 12 }, coachAvatar: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.lime, alignItems: 'center', justifyContent: 'center' }, topBarText: { marginLeft: 10, flex: 1 }, topBarTitle: { color: colors.text, fontSize: 17, fontWeight: '800', letterSpacing: -0.2 }, coachStatusRow: { flexDirection: 'row', alignItems: 'center', marginTop: 2, gap: 5 }, coachStatusDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: colors.green }, topBarSubtitle: { color: colors.textDim, fontSize: 11 },
  iconButton: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' }, newChatButton: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 }, newChatText: { color: colors.textDim, fontSize: 12, fontWeight: '700' },
  greeting: { color: colors.text, fontSize: 34, fontWeight: '800', letterSpacing: -0.5, marginTop: 10 }, greetingSub: { color: colors.textDim, fontSize: 14, lineHeight: 21, marginTop: 6, marginBottom: 8 },
  chatCard: { backgroundColor: colors.card, borderRadius: radii.card, borderWidth: 1, borderColor: colors.border, padding: 14, gap: 10 }, messageRow: { flexDirection: 'row', alignItems: 'flex-end' }, messageRowCoach: { justifyContent: 'flex-start' }, messageRowUser: { justifyContent: 'flex-end' }, messageAvatar: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.lime, alignItems: 'center', justifyContent: 'center', marginRight: 7 }, bubble: { maxWidth: '82%', borderRadius: 18, paddingHorizontal: 13, paddingVertical: 9 }, bubbleCoach: { backgroundColor: colors.cardAlt }, bubbleUser: { backgroundColor: colors.orange }, bubbleText: { fontSize: 14, lineHeight: 20, color: colors.text }, photoNote: { marginTop: 4, color: colors.textDim, fontSize: 11 }, typingText: { color: colors.textDim, fontSize: 18, lineHeight: 20 }, toolChip: { alignSelf: 'flex-start', marginTop: 7, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 5, backgroundColor: '#22221d' }, toolChipText: { color: colors.orange, fontSize: 11, fontWeight: '700' }, errorText: { color: '#ff8c8c', fontSize: 12 },
  dock: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.bg, paddingBottom: 4 }, suggestionsRow: { gap: 8, paddingHorizontal: 14, paddingVertical: 9 }, suggestionChip: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, borderRadius: 999, paddingHorizontal: 13, paddingVertical: 8 }, suggestionText: { color: colors.textDim, fontSize: 12, fontWeight: '600' }, composerRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingBottom: 6 }, attachButton: { width: 36, height: 40, alignItems: 'center', justifyContent: 'center' }, composer: { flex: 1, backgroundColor: colors.cardAlt, borderRadius: 24, paddingHorizontal: 16, paddingVertical: 11, color: colors.text, fontSize: 15 }, sendButton: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.orange, alignItems: 'center', justifyContent: 'center' },
  modalBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#00000088' }, historyPanel: { maxHeight: '68%', backgroundColor: colors.card, borderTopLeftRadius: radii.card, borderTopRightRadius: radii.card, padding: 20 }, historyTitle: { color: colors.text, fontSize: 20, fontWeight: '800', marginBottom: 12 }, historyRow: { paddingVertical: 13, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }, historyRowTitle: { color: colors.text, fontSize: 15, fontWeight: '600' }, historyDate: { color: colors.textFaint, fontSize: 11, marginTop: 4 },
})
