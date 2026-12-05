import { useEffect } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Animated, { useAnimatedProps, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated'
import Svg, { Circle, Polyline } from 'react-native-svg'
import type { DayValue, RoutePoint } from '../domain/health'
import { colors } from './theme'

const AnimatedPolyline = Animated.createAnimatedComponent(Polyline)
const AnimatedCircle = Animated.createAnimatedComponent(Circle)

const WEEKDAY = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

/** Apple Health-style bar strip; the last bar (today) gets the full accent color. */
export function BarChart({ series, color, height = 56 }: { series: DayValue[]; color: string; height?: number }) {
  const max = Math.max(1, ...series.map((d) => d.value))
  return (
    <View style={styles.chartRow}>
      {series.map((d, i) => {
        const isToday = i === series.length - 1
        const barHeight = Math.max(3, Math.round((d.value / max) * height))
        return (
          <View key={d.dayStart} style={styles.barSlot}>
            <View style={[styles.barTrack, { height }]}>
              <View style={[styles.bar, { height: barHeight, backgroundColor: isToday ? color : color + '66' }]} />
            </View>
            <Text style={[styles.barLabel, isToday && { color }]}>{WEEKDAY[new Date(d.dayStart).getDay()]}</Text>
          </View>
        )
      })}
    </View>
  )
}

function traceGeometry(route: RoutePoint[], width: number, height: number) {
  const displayRoute = route.length < 8 ? route : route.map((point, index) => {
    if (index === 0 || index === route.length - 1) return point
    const nearby = route.slice(Math.max(0, index - 2), Math.min(route.length, index + 3))
    return {
      x: nearby.reduce((sum, item) => sum + item.x, 0) / nearby.length,
      y: nearby.reduce((sum, item) => sum + item.y, 0) / nearby.length,
    }
  })
  const xs = displayRoute.map((p) => p.x)
  const ys = displayRoute.map((p) => p.y)
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  const pad = 0.12
  const span = (1 - pad * 2)
  const nx = (x: number) => pad + (maxX > minX ? (x - minX) / (maxX - minX) : 0.5) * span
  const ny = (y: number) => pad + (maxY > minY ? (y - minY) / (maxY - minY) : 0.5) * span
  const pts = displayRoute.map((p) => ({ px: nx(p.x) * width, py: ny(p.y) * height }))
  let length = 0
  for (let i = 1; i < pts.length; i += 1) {
    length += Math.hypot(pts[i]!.px - pts[i - 1]!.px, pts[i]!.py - pts[i - 1]!.py)
  }
  return { points: pts.map((p) => `${p.px.toFixed(1)},${p.py.toFixed(1)}`).join(' '), length: Math.max(1, length), pts }
}

/** Static orange breadcrumb trail. Stretches to full card width via viewBox; strokes stay screen-sized. */
export function RouteTrace({ route, height = 150, strokeWidth = 3 }: { route: RoutePoint[]; height?: number; strokeWidth?: number }) {
  const W = 100
  const H = 52
  const { points, pts } = traceGeometry(route, W, H)
  const start = pts[0]
  const end = pts[pts.length - 1]
  return (
    <Svg width="100%" height={height} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet">
      <Polyline points={points} fill="none" stroke={colors.orange + '2e'} strokeWidth={strokeWidth * 3} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
      <Polyline points={points} fill="none" stroke={colors.orange} strokeWidth={strokeWidth} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
      {start ? <Circle cx={start.px} cy={start.py} r={1.6} fill={colors.orange} /> : null}
      {end ? <Circle cx={end.px} cy={end.py} r={1.3} fill={colors.bg} stroke={colors.orange} strokeWidth={0.5} /> : null}
    </Svg>
  )
}

/** Draw-on trace animation for the detail screen; re-runs whenever replayKey changes. */
export function AnimatedTrace({ route, width, height, strokeWidth = 3, replayKey = 0, duration = 1400 }: { route: RoutePoint[]; width: number; height: number; strokeWidth?: number; replayKey?: number; duration?: number }) {
  const progress = useSharedValue(0)
  const { points, length, pts } = traceGeometry(route, width, height)
  useEffect(() => {
    progress.value = 0
    progress.value = withDelay(250, withTiming(1, { duration }))
  }, [replayKey, route])
  const animatedProps = useAnimatedProps(() => ({ strokeDashoffset: length * (1 - progress.value) }))
  const start = pts[0]
  return (
    <Svg width={width} height={height}>
      <AnimatedPolyline
        points={points}
        fill="none"
        stroke={colors.orange + '2e'}
        strokeWidth={strokeWidth * 3.5}
        strokeLinejoin="round"
        strokeLinecap="round"
        strokeDasharray={[length, length]}
        animatedProps={animatedProps}
      />
      <AnimatedPolyline
        points={points}
        fill="none"
        stroke={colors.orange}
        strokeWidth={strokeWidth}
        strokeLinejoin="round"
        strokeLinecap="round"
        strokeDasharray={[length, length]}
        animatedProps={animatedProps}
      />
      {start ? <Circle cx={start.px} cy={start.py} r={6} fill={colors.orange} /> : null}
    </Svg>
  )
}

/** Apple Fitness-style concentric progress rings, drawn on mount. */
export function ProgressRings({ size = 132, stroke = 11, rings }: { size?: number; stroke?: number; rings: { color: string; progress: number }[] }) {
  const center = size / 2
  return (
    <Svg width={size} height={size}>
      {rings.map((ring, i) => {
        const r = center - stroke / 2 - i * (stroke + 4)
        return <Circle key={`bg-${i}`} cx={center} cy={center} r={r} stroke={ring.color + '2e'} strokeWidth={stroke} fill="none" />
      })}
      {rings.map((ring, i) => {
        const r = center - stroke / 2 - i * (stroke + 4)
        return <Ring key={i} index={i} cx={center} cy={center} r={r} color={ring.color} stroke={stroke} progress={ring.progress} />
      })}
    </Svg>
  )
}

function Ring({ index, cx, cy, r, color, stroke, progress }: { index: number; cx: number; cy: number; r: number; color: string; stroke: number; progress: number }) {
  const value = useSharedValue(0)
  const circumference = 2 * Math.PI * r
  useEffect(() => {
    value.value = withDelay(150 + index * 150, withTiming(Math.min(1, Math.max(0.02, progress)), { duration: 900 }))
  }, [progress])
  const animatedProps = useAnimatedProps(() => ({ strokeDashoffset: circumference * (1 - value.value) }))
  return (
    <AnimatedCircle
      cx={cx} cy={cy} r={r}
      stroke={color} strokeWidth={stroke} fill="none"
      strokeLinecap="round"
      strokeDasharray={[circumference, circumference]}
      animatedProps={animatedProps}
      transform={`rotate(-90 ${cx} ${cy})`}
    />
  )
}

/** Horizontal macro bar that animates its fill width. */
export function MacroBar({ label, grams, total, color }: { label: string; grams: number; total: number; color: string }) {
  const pct = Math.min(1, total > 0 ? grams / total : 0)
  const fill = useSharedValue(0)
  useEffect(() => {
    fill.value = withDelay(200, withTiming(pct, { duration: 700 }))
  }, [pct])
  const style = useAnimatedStyle(() => ({ width: `${Math.max(2, fill.value * 100)}%` }))
  return (
    <View style={styles.macroRow}>
      <Text style={styles.macroLabel}>{label}</Text>
      <View style={styles.macroTrack}>
        <Animated.View style={[styles.macroFill, style, { backgroundColor: color }]} />
      </View>
      <Text style={styles.macroGrams}>{Math.round(grams)}g</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  chartRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  barSlot: { flex: 1, alignItems: 'center' },
  barTrack: { width: 12, borderRadius: 6, backgroundColor: colors.border, justifyContent: 'flex-end', overflow: 'hidden' },
  bar: { width: 12, borderRadius: 6 },
  barLabel: { marginTop: 7, color: colors.textFaint, fontSize: 10, fontWeight: '700' },
  macroRow: { flexDirection: 'row', alignItems: 'center', marginTop: 10 },
  macroLabel: { width: 58, color: colors.textDim, fontSize: 12, fontWeight: '600' },
  macroTrack: { flex: 1, height: 6, borderRadius: 3, backgroundColor: colors.border, overflow: 'hidden' },
  macroFill: { height: 6, borderRadius: 3 },
  macroGrams: { width: 42, textAlign: 'right', color: colors.text, fontSize: 12, fontWeight: '600' },
})
