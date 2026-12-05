export const DAY_MS = 86_400_000

export type ActivityType = 'walk' | 'run' | 'hike' | 'yoga' | 'sleep' | 'exercise'
export type HealthSource = 'seed' | 'manual' | 'health_connect' | 'gmail' | 'photo' | 'gps' | 'yoga-webview' | 'camera'
export type ActivitySource = HealthSource
/** `x`/`y` support normalized demo traces; GPS imports also retain true coordinates. */
export type RoutePoint = { x: number; y: number; lat?: number; lng?: number }
export type Activity = {
  id: string
  type: ActivityType
  title: string
  startedAt: number
  durationS: number
  distanceM: number | null
  calories: number
  points: number
  note: string | null
  route: RoutePoint[] | null
  source: ActivitySource
  meta: Record<string, unknown> | null
  externalId: string | null
  duplicateOf: string | null
}

export type MetricType = 'steps' | 'active_energy' | 'resting_heart_rate' | 'heart_rate' | 'distance'
export type MetricSample = {
  id: string
  type: MetricType
  value: number
  unit: string
  recordedAt: number
  source: HealthSource
  externalId: string | null
  meta: Record<string, unknown> | null
}

export type NutritionSource = HealthSource
/** One food item inside a meal/order. Macros are tracked at entry level; items carry name, kcal, and an optional estimate confidence. */
export type NutritionItem = { name: string; calories: number; confidence?: number }
export type NutritionEntry = {
  id: string
  occurredAt: number
  name: string
  restaurant: string | null
  platform: 'swiggy' | 'zomato' | 'dominos' | null
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
  items: NutritionItem[]
  confidence: number
  source: NutritionSource
  status: 'pending' | 'confirmed'
  externalId: string | null
  meta: Record<string, unknown> | null
}

export type InsightCategory = 'nutrition' | 'activity' | 'balance'
export type Insight = {
  id: string
  createdAt: number
  category: InsightCategory
  title: string
  body: string
}

export type SeedData = {
  activities: Activity[]
  samples: MetricSample[]
  nutrition: NutritionEntry[]
  insights: Insight[]
}

export const METRIC_UNITS: Record<MetricType, string> = {
  steps: 'steps',
  active_energy: 'kcal',
  resting_heart_rate: 'bpm',
  heart_rate: 'bpm',
  distance: 'm',
}

