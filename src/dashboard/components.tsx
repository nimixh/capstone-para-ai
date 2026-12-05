import { useEffect } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import Animated, { FadeInDown, useAnimatedProps, useSharedValue, withDelay, withTiming } from 'react-native-reanimated'
import type { Insight } from '../domain/health'
import { BrandLogo, Icon } from './icons'
import { colors, radii } from './theme'

const AnimatedTextInput = Animated.createAnimatedComponent(TextInput)

type AnimatedTextProps = { text: string; defaultValue: string }

/** Big numbers that count up to their value instead of popping in. Formatting lives inside the worklet — passing a JS formatter here crashes the UI runtime. */
export function CountUp({ value, delay = 0, duration = 900, style }: { value: number; delay?: number; duration?: number; style?: object }) {
  const current = useSharedValue(0)
  useEffect(() => {
    current.value = 0
    current.value = withDelay(delay, withTiming(value, { duration }))
  }, [value])
  const animatedProps = useAnimatedProps<AnimatedTextProps>(() => {
    'worklet'
    const digits = String(Math.round(current.value))
    let grouped = ''
    for (let i = 0; i < digits.length; i += 1) {
      if (i > 0 && (digits.length - i) % 3 === 0) grouped += ','
      grouped += digits[i]
    }
    return { text: grouped, defaultValue: grouped }
  })
  return (
    <AnimatedTextInput
      editable={false}
      pointerEvents="none"
      underlineColorAndroid="transparent"
      style={[styles.countUpReset, style]}
      animatedProps={animatedProps}
    />
  )
}

/** Real brand logo chip for food entries; falls back to a neutral meal icon. */
export function BrandChip({ platform }: { platform: string | null }) {
  if (platform === 'swiggy' || platform === 'zomato') {
    return <BrandLogo brand={platform} size={36} />
  }
  return (
    <View style={[styles.chip, { backgroundColor: colors.cardAlt }]}>
      <Icon name="nutrition" color={colors.textDim} size={18} />
    </View>
  )
}

export function SectionTitle({ title, detail, onPress }: { title: string; detail?: string; onPress?: () => void }) {
  const inner = (
    <View style={styles.sectionRow}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {detail ? <Text style={styles.sectionDetail}>{detail}{onPress ? ' ›' : ''}</Text> : null}
    </View>
  )
  return onPress ? <Pressable accessibilityRole="button" onPress={onPress}>{inner}</Pressable> : inner
}

/** Card wrapper with a calm, non-bouncy entrance — springs read as "wobbly" in a health app. */
export function AnimatedCard({ index = 0, children, style }: { index?: number; children: React.ReactNode; style?: object }) {
  return (
    <Animated.View entering={FadeInDown.duration(240).delay(Math.min(index * 40, 320))} style={[styles.card, style]}>
      {children}
    </Animated.View>
  )
}

export function InsightCard({ insight, width }: { insight: Insight; width: number }) {
  const accent = insight.category === 'nutrition' ? colors.green : insight.category === 'activity' ? colors.orange : colors.blue
  return (
    <View style={[styles.insightCard, { width }]}>
      <Text style={[styles.insightCategory, { color: accent }]}>{insight.category.toUpperCase()}</Text>
      <Text style={styles.insightTitle}>{insight.title}</Text>
      <Text style={styles.insightBody} numberOfLines={4}>{insight.body}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  countUpReset: { padding: 0, margin: 0, borderWidth: 0, backgroundColor: 'transparent' },
  chip: { width: 36, height: 36, borderRadius: radii.chip, alignItems: 'center', justifyContent: 'center' },
  sectionRow: { marginTop: 28, marginBottom: 12, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  sectionTitle: { color: colors.textDim, fontSize: 13, fontWeight: '700', letterSpacing: 0.9, textTransform: 'uppercase' },
  sectionDetail: { color: colors.textFaint, fontSize: 13 },
  card: { backgroundColor: colors.card, borderRadius: radii.card, padding: 18, borderWidth: 1, borderColor: colors.border },
  insightCard: { backgroundColor: colors.card, borderRadius: radii.card, padding: 18, marginRight: 12, borderWidth: 1, borderColor: colors.border },
  insightCategory: { fontSize: 10, fontWeight: '600', letterSpacing: 1.1 },
  insightTitle: { marginTop: 8, color: colors.text, fontSize: 17, fontWeight: '600' },
  insightBody: { marginTop: 8, color: '#a9a9b1', fontSize: 13, lineHeight: 20 },
})
