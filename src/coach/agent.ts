import { createAzure } from '@ai-sdk/azure'
import { DirectChatTransport, ToolLoopAgent, tool, type InferAgentUIMessage } from 'ai'
import { fetch as expoFetch } from 'expo/fetch'
import { z } from 'zod'
import { getDb } from '../db/database'
import {
  confirmPendingNutritionEntry,
  deleteNutritionEntry,
  dismissInsight,
  getActivity,
  getDailySummary,
  getNutritionEntry,
  getUserGoals,
  getWellbeingTrend,
  insertManualActivity,
  insertNutritionEntry,
  listActivities,
  listInsights,
  listNutritionEntries,
  listYogaSessions,
  setUserGoal,
  updateNutritionEntry,
} from '../db/records'
import type { AzureConfig } from './config'

type AppRouter = { push: (href: '/session' | '/track') => void }

const activityTypeSchema = z.enum(['walk', 'run', 'hike', 'yoga', 'sleep'])
const metricSchema = z.enum(['steps', 'active_energy', 'resting_heart_rate'])

function normalizeAzureBaseURL(endpoint: string): string {
  const trimmed = endpoint.replace(/\/+$/, '')
  if (trimmed.endsWith('/openai/v1') || trimmed.endsWith('/openai')) return trimmed
  try {
    // The provider appends `/v1` itself for classic *.openai.azure.com endpoints.
    if (new URL(trimmed).hostname.endsWith('.openai.azure.com')) return `${trimmed}/openai`
  } catch {
    // Malformed override URLs fall through to the deploymentless default shape.
  }
  return `${trimmed}/openai/v1`
}

