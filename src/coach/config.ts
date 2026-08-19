import AsyncStorage from '@react-native-async-storage/async-storage'

const AZURE_OVERRIDE_KEY = 'capstone-coach-azure-v1'

export type AzureConfig = {
  endpoint: string
  apiKey: string
  model: string
}

export const envAzureConfig: AzureConfig = {
  endpoint: process.env.EXPO_PUBLIC_AZURE_OPENAI_ENDPOINT ?? 'https://nimishbadgujar1-2017-resource.cognitiveservices.azure.com/',
  apiKey: process.env.EXPO_PUBLIC_AZURE_OPENAI_API_KEY ?? '',
  model: process.env.EXPO_PUBLIC_AZURE_OPENAI_MODEL ?? 'gpt-5.4-mini',
}

export async function loadAzureConfig(): Promise<AzureConfig> {
  const stored = await AsyncStorage.getItem(AZURE_OVERRIDE_KEY)
  if (!stored) return envAzureConfig
  try {
    const parsed: unknown = JSON.parse(stored)
    if (typeof parsed !== 'object' || parsed === null) return envAzureConfig
    const override = parsed as Partial<AzureConfig>
    return {
      endpoint: override.endpoint?.trim() || envAzureConfig.endpoint,
      apiKey: override.apiKey?.trim() || envAzureConfig.apiKey,
      model: override.model?.trim() || envAzureConfig.model,
    }
  } catch {
    return envAzureConfig
  }
}

export async function saveAzureConfig(config: AzureConfig): Promise<void> {
  await AsyncStorage.setItem(AZURE_OVERRIDE_KEY, JSON.stringify(config))
}

// Azure OpenAI Realtime (WebRTC voice) powers the bundled yoga session engine.
// It is a separate Azure resource from the chat model, so it gets its own config.
const REALTIME_OVERRIDE_KEY = 'capstone-session-realtime-v1'

export type RealtimeConfig = {
  resource: string
  deployment: string
  apiKey: string
}

export const envRealtimeConfig: RealtimeConfig = {
  resource: process.env.EXPO_PUBLIC_AZURE_REALTIME_RESOURCE ?? 'nimishbadgujar1-realtime',
  deployment: process.env.EXPO_PUBLIC_AZURE_REALTIME_DEPLOYMENT ?? 'gpt-realtime',
  apiKey: process.env.EXPO_PUBLIC_AZURE_REALTIME_API_KEY ?? process.env.EXPO_PUBLIC_AZURE_OPENAI_API_KEY ?? '',
}

export async function loadRealtimeConfig(): Promise<RealtimeConfig> {
  const stored = await AsyncStorage.getItem(REALTIME_OVERRIDE_KEY)
  if (!stored) return envRealtimeConfig
  try {
    const parsed: unknown = JSON.parse(stored)
    if (typeof parsed !== 'object' || parsed === null) return envRealtimeConfig
    const override = parsed as Partial<RealtimeConfig>
    return {
      resource: override.resource?.trim() || envRealtimeConfig.resource,
      deployment: override.deployment?.trim() || envRealtimeConfig.deployment,
      apiKey: override.apiKey?.trim() || envRealtimeConfig.apiKey,
    }
  } catch {
    return envRealtimeConfig
  }
}

export async function saveRealtimeConfig(config: RealtimeConfig): Promise<void> {
  await AsyncStorage.setItem(REALTIME_OVERRIDE_KEY, JSON.stringify(config))
}
