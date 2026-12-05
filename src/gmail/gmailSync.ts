import { generateObject } from 'ai'
import { z } from 'zod'
import type { SQLiteDatabase } from 'expo-sqlite'
import { createDemoGemini } from '../coach/geminiModel'
import { loadGeminiConfig } from '../coach/config'
import type { NutritionEntry } from '../domain/health'
import { deleteSeedNutrition, insertGmailNutritionEntry, setSyncCursor } from '../db/records'

const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me'

/** Food-delivery senders scanned in the demo; Gmail matches any of these in the From header. */
const FOOD_SENDERS = ['swiggy.com', 'zomato.com', 'dominos.in', 'dominos.com', 'pizzahut.in', 'eatfit.co', 'faasos.com', 'box8.in']
const SEARCH_WINDOW_DAYS = 30
const AI_BATCH_SIZE = 6

export type GmailSyncResult = {
  scanned: number
  foodOrders: number
  imported: number
  duplicates: number
  skipped: number
}

function searchQuery(): string {
  return `from:(${FOOD_SENDERS.join(' OR ')}) newer_than:${SEARCH_WINDOW_DAYS}d`
}

function base64UrlDecode(value: string): string {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  // Hermes exposes atob on current React Native runtimes.
  const binary = (globalThis as { atob?: (data: string) => string }).atob?.(padded) ?? ''
  try {
    return decodeURIComponent(binary.split('').map((c: string) => `%${(`00${c.charCodeAt(0).toString(16)}`).slice(-2)}`).join(''))
  } catch {
    return binary
  }
}

type GmailPart = {
  mimeType?: string
  body?: { data?: string; size?: number }
  parts?: GmailPart[]
}

function extractBodyText(part: GmailPart): string {
  if (part.mimeType === 'text/plain' && part.body?.data) return base64UrlDecode(part.body.data)
  if (part.parts) {
    for (const child of part.parts) {
      const text = extractBodyText(child)
      if (text) return text
    }
  }
  if (part.mimeType === 'text/html' && part.body?.data) {
    return base64UrlDecode(part.body.data)
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  }
  if (part.body?.data && !part.mimeType?.startsWith('multipart')) return base64UrlDecode(part.body.data)
  return ''
}

async function gmailFetch(token: string, path: string): Promise<unknown> {
  const response = await fetch(`${GMAIL_API}${path}`, { headers: { Authorization: `Bearer ${token}` } })
  if (!response.ok) throw new Error(`Gmail API ${path} failed: ${response.status}`)
  return response.json()
}

async function listOrderMessageIds(token: string): Promise<string[]> {
  const result = await gmailFetch(token, `/messages?q=${encodeURIComponent(searchQuery())}&maxResults=60`) as { messages?: Array<{ id: string }> }
  return (result.messages ?? []).map((m) => m.id)
}

type ScannedEmail = { id: string; subject: string; sender: string; dateHeader: string; bodyText: string }

async function fetchEmail(token: string, id: string): Promise<ScannedEmail> {
  const message = await gmailFetch(token, `/messages/${id}?format=full`) as {
    payload?: GmailPart & { headers?: Array<{ name: string; value: string }> }
  }
  const header = (name: string): string => message.payload?.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? ''
  const payload = message.payload ?? {}
  let bodyText = extractBodyText(payload)
  if (!bodyText && payload.body?.data) bodyText = base64UrlDecode(payload.body.data)
  return { id, subject: header('subject'), sender: header('from'), dateHeader: header('date'), bodyText: bodyText.slice(0, 6000) }
}

const orderBatchSchema = z.object({
  orders: z.array(z.object({
    messageId: z.string(),
    isFoodOrder: z.boolean(),
    platform: z.enum(['swiggy', 'zomato', 'dominos', 'other']).nullable(),
    restaurant: z.string().nullable(),
    items: z.array(z.object({
      name: z.string(),
      calories: z.number().min(0),
      confidence: z.number().min(0).max(1),
    })),
    confidence: z.number().min(0).max(1),
  })),
})

type ParsedOrder = z.infer<typeof orderBatchSchema>['orders'][number]

