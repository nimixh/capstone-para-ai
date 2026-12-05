import { useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import * as AuthSession from 'expo-auth-session'
import { getDb } from '../src/db/database'
import {
  GMAIL_ANDROID_CLIENT_ID,
  GMAIL_DISCOVERY,
  GMAIL_REDIRECT_URI,
  GMAIL_SCOPES,
  storeGmailToken,
  takePendingGmailAuth,
} from '../src/gmail/gmailAuth'
import { syncGmailOrders } from '../src/gmail/gmailSync'
import { colors, radii } from '../src/dashboard/theme'

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

export default function GmailOAuthRedirect() {
  const params = useLocalSearchParams<{ code?: string | string[]; state?: string | string[]; error?: string | string[] }>()
  const router = useRouter()
  const [message, setMessage] = useState('Connecting Gmail…')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    void (async () => {
      try {
        const error = first(params.error)
        if (error) throw new Error(`Google sign-in failed: ${error}`)
        const code = first(params.code)
        const state = first(params.state)
        const pending = await takePendingGmailAuth()
        if (!code || !state || !pending || pending.state !== state) throw new Error('Google sign-in response could not be verified. Please try again.')

        const token = await AuthSession.exchangeCodeAsync({
          clientId: GMAIL_ANDROID_CLIENT_ID,
          code,
          redirectUri: GMAIL_REDIRECT_URI,
          scopes: GMAIL_SCOPES,
          extraParams: { code_verifier: pending.codeVerifier },
        }, GMAIL_DISCOVERY)
        await storeGmailToken({
          accessToken: token.accessToken,
          expiresAt: (token.issuedAt + (token.expiresIn ?? 3600)) * 1000,
          refreshToken: token.refreshToken,
        })

        setMessage('Scanning recent food orders…')
        const result = await syncGmailOrders(await getDb(), token.accessToken)
        setMessage(`Imported ${result.imported} new meal${result.imported === 1 ? '' : 's'}.`)
        setTimeout(() => router.replace('/'), 900)
      } catch (error) {
        setFailed(true)
        setMessage(error instanceof Error ? error.message : 'Gmail connection failed.')
      }
    })()
  }, [params.code, params.error, params.state, router])

  return (
    <View style={styles.screen}>
      {!failed ? <ActivityIndicator color={colors.orange} /> : null}
      <Text style={styles.message}>{message}</Text>
      {failed ? <Pressable accessibilityRole="button" onPress={() => router.replace('/')} style={styles.button}><Text style={styles.buttonText}>Back to home</Text></Pressable> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, backgroundColor: colors.bg },
  message: { marginTop: 14, color: colors.text, fontSize: 16, textAlign: 'center' },
  button: { marginTop: 18, borderRadius: radii.button, backgroundColor: colors.orange, paddingHorizontal: 18, paddingVertical: 12 },
  buttonText: { color: '#1a1205', fontSize: 14, fontWeight: '700' },
})
