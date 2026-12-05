import { useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, BackHandler, PermissionsAndroid, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { WebView, type WebViewMessageEvent } from 'react-native-webview'
import { sessionHtml } from '../assets/session/sessionHtml'
import { parseRunningBridgeMessage, type RunningSessionResult } from '../shared/runProtocol'
import { loadRealtimeConfig } from '../src/coach/config'
import { getDb } from '../src/db/database'
import { insertRunningSessionResult } from '../src/db/records'
import { ParaMark } from '../src/dashboard/icons'
import { colors } from '../src/dashboard/theme'

export default function TrackScreen() {
  const router = useRouter()
  const web = useRef<WebView>(null)
  const running = useRef(false)
  const saving = useRef(false)
  const pending = useRef<RunningSessionResult | null>(null)
  const [started, setStarted] = useState(false)
  const [injectedConfig, setInjectedConfig] = useState<string | null>(null)
  const [cameraAllowed, setCameraAllowed] = useState(Platform.OS !== 'android')
  const [error, setError] = useState('')

  async function requestPermissions() {
    if (Platform.OS !== 'android') { setCameraAllowed(true); return }
    const permissions = await PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.CAMERA, PermissionsAndroid.PERMISSIONS.RECORD_AUDIO])
    const granted = permissions[PermissionsAndroid.PERMISSIONS.CAMERA] === PermissionsAndroid.RESULTS.GRANTED
    setCameraAllowed(granted)
    if (!granted) setError('Allow camera access to measure your running rhythm.')
    else setError('')
  }
  useEffect(() => {
    let active = true
    void requestPermissions()
    void loadRealtimeConfig().then(config => {
      if (active) setInjectedConfig(`window.__YOGA_SESSION_CONFIG__=${JSON.stringify({ activityMode: 'running', geminiApiKey: config.apiKey, geminiModel: config.model })};true;`)
    }).catch(() => { if (active) setError('Could not load your coach settings. Reopen this screen to try again.') })
    return () => { active = false }
  }, [])

  const endOrClose = () => {
    if (running.current) web.current?.injectJavaScript("window.dispatchEvent(new Event('capstone-run-end'));true;")
    else router.back()
  }
  useEffect(() => {
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!running.current) return false
      web.current?.injectJavaScript("window.dispatchEvent(new Event('capstone-run-end'));true;")
      return true
    })
    return () => listener.remove()
  }, [])

  async function save(result: RunningSessionResult) {
    if (saving.current) return
    saving.current = true
    pending.current = result
    running.current = false
    try {
      await insertRunningSessionResult(await getDb(), result)
      pending.current = null
      router.replace(`/activity/run-${result.id}`)
    } catch { setError('Your run has ended, but it could not be saved. Tap Retry save.') }
    finally { saving.current = false }
  }
  function onMessage(event: WebViewMessageEvent) {
    const message = parseRunningBridgeMessage(event.nativeEvent.data)
    if (!message) return
    if (message.type === 'run.started') { running.current = true; setStarted(true) }
    if (message.type === 'run.ended') void save(message.result)
  }

  return <SafeAreaView style={styles.screen} edges={['top', 'bottom']} testID="running-session-screen">
    <View style={styles.bar}><View style={styles.identity}><ParaMark size={25} color={colors.orange} /><Text style={styles.title}>para</Text></View><Pressable accessibilityRole="button" testID="close-run" accessibilityLabel={started && running.current ? 'End and save run' : 'Close running session'} onPress={endOrClose} style={styles.close}><Text style={styles.closeText}>{started && running.current ? 'Finish' : '×'}</Text></Pressable></View>
    {error ? <View style={styles.error}><Text style={styles.errorText}>{error}</Text>{pending.current ? <Pressable accessibilityRole="button" onPress={() => { if (pending.current) void save(pending.current) }}><Text style={styles.retry}>Retry save</Text></Pressable> : !cameraAllowed ? <Pressable accessibilityRole="button" onPress={() => void requestPermissions()}><Text style={styles.retry}>Allow camera</Text></Pressable> : null}</View> : null}
    {injectedConfig && cameraAllowed ? <WebView ref={web} testID="running-session-webview" source={{ html: sessionHtml, baseUrl: 'http://localhost/' }} injectedJavaScriptBeforeContentLoaded={injectedConfig} onMessage={onMessage} originWhitelist={['http://*', 'https://*']} mediaPlaybackRequiresUserAction={false} allowsInlineMediaPlayback javaScriptEnabled domStorageEnabled setSupportMultipleWindows={false} style={styles.web} onError={() => setError('The running screen could not load. Close and reopen it to try again.')} /> : <View style={styles.loader}>{cameraAllowed ? <ActivityIndicator color={colors.orange} /> : null}<Text style={styles.loadingText}>{cameraAllowed ? 'Preparing your running coach…' : 'Camera access is required for running in place.'}</Text></View>}
  </SafeAreaView>
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  bar: { height: 54, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  identity: { flexDirection: 'row', alignItems: 'center', gap: 9, flex: 1 },
  title: { color: colors.text, fontSize: 21, fontWeight: '600', letterSpacing: -0.8 },
  close: { minWidth: 44, height: 44, paddingHorizontal: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: '#1b1e24', borderRadius: 20 },
  closeText: { color: '#c4c8d0', fontSize: 17, fontWeight: '500' },
  web: { flex: 1, backgroundColor: colors.bg },
  loader: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 14 },
  loadingText: { color: colors.textDim, textAlign: 'center' },
  error: { padding: 12, gap: 8, backgroundColor: colors.card },
  errorText: { color: colors.red, fontSize: 12 },
  retry: { color: colors.orange, fontSize: 13, fontWeight: '700' },
})
