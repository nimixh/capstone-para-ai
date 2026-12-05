import AsyncStorage from '@react-native-async-storage/async-storage'
import * as AuthSession from 'expo-auth-session'

const TOKEN_KEY = 'capstone-gmail-token-v1'
const PENDING_AUTH_KEY = 'capstone-gmail-pending-auth-v1'

export const GMAIL_ANDROID_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_OAUTH_CLIENT_ID
  ?? '106434984157-bdns933qshjr4r66ic7m67jm65hb4222.apps.googleusercontent.com'
export const GMAIL_REDIRECT_URI = 'yogacoach://oauthredirect'

export const GMAIL_DISCOVERY: AuthSession.DiscoveryDocument = {
  authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenEndpoint: 'https://oauth2.googleapis.com/token',
  revocationEndpoint: 'https://oauth2.googleapis.com/revoke',
}

export const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'openid',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
]

export type StoredGmailToken = { accessToken: string; expiresAt: number; refreshToken?: string }
export type PendingGmailAuth = { state: string; codeVerifier: string }

export async function storePendingGmailAuth(auth: PendingGmailAuth): Promise<void> {
  await AsyncStorage.setItem(PENDING_AUTH_KEY, JSON.stringify(auth))
}

export async function takePendingGmailAuth(): Promise<PendingGmailAuth | null> {
  const raw = await AsyncStorage.getItem(PENDING_AUTH_KEY)
  await AsyncStorage.removeItem(PENDING_AUTH_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<PendingGmailAuth>
    return typeof parsed.state === 'string' && typeof parsed.codeVerifier === 'string'
      ? { state: parsed.state, codeVerifier: parsed.codeVerifier }
      : null
  } catch {
    return null
  }
}

export async function loadGmailToken(): Promise<StoredGmailToken | null> {
  try {
    const raw = await AsyncStorage.getItem(TOKEN_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredGmailToken>
    if (typeof parsed.accessToken !== 'string' || typeof parsed.expiresAt !== 'number') return null
    return { accessToken: parsed.accessToken, expiresAt: parsed.expiresAt, refreshToken: parsed.refreshToken }
  } catch {
    return null
  }
}

export async function storeGmailToken(token: StoredGmailToken): Promise<void> {
  await AsyncStorage.setItem(TOKEN_KEY, JSON.stringify(token))
}

export async function clearGmailToken(): Promise<void> {
  await AsyncStorage.removeItem(TOKEN_KEY)
}

/** Returns a still-valid access token, refreshing it once if it expired and a refresh token was granted. */
export async function ensureGmailAccessToken(): Promise<string | null> {
  const stored = await loadGmailToken()
  if (!stored) return null
  if (stored.expiresAt > Date.now() + 60_000) return stored.accessToken
  if (stored.refreshToken) {
    try {
      const refreshed = await AuthSession.refreshAsync(
        { clientId: GMAIL_ANDROID_CLIENT_ID, refreshToken: stored.refreshToken },
        GMAIL_DISCOVERY,
      )
      const token = { accessToken: refreshed.accessToken, expiresAt: Date.now() + (refreshed.expiresIn ?? 3600) * 1000, refreshToken: stored.refreshToken }
      await storeGmailToken(token)
      return token.accessToken
    } catch {
      await clearGmailToken()
      return null
    }
  }
  await clearGmailToken()
  return null
}
