import { useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { ActivityIndicator, PermissionsAndroid, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { WebView, type WebViewMessageEvent } from 'react-native-webview'
import { parseSessionBridgeMessage, type SessionResult } from '../shared/sessionProtocol'
import { getDb } from '../src/db/database'
import { insertSessionResult } from '../src/db/records'
import { colors } from '../src/dashboard/theme'
import { ParaMark } from '../src/dashboard/icons'

// The yoga coach session engine ships inside the JS bundle (web/ built to a single
// HTML file, inlined by scripts/build-session-html.mjs). It is loaded as an HTML
// string with a localhost baseUrl so the WebView origin is a secure context and
// getUserMedia (camera/mic) works. EXPO_PUBLIC_SESSION_WEB_URL overrides it for
// live web iteration.
import { sessionHtml } from '../assets/session/sessionHtml'
import { loadRealtimeConfig } from '../src/coach/config'

const SESSION_URL_OVERRIDE = process.env.EXPO_PUBLIC_SESSION_WEB_URL

export default function SessionScreen() {
  const router = useRouter()
  const [sessionStarted, setSessionStarted] = useState(false)
  const [permissionDenied, setPermissionDenied] = useState(false)
  const [injectedConfigJs, setInjectedConfigJs] = useState<string | null>(null)
  const [configuredHtml, setConfiguredHtml] = useState<string | null>(null)

  // Hand the bundled session engine its Gemini Live credentials before any
  // page script runs (the engine reads window.__YOGA_SESSION_CONFIG__).
  //
  // On Android, injectedJavaScriptBeforeContentLoaded runs after the page's
  // inline module has already evaluated, so the bundled engine would read an
  // empty key and show "Set VITE_GEMINI_API_KEY". For the inlined-HTML path we
  // therefore put the config script at the top of <head>, ahead of the app
  // module. The injected script is kept for the live-URL override, where we
  // cannot edit the document.
  useEffect(() => {
    void loadRealtimeConfig().then((config) => {
      const configJson = JSON.stringify({
        geminiModel: config.model,
        geminiApiKey: config.apiKey,
      }).replace(/</g, '\\u003c')
      setInjectedConfigJs(`window.__YOGA_SESSION_CONFIG__=${configJson};true;`)
      const configScript = `<script>window.__YOGA_SESSION_CONFIG__=${configJson};</script>`
      setConfiguredHtml(
        sessionHtml.includes('<head>')
          ? sessionHtml.replace('<head>', `<head>${configScript}`)
          : `${configScript}${sessionHtml}`,
      )
    })
  }, [])

  useEffect(() => {
    void (async () => {
      if (Platform.OS !== 'android') return
      const result = await PermissionsAndroid.requestMultiple([
        PermissionsAndroid.PERMISSIONS.CAMERA,
        PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      ])
      const granted = result[PermissionsAndroid.PERMISSIONS.CAMERA] === PermissionsAndroid.RESULTS.GRANTED
        && result[PermissionsAndroid.PERMISSIONS.RECORD_AUDIO] === PermissionsAndroid.RESULTS.GRANTED
      if (!granted) setPermissionDenied(true)
    })()
  }, [])

  const saveResult = async (result: SessionResult) => {
    const db = await getDb()
    await insertSessionResult(db, result)
    router.back()
  }

  const handleMessage = (event: WebViewMessageEvent) => {
    const message = parseSessionBridgeMessage(event.nativeEvent.data)
    if (!message) return
    if (message.type === 'session.started') setSessionStarted(true)
    if (message.type === 'session.ended') void saveResult(message.result)
  }

  return (
    <SafeAreaView style={styles.screen} testID="session-screen">
      <View style={styles.sessionBar}>
        <View style={styles.sessionIdentity}>
          <ParaMark size={34} color={colors.lime} />
          <View>
            <Text style={styles.sessionEyebrow}>PARA AI / LIVE FORM</Text>
            <Text style={styles.sessionTitle}>{sessionStarted ? 'In progress · 5-second holds' : 'Preparing your guide'}</Text>
          </View>
        </View>
        <Pressable accessibilityRole="button" testID="close-session" onPress={() => router.back()} style={styles.closeButton}>
          <Text style={styles.closeText}>CLOSE</Text>
        </Pressable>
      </View>
      {permissionDenied ? (
        <View style={styles.loader}>
          <Text style={styles.errorTitle}>Camera and microphone required</Text>
          <Text style={styles.loaderText}>Grant camera and microphone access to run a guided session.</Text>
        </View>
      ) : null}
      {!injectedConfigJs || !configuredHtml ? (
        <View style={styles.loader}><ActivityIndicator color={colors.lime} /><Text style={styles.loaderText}>Loading session engine…</Text></View>
      ) : (
      <WebView
        testID="session-webview"
        source={SESSION_URL_OVERRIDE ? { uri: SESSION_URL_OVERRIDE } : { html: configuredHtml, baseUrl: 'http://localhost/' }}
        injectedJavaScriptBeforeContentLoaded={injectedConfigJs}
        onMessage={handleMessage}
        originWhitelist={['http://*', 'https://*']}
        mediaPlaybackRequiresUserAction={false}
        allowsInlineMediaPlayback
        javaScriptEnabled
        domStorageEnabled
        setSupportMultipleWindows={false}
        startInLoadingState
        renderLoading={() => <View style={styles.loader}><ActivityIndicator color={colors.lime} /><Text style={styles.loaderText}>Loading session engine…</Text></View>}
        renderError={(_, code, description) => <View style={styles.loader}><Text style={styles.errorTitle}>Session could not load</Text><Text style={styles.loaderText}>{description} ({code})</Text></View>}
        style={styles.webview}
      />
      )}
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#08110c' },
  sessionBar: { height: 66, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: '#294131' },
  sessionIdentity: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  sessionEyebrow: { color: colors.lime, fontSize: 9, fontWeight: '700', letterSpacing: 1.4 },
  sessionTitle: { marginTop: 3, color: '#e7efe8', fontSize: 15 },
  closeButton: { paddingHorizontal: 14, paddingVertical: 10, borderWidth: 1, borderColor: '#425647' },
  closeText: { color: '#dce8dd', fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  webview: { flex: 1, backgroundColor: '#08110c' },
  loader: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', padding: 30, backgroundColor: '#08110c' },
  loaderText: { marginTop: 14, color: '#8fa095', fontSize: 13, lineHeight: 20, textAlign: 'center' },
  errorTitle: { color: '#ffb39f', fontSize: 18, fontWeight: '600' },
})
