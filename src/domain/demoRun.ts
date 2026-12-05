import type { RoutePoint } from './health'

export type DemoRoutePlan = { route: RoutePoint[]; distanceM: number; durationS: number; points: number }

const RUN_KMH = 10.5
const POINTS_PER_KM = 320

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function haversineM(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const rad = Math.PI / 180
  const dLat = (bLat - aLat) * rad
  const dLng = (bLng - aLng) * rad
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2
  return 6371000 * 2 * Math.asin(Math.sqrt(s))
}

/** Builds a closed, GPS-shaped loop route around a real location with normalized x/y for the SVG replay. */
export function generateDemoRoute(center: { latitude: number; longitude: number }, seed = Date.now(), pointCount = 64): DemoRoutePlan {
  const rand = mulberry32(seed)
  const baseRadiusM = 220 + rand() * 180
  const phase = rand() * Math.PI * 2
  const latPerM = 1 / 111320
  const lngPerM = 1 / (111320 * Math.max(0.25, Math.cos((center.latitude * Math.PI) / 180)))
  const raw: Array<{ latitude: number; longitude: number }> = []
  for (let i = 0; i < pointCount; i++) {
    const t = (i / pointCount) * Math.PI * 2
    const wobble = 1 + 0.18 * Math.sin(t * 3 + phase) + 0.08 * Math.sin(t * 5 - phase)
    const radiusM = baseRadiusM * wobble
    raw.push({
      latitude: center.latitude + Math.sin(t) * radiusM * latPerM,
      longitude: center.longitude + Math.cos(t) * radiusM * 1.35 * lngPerM,
    })
  }
  raw.push({ ...raw[0] })

  const lats = raw.map((p) => p.latitude)
  const lngs = raw.map((p) => p.longitude)
  const minLat = Math.min(...lats)
  const maxLat = Math.max(...lats)
  const minLng = Math.min(...lngs)
  const maxLng = Math.max(...lngs)
  const spanLat = Math.max(1e-9, maxLat - minLat)
  const spanLng = Math.max(1e-9, maxLng - minLng)

  const route: RoutePoint[] = raw.map((p) => ({
    x: Number(((p.longitude - minLng) / spanLng).toFixed(5)),
    y: Number((1 - (p.latitude - minLat) / spanLat).toFixed(5)),
    lat: p.latitude,
    lng: p.longitude,
  }))

  let distanceM = 0
  for (let i = 1; i < raw.length; i++) {
    distanceM += haversineM(raw[i - 1].latitude, raw[i - 1].longitude, raw[i].latitude, raw[i].longitude)
  }
  const distanceKm = Math.max(0.3, distanceM / 1000)
  return {
    route,
    distanceM: Math.round(distanceM),
    durationS: Math.round((distanceKm / RUN_KMH) * 3600),
    points: Math.round(distanceKm * POINTS_PER_KM),
  }
}
