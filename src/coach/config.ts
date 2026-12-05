import AsyncStorage from '@react-native-async-storage/async-storage'

export type GeminiConfig = { apiKey: string; model: string }
export type RealtimeConfig = GeminiConfig

export const envGeminiConfig: GeminiConfig = {
  apiKey: process.env.EXPO_PUBLIC_GEMINI_API_KEY ?? '',
  model: process.env.EXPO_PUBLIC_GEMINI_MODEL ?? 'gemini-4-hydrogen',
}
export const envRealtimeConfig: RealtimeConfig = {
  apiKey: process.env.EXPO_PUBLIC_GEMINI_API_KEY ?? '',
  model: process.env.EXPO_PUBLIC_GEMINI_LIVE_MODEL ?? 'gemini-4-live',
}

// New provider-specific keys deliberately ignore old Azure credentials and overrides.
async function loadConfig(key: string, defaults: GeminiConfig): Promise<GeminiConfig> {
  const stored = await AsyncStorage.getItem(key)
  if (!stored) return defaults
  try {
    const parsed: unknown = JSON.parse(stored)
    if (typeof parsed !== 'object' || parsed === null) return defaults
    const override = parsed as Partial<GeminiConfig>
    return {
      apiKey: typeof override.apiKey === 'string' ? override.apiKey.trim() || defaults.apiKey : defaults.apiKey,
      model: typeof override.model === 'string' ? override.model.trim() || defaults.model : defaults.model,
    }
  } catch { return defaults }
}
export const loadGeminiConfig = () => loadConfig('capstone-coach-gemini-v1', envGeminiConfig)
export const saveGeminiConfig = (config: GeminiConfig) => AsyncStorage.setItem('capstone-coach-gemini-v1', JSON.stringify(config))
export const loadRealtimeConfig = () => loadConfig('capstone-session-gemini-live-v1', envRealtimeConfig)
export const saveRealtimeConfig = (config: RealtimeConfig) => AsyncStorage.setItem('capstone-session-gemini-live-v1', JSON.stringify(config))
