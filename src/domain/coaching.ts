import type { Direction } from './pose'
export type SemanticCue = string
export function semanticCueFor(feature: string, area: string, direction: Direction): SemanticCue { const side = area === 'left' ? 'left' : 'right'; if (feature.includes('Knee')) return direction === 'decrease' ? `bend_${side}_knee_slightly` : `straighten_${side}_leg_slightly`; return 'center_shoulders_over_hips' }
export function naturalGuidanceFor(_pose: string, feature: string, area: string, direction: Direction) { return `${direction === 'increase' ? 'Raise' : 'Lower'} your ${area === 'left' ? 'left' : 'right'} ${feature}.` }