async function parseOrdersWithAI(emails: ScannedEmail[]): Promise<ParsedOrder[]> {
  const config = await loadGeminiConfig()
  if (!config.apiKey) throw new Error('Gemini model is not configured — save it in Demo tools first.')
  const model = createDemoGemini(config)

  const transcript = emails
    .map((email) => [
      `MESSAGE_ID: ${email.id}`,
      `SUBJECT: ${email.subject}`,
      `FROM: ${email.sender}`,
      `DATE: ${email.dateHeader}`,
      `BODY: ${email.bodyText}`,
    ].join('\n'))
    .join('\n\n-----\n\n')

  const { object } = await generateObject({
    model,
    schema: orderBatchSchema,
    prompt: `You are given raw emails from food-delivery services (Swiggy, Zomato, Domino's, etc). For EACH message decide whether it is an actual completed food order confirmation that contains valid food details (item names and a paid amount). Promotions, offers, newsletters, login codes, and receipts without food details must be marked isFoodOrder=false with no items.
For real orders, list every distinct food item with its name and your best calorie estimate for the whole item portion (kcal), plus a confidence between 0 and 1 for each item and one overall confidence for the order. Set platform to swiggy, zomato, dominos, or other. Echo each message's MESSAGE_ID exactly.

EMAILS:
${transcript}`,
  })

  return object.orders.filter((order) => order.isFoodOrder && order.items.length > 0 && order.confidence >= 0.5)
}

function orderToEntry(order: ParsedOrder, email: ScannedEmail, db: SQLiteDatabase): Promise<NutritionEntry | null> {
  const occurredAt = Number.isNaN(new Date(email.dateHeader).getTime()) ? Date.now() : new Date(email.dateHeader).getTime()
  const platform = order.platform === 'swiggy' || order.platform === 'zomato' || order.platform === 'dominos' ? order.platform : null
  const name = order.restaurant ?? platform ?? 'Food delivery'
  const calories = Math.round(order.items.reduce((sum, item) => sum + item.calories, 0))
  return insertGmailNutritionEntry(db, {
    id: undefined,
    occurredAt,
    name,
    restaurant: order.restaurant ?? null,
    platform,
    calories,
    proteinG: 0,
    carbsG: 0,
    fatG: 0,
    items: order.items.map((item) => ({ name: item.name, calories: Math.round(item.calories), confidence: item.confidence })),
    confidence: order.confidence,
    source: 'gmail',
    status: order.confidence >= 0.7 ? 'confirmed' : 'pending',
    meta: { messageId: order.messageId, sender: email.sender },
    externalId: order.messageId,
  })
}

/**
 * Syncs the last 30 days of food-delivery emails into confirmed/pending nutrition entries.
 * Also removes leftover fake seed meals so the food log only shows real imports.
 */
export async function syncGmailOrders(db: SQLiteDatabase, accessToken: string): Promise<GmailSyncResult> {
  const result: GmailSyncResult = { scanned: 0, foodOrders: 0, imported: 0, duplicates: 0, skipped: 0 }

  const ids = await listOrderMessageIds(accessToken)
  result.scanned = ids.length

  for (let start = 0; start < ids.length; start += AI_BATCH_SIZE) {
    const batchIds = ids.slice(start, start + AI_BATCH_SIZE)
    const emails = await Promise.all(batchIds.map((id) => fetchEmail(accessToken, id)))
    const parsed = await parseOrdersWithAI(emails)
    result.foodOrders += parsed.length

    for (const order of parsed) {
      const email = emails.find((e) => e.id === order.messageId)
      if (!email) { result.skipped += 1; continue }
      const inserted = await orderToEntry(order, email, db)
      if (inserted === null) result.duplicates += 1
      else result.imported += 1
    }
  }

  // Keep showcase meals when Google returns nothing or parsing fails to find an order.
  // Real imports replace the fixtures as soon as at least one order exists.
  if (result.imported > 0 || result.duplicates > 0) await deleteSeedNutrition(db)
  if (ids.length > 0) await setSyncCursor(db, 'gmail', String(Date.now()))
  return result
}