export function startOfDay(ts: number): number {
  const d = new Date(ts)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** Local-calendar YYYY-MM-DD for an epoch ms (toISOString would shift the date in UTC+ timezones). */
export function localDateISO(ts: number): string {
  const d = new Date(ts)
  const month = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${month}-${day}`
}

export function lastNDays(now: number, n: number): number[] {
  const today = startOfDay(now)
  return Array.from({ length: n }, (_, i) => today - (n - 1 - i) * DAY_MS)
}

export function dailyTotal(samples: MetricSample[], type: MetricType, dayStart: number): number {
  return samples
    .filter((s) => s.type === type && s.recordedAt >= dayStart && s.recordedAt < dayStart + DAY_MS)
    .reduce((sum, s) => sum + s.value, 0)
}

export type DayValue = { dayStart: number; value: number }
export function dailySeries(samples: MetricSample[], type: MetricType, days: number[]): DayValue[] {
  return days.map((dayStart) => ({ dayStart, value: dailyTotal(samples, type, dayStart) }))
}

/** Sleep is assigned to the day it ends, so last night's session appears under today. */
export function sleepFromActivities(activities: Activity[], days: number[]): DayValue[] {
  return days.map((dayStart) => ({
    dayStart,
    value: activities
      .filter((activity) => {
        const endedAt = activity.startedAt + activity.durationS * 1_000
        return activity.type === 'sleep' && endedAt >= dayStart && endedAt < dayStart + DAY_MS
      })
      .reduce((total, activity) => total + activity.durationS / 60, 0),
  }))
}

export function nutritionTotalForDay(entries: NutritionEntry[], dayStart: number): number {
  return entries
    .filter((e) => e.occurredAt >= dayStart && e.occurredAt < dayStart + DAY_MS)
    .reduce((sum, e) => sum + e.calories, 0)
}

export function activitiesForDay(activities: Activity[], dayStart: number): Activity[] {
  return activities.filter((a) => a.startedAt >= dayStart && a.startedAt < dayStart + DAY_MS)
}

/** Deterministic PRNG so the demo seeds identical data after every reseed. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Random-walk polyline in normalized 0..1 coordinates, like a GPS breadcrumb trace. */
export function generateRoute(rand: () => number, pointCount = 22): RoutePoint[] {
  const points: RoutePoint[] = []
  let x = 0.2 + rand() * 0.2
  let y = 0.75 + rand() * 0.15
  let heading = rand() * Math.PI * 2
  points.push({ x, y })
  for (let i = 1; i < pointCount; i += 1) {
    heading += (rand() - 0.5) * Math.PI * 0.9
    const step = 0.05 + rand() * 0.07
    x = Math.min(0.92, Math.max(0.08, x + Math.cos(heading) * step))
    y = Math.min(0.92, Math.max(0.08, y + Math.sin(heading) * step))
    points.push({ x, y })
  }
  return points
}

const WALK_NOTES = [
  '2 stickers down, dropped off package',
  'Took the long way past the lake',
  'Phone-free loop, felt good',
  null,
  null,
  null,
]

const RESTAURANTS: { name: string; platform: 'swiggy' | 'zomato'; dishes: { name: string; kcal: number; protein: number; carbs: number; fat: number }[] }[] = [
  { name: 'Meghana Foods', platform: 'swiggy', dishes: [{ name: 'Boneless chicken biryani', kcal: 680, protein: 34, carbs: 82, fat: 24 }, { name: 'Paneer biryani', kcal: 560, protein: 19, carbs: 78, fat: 18 }] },
  { name: "Haldiram's", platform: 'zomato', dishes: [{ name: 'Rajma chawal', kcal: 510, protein: 18, carbs: 84, fat: 11 }, { name: 'Paneer tikka', kcal: 330, protein: 22, carbs: 14, fat: 20 }] },
  { name: 'A2B - Adyar Ananda Bhavan', platform: 'swiggy', dishes: [{ name: 'Masala dosa', kcal: 390, protein: 9, carbs: 58, fat: 13 }, { name: 'Idli vada combo', kcal: 360, protein: 11, carbs: 54, fat: 12 }] },
  { name: 'EatFit', platform: 'zomato', dishes: [{ name: 'Paneer tikka rice bowl', kcal: 470, protein: 25, carbs: 58, fat: 16 }, { name: 'Dal khichdi', kcal: 410, protein: 17, carbs: 68, fat: 9 }] },
  { name: 'Faasos', platform: 'swiggy', dishes: [{ name: 'Chicken tikka wrap', kcal: 520, protein: 29, carbs: 54, fat: 21 }, { name: 'Paneer bhuna wrap', kcal: 480, protein: 20, carbs: 57, fat: 18 }] },
]

function at(dayStart: number, hour: number, rand: () => number): number {
  return dayStart + Math.round((hour + rand() * 0.9) * 3_600_000)
}

let counter = 0
function uid(prefix: string): string {
  counter += 1
  return `${prefix}-seed-${counter}`
}

/** Two weeks of plausible demo data ending today, generated deterministically. */
export function generateSeedData(now: number, seed = 42): SeedData {
  counter = 0
  const rand = mulberry32(seed)
  const days = lastNDays(now, 14)
  const activities: Activity[] = []
  const samples: MetricSample[] = []
  const nutrition: NutritionEntry[] = []

  for (const dayStart of days) {
    const steps = Math.round(3_200 + rand() * 7_800)
    samples.push({ id: uid('m'), type: 'steps', value: steps, unit: METRIC_UNITS.steps, recordedAt: at(dayStart, 21, rand), source: 'seed', externalId: null, meta: null })
    samples.push({ id: uid('m'), type: 'active_energy', value: Math.round(steps * 0.045 + rand() * 60), unit: METRIC_UNITS.active_energy, recordedAt: at(dayStart, 21, rand), source: 'seed', externalId: null, meta: null })
    const sleepDurationS = Math.round((345 + rand() * 155) * 60)
    activities.push({
      id: uid('a'), type: 'sleep', title: 'Sleep', startedAt: at(dayStart - DAY_MS, 23, rand),
      durationS: sleepDurationS, distanceM: null, calories: 0, points: 0, note: null,
      route: null, source: 'seed', meta: null, externalId: null, duplicateOf: null,
    })
    samples.push({ id: uid('m'), type: 'resting_heart_rate', value: Math.round(57 + rand() * 14), unit: METRIC_UNITS.resting_heart_rate, recordedAt: at(dayStart, 7, rand), source: 'seed', externalId: null, meta: null })

    const isFuture = dayStart > startOfDay(now)
    if (!isFuture && rand() < 0.72) {
      const morning = rand() < 0.5
      const distanceM = Math.round((800 + rand() * 1_700) / 10) * 10
      const durationS = Math.round((distanceM / 1_000 / 4.9) * 3_600 + rand() * 240)
      activities.push({
        id: uid('a'), type: 'walk', title: morning ? 'Morning walk' : 'Afternoon walk',
        startedAt: at(dayStart, morning ? 7 : 16, rand), durationS, distanceM,
        calories: Math.round((distanceM / 1_000) * 52), points: Math.round((distanceM / 1_000) * 265),
        note: WALK_NOTES[Math.floor(rand() * WALK_NOTES.length)] ?? null,
        route: generateRoute(rand), source: 'seed', meta: null, externalId: null, duplicateOf: null,
      })
    }
    if (!isFuture && rand() < 0.28) {
      const distanceM = Math.round((3_000 + rand() * 3_000) / 10) * 10
      const durationS = Math.round((distanceM / 1_000 / 9.2) * 3_600 + rand() * 300)
      activities.push({
        id: uid('a'), type: 'run', title: 'Easy run', startedAt: at(dayStart, 6, rand),
        durationS, distanceM, calories: Math.round((distanceM / 1_000) * 68),
        points: Math.round((distanceM / 1_000) * 320), note: null,
        route: generateRoute(rand), source: 'seed', meta: null, externalId: null, duplicateOf: null,
      })
    }
    if (!isFuture && rand() < 0.4) {
      const durationS = Math.round((14 + rand() * 16) * 60)
      activities.push({
        id: uid('a'), type: 'yoga', title: 'Standing practice', startedAt: at(dayStart, 8, rand),
        durationS, distanceM: null, calories: Math.round((durationS / 60) * 3.2),
        points: Math.round(durationS / 60) * 4, note: null, route: null, source: 'seed',
        meta: { outcome: rand() < 0.8 ? 'completed' : 'ended' }, externalId: null, duplicateOf: null,
      })
    }

    if (!isFuture && rand() < 0.55) {
      const orderCount = rand() < 0.25 ? 2 : 1
      for (let i = 0; i < orderCount; i += 1) {
        const restaurant = RESTAURANTS[Math.floor(rand() * RESTAURANTS.length)]!
        // An order contains 1–3 distinct dishes; the entry aggregates their totals.
        const itemCount = 1 + Math.floor(rand() * Math.min(3, restaurant.dishes.length))
        const picked = new Map<string, (typeof restaurant.dishes)[number]>()
        while (picked.size < itemCount) {
          const d = restaurant.dishes[Math.floor(rand() * restaurant.dishes.length)]!
          picked.set(d.name, d)
        }
        const dishes = [...picked.values()]
        nutrition.push({
          id: uid('n'), occurredAt: at(dayStart, i === 0 ? 13 : 20, rand),
          name: dishes[0]!.name, restaurant: restaurant.name, platform: restaurant.platform,
          calories: dishes.reduce((s, d) => s + d.kcal, 0),
          proteinG: dishes.reduce((s, d) => s + d.protein, 0),
          carbsG: dishes.reduce((s, d) => s + d.carbs, 0),
          fatG: dishes.reduce((s, d) => s + d.fat, 0),
          items: dishes.map((d) => ({ name: d.name, calories: d.kcal })),
          confidence: 0.72 + rand() * 0.23, source: 'seed', status: 'confirmed', externalId: null, meta: null,
        })
      }
    }
  }

  const deliveryDays = days.filter((d) => nutrition.some((e) => e.occurredAt >= d && e.occurredAt < d + DAY_MS)).length
  const walks = activities.filter((a) => a.type === 'walk' || a.type === 'run')
  const walkKm = walks.reduce((sum, a) => sum + (a.distanceM ?? 0), 0) / 1_000
  const createdAt = now
  const insights: Insight[] = [
    {
      id: uid('i'), createdAt, category: 'balance', title: 'Movement vs. delivery balance',
      body: `You logged ${walks.length} walks or runs (${walkKm.toFixed(1)} km) but ordered delivery on ${deliveryDays} of the last 14 days. A short walk after delivery meals keeps the week balanced.`,
    },
    {
      id: uid('i'), createdAt, category: 'nutrition', title: 'Delivery pattern detected',
      body: 'Most orders arrive around lunch or after 8pm, averaging ~520 kcal each. Biryani dinners were your heaviest entries this week.',
    },
    {
      id: uid('i'), createdAt, category: 'activity', title: 'Walking streak forming',
      body: 'You walked on most days this week. Your morning walks average 1.6 km — adding one afternoon loop would match your best week.',
    },
  ]

  return { activities, samples, nutrition, insights }
}
