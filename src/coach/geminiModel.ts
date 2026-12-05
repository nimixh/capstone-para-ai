import { createGoogle } from '@ai-sdk/google'
import { fetch as expoFetch } from 'expo/fetch'
import type { GeminiConfig } from './config'

/** Expo fetch provides streaming responses for the on-device Coach Agent. */
export function createDemoGemini(config: GeminiConfig) {
  return createGoogle({ apiKey: config.apiKey, fetch: expoFetch as typeof fetch })(config.model)
}
