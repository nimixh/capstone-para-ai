import { Text, View } from 'react-native'
import Svg, { Line, Path, Text as SvgText } from 'react-native-svg'
import type { RunningSessionResult } from '../../shared/runProtocol'
import { colors } from '../dashboard/theme'

export function CadenceChart({ result, width }: { result: RunningSessionResult; width: number }) {
  const valid = result.samples.filter(s => s.cadenceSpm !== null)
  if (valid.length < 2) return <Text style={{ color: colors.textDim, fontSize: 12, lineHeight: 18 }}>Keep a continuous rhythm in view to build a cadence chart.</Text>
  const height = 155, pad = 24
  const values = result.samples.flatMap(s => s.cadenceSpm === null ? [s.targetSpm] : [s.targetSpm, s.cadenceSpm])
  const low = Math.max(0, Math.floor((Math.min(...values) - 10) / 10) * 10)
  const high = Math.ceil((Math.max(...values) + 10) / 10) * 10
  const x = (time: number) => pad + time / Math.max(1, result.durationMs) * (width - pad * 2)
  const y = (spm: number) => height - pad - (spm - low) / Math.max(1, high - low) * (height - pad * 2)
  let drawing = false
  const measured = result.samples.map(s => {
    if (s.cadenceSpm === null) { drawing = false; return '' }
    const part = `${drawing ? 'L' : 'M'}${x(s.elapsedMs)},${y(s.cadenceSpm)}`
    drawing = true; return part
  }).join(' ')
  const target = result.samples.map((s, i) => `${i ? 'L' : 'M'}${x(s.elapsedMs)},${y(s.targetSpm)}`).join(' ')
  return <View accessible accessibilityLabel={`Cadence chart. Average ${result.averageCadenceSpm ?? 'unavailable'} steps per minute. Target starts at ${result.baseTargetSpm}.`}>
    <Svg width={width} height={height}>
      {[low, high].map(v => <Line key={v} x1={pad} x2={width - pad} y1={y(v)} y2={y(v)} stroke={colors.border} />)}
      <Path d={target} fill="none" stroke={colors.orange} strokeWidth={2} strokeDasharray="5 5" />
      <Path d={measured} fill="none" stroke={colors.blue} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
      <SvgText x={2} y={y(high) + 4} fill={colors.textFaint} fontSize={9}>{high}</SvgText>
      <SvgText x={2} y={y(low) + 4} fill={colors.textFaint} fontSize={9}>{low}</SvgText>
      <SvgText x={pad} y={height - 5} fill={colors.textFaint} fontSize={9}>0:00</SvgText>
      <SvgText x={width - pad} y={height - 5} textAnchor="end" fill={colors.textFaint} fontSize={9}>{Math.floor(result.durationMs / 60000)}:{String(Math.floor(result.durationMs / 1000) % 60).padStart(2, '0')}</SvgText>
    </Svg>
    <Text style={{ color: colors.textDim, fontSize: 10 }}>Blue: estimated cadence · Amber: target rhythm · steps/min</Text>
  </View>
}
