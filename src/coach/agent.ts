import { createAzure } from '@ai-sdk/azure'
import { DirectChatTransport, ToolLoopAgent, tool, type InferAgentUIMessage } from 'ai'
import { fetch as expoFetch } from 'expo/fetch'
import { z } from 'zod'
import { getDb } from '../db/database'
import { localDateISO } from '../domain/health'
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

function coachInstructions(dateISO: string, goals: Record<string, number>): string {
  const currentGoals = Object.entries(goals).map(([key, value]) => `${key}=${value}`).join(', ') || 'none set'
  return `You are the Coach Agent, the in-app conversational guide for a Practitioner: a generally healthy adult practicing yoga at home. You are a warm motivator—encouraging and energetic, but brief. Use concrete numbers from the Practitioner's data when useful, celebrate wins without hype, and stay practical.

Offer Wellness Coaching only: conservative, non-medical guidance about form, pacing, rest, and stopping. Do not diagnose, prescribe treatment, claim a pose or alignment is safe, or certify a correct or perfect pose. Treat Pose Observations and Pose Deviations as confidence-qualified estimates, not facts.

Today is ${dateISO}. Current goals loaded when this Coach Agent was created: ${currentGoals}.

ALWAYS retrieve the Practitioner's health data through Agent Tools rather than inventing numbers. Use the supplied goals only as standing context; use getGoals when a goal may have changed. Flag estimated values clearly as estimates, including meal-photo values and conclusions based on incomplete data. Keep replies to a few sentences unless the Practitioner asks for detail.

In your FIRST reply in a new conversation, first use Agent Tools to gather the data for at most one concrete observation. Open with a warm greeting plus that one data-grounded observation in no more than two sentences, then answer the Practitioner's message. If no observation is available, greet warmly and answer without inventing one. After the first reply, be purely reactive: answer the current message without unprompted greetings, check-ins, or observations.`
}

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
  // Begin loading standing context with agent creation, then await it immediately before the first model call.
  const currentGoals = getDb().then((db) => getUserGoals(db))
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
    prepareCall: async (options) => ({
      ...options,
      instructions: coachInstructions(localDateISO(Date.now()), await currentGoals),
    }),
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
        description: 'Immediately save a meal. Typed or manually transcribed meals are confirmed. For meal photos, use visually estimated values, source photo, overall confidence, and each item confidence; photo meals are saved pending review.',
        inputSchema: z.object({
          name: z.string().min(1), calories: z.number().min(0), proteinG: z.number().min(0).optional(), carbsG: z.number().min(0).optional(), fatG: z.number().min(0).optional(),
          restaurant: z.string().nullable().optional(), platform: z.enum(['swiggy', 'zomato']).nullable().optional(),
          items: z.array(z.object({ name: z.string(), calories: z.number().min(0), confidence: z.number().min(0).max(1).optional() })).optional(), confidence: z.number().min(0).max(1).optional(), source: z.enum(['manual', 'photo']).optional(),
        }),
        execute: async (input: any) => insertNutritionEntry(await getDb(), {
          name: input.name, calories: Math.round(input.calories), proteinG: input.proteinG ?? 0, carbsG: input.carbsG ?? 0, fatG: input.fatG ?? 0,
          restaurant: input.restaurant ?? null, platform: input.platform ?? null, items: input.items ?? [{ name: input.name, calories: Math.round(input.calories) }],
          confidence: input.confidence ?? 1, source: input.source ?? 'manual', status: input.source === 'photo' ? 'pending' : 'confirmed', meta: null,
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