/** Creates the on-device agent; every data operation goes through the record layer. */
export function createCoachAgent(config: AzureConfig, router: AppRouter) {
  const azure = createAzure({
    apiKey: config.apiKey,
    // This AIServices endpoint is deploymentless: pass the catalog model name directly.
    baseURL: normalizeAzureBaseURL(config.endpoint),
    useDeploymentBasedUrls: false,
    // Expo's fetch implementation exposes a streaming ReadableStream on native.
    fetch: expoFetch as typeof fetch,
  })

  return new ToolLoopAgent({
    model: azure(config.model),
    // TODO(#36): Replace this neutral placeholder with the product coach personality.
    instructions: 'You are a neutral health coach. Use the available tools for personal data and logged changes. Be concise, explain that meal-photo values are estimates, and do not diagnose medical conditions.',
    tools: {
      getDailySummary: tool({
        description: 'Get move calories, steps, sleep minutes, and meal calories for one day.',
        inputSchema: z.object({ dateISO: z.string().optional() }),
        execute: async ({ dateISO }: any) => getDailySummary(await getDb(), dateISO),
      }),
      listMeals: tool({
        description: 'List meals from the most recent number of days.',
        inputSchema: z.object({ days: z.number().int().min(1).max(90).optional() }),
        execute: async ({ days }: any) => listNutritionEntries(await getDb(), days),
      }),
      getMeal: tool({
        description: 'Get one meal by id.',
        inputSchema: z.object({ id: z.string() }),
        execute: async ({ id }: any) => getNutritionEntry(await getDb(), id),
      }),
      listActivities: tool({
        description: 'List recent activities, optionally limited to one activity type.',
        inputSchema: z.object({ days: z.number().int().min(1).max(90).optional(), type: activityTypeSchema.optional() }),
        execute: async ({ days, type }: any) => listActivities(await getDb(), days, type),
      }),
      getActivity: tool({
        description: 'Get one activity by id.',
        inputSchema: z.object({ id: z.string() }),
        execute: async ({ id }: any) => getActivity(await getDb(), id),
      }),
      listYogaSessions: tool({
        description: 'List yoga sessions, including their saved session meta highlights.',
        inputSchema: z.object({ days: z.number().int().min(1).max(90).optional() }),
        execute: async ({ days }: any) => listYogaSessions(await getDb(), days),
      }),
      getWellbeingTrend: tool({
        description: 'Get an ordered metric_samples series for a wellbeing metric.',
        inputSchema: z.object({ metric: metricSchema, days: z.number().int().min(1).max(90).optional() }),
        execute: async ({ metric, days }: any) => getWellbeingTrend(await getDb(), metric, days),
      }),
      getGoals: tool({
        description: 'Get the user health goals.',
        inputSchema: z.object({}),
        execute: async () => getUserGoals(await getDb()),
      }),
      listInsights: tool({
        description: 'List currently visible coaching insights.',
        inputSchema: z.object({}),
        execute: async () => listInsights(await getDb()),
      }),
      logMeal: tool({
        description: 'Immediately save a meal. For meal photos, use visually estimated values and source photo.',
        inputSchema: z.object({
          name: z.string().min(1), calories: z.number().min(0), proteinG: z.number().min(0).optional(), carbsG: z.number().min(0).optional(), fatG: z.number().min(0).optional(),
          restaurant: z.string().nullable().optional(), platform: z.enum(['swiggy', 'zomato']).nullable().optional(),
          items: z.array(z.object({ name: z.string(), calories: z.number().min(0) })).optional(), confidence: z.number().min(0).max(1).optional(), source: z.enum(['manual', 'photo']).optional(),
        }),
        execute: async (input: any) => insertNutritionEntry(await getDb(), {
          name: input.name, calories: Math.round(input.calories), proteinG: input.proteinG ?? 0, carbsG: input.carbsG ?? 0, fatG: input.fatG ?? 0,
          restaurant: input.restaurant ?? null, platform: input.platform ?? null, items: input.items ?? [{ name: input.name, calories: Math.round(input.calories) }],
          confidence: input.confidence ?? 1, source: input.source ?? 'manual', status: 'confirmed', meta: null,
        }),
      }),
      updateMeal: tool({
        description: 'Immediately update an existing meal with corrected values.',
        inputSchema: z.object({ id: z.string(), name: z.string().optional(), restaurant: z.string().nullable().optional(), calories: z.number().min(0).optional(), proteinG: z.number().min(0).optional(), carbsG: z.number().min(0).optional(), fatG: z.number().min(0).optional() }),
        execute: async ({ id, ...patch }: any) => {
          const db = await getDb()
          const current = await getNutritionEntry(db, id)
          if (!current) return { error: 'Meal not found' }
          await updateNutritionEntry(db, id, {
            name: patch.name ?? current.name, restaurant: patch.restaurant === undefined ? current.restaurant : patch.restaurant,
            calories: patch.calories ?? current.calories, proteinG: patch.proteinG ?? current.proteinG, carbsG: patch.carbsG ?? current.carbsG, fatG: patch.fatG ?? current.fatG,
          })
          return getNutritionEntry(db, id)
        },
      }),
      deleteMeal: tool({
        description: 'Immediately delete a meal by id.',
        inputSchema: z.object({ id: z.string() }),
        execute: async ({ id }: any) => { await deleteNutritionEntry(await getDb(), id); return { id, deleted: true } },
      }),
      logActivity: tool({
        description: 'Immediately save a manually logged activity.',
        inputSchema: z.object({ type: activityTypeSchema, title: z.string().min(1), durationS: z.number().int().min(0), distanceM: z.number().min(0).nullable().optional(), calories: z.number().min(0).optional(), points: z.number().min(0).optional(), note: z.string().nullable().optional(), startedAt: z.number().optional() }),
        execute: async (input: any) => insertManualActivity(await getDb(), {
          type: input.type, title: input.title, startedAt: input.startedAt ?? Date.now(), durationS: input.durationS, distanceM: input.distanceM ?? null,
          calories: Math.round(input.calories ?? 0), points: Math.round(input.points ?? 0), note: input.note ?? null, route: null, meta: null,
        }),
      }),
      setGoal: tool({
        description: 'Immediately set a numeric goal.',
        inputSchema: z.object({ key: z.string().min(1), value: z.number().min(0) }),
        execute: async ({ key, value }: any) => { await setUserGoal(await getDb(), key, value); return { key, value } },
      }),
      dismissInsight: tool({
        description: 'Immediately dismiss an insight.',
        inputSchema: z.object({ id: z.string() }),
        execute: async ({ id }: any) => { await dismissInsight(await getDb(), id); return { id, dismissed: true } },
      }),
      confirmPendingMeal: tool({
        description: 'Immediately confirm a pending meal, optionally applying a correction first.',
        inputSchema: z.object({ id: z.string(), patch: z.object({ name: z.string().optional(), restaurant: z.string().nullable().optional(), calories: z.number().min(0).optional(), proteinG: z.number().min(0).optional(), carbsG: z.number().min(0).optional(), fatG: z.number().min(0).optional() }).optional() }),
        execute: async ({ id, patch }: any) => confirmPendingNutritionEntry(await getDb(), id, patch),
      }),
      startYogaSession: tool({
        description: 'Open the guided yoga session now.',
        inputSchema: z.object({}),
        execute: async () => { router.push('/session'); return 'Opening your guided yoga session.' },
      }),
      startActivityTracking: tool({
        description: 'Open run or walk GPS activity tracking now.',
        inputSchema: z.object({ type: z.enum(['run', 'walk']) }),
        execute: async ({ type }: any) => { router.push('/track'); return `Opening ${type} tracking.` },
      }),
    },
  })
}

export type CoachUIMessage = InferAgentUIMessage<ReturnType<typeof createCoachAgent>>

export function createCoachTransport(config: AzureConfig, router: AppRouter) {
  return new DirectChatTransport({ agent: createCoachAgent(config, router) })
}
