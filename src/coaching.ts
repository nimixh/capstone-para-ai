export type CanonicalPoseEventType =
  | 'tracking_lost'
  | 'tracking_restored'
  | 'pose_entered'
  | 'pose_exited'
  | 'pose_hold_completed'
  | 'deviation_started'
  | 'deviation_changed'
  | 'deviation_resolved'

export type SemanticCue =
  | 'bend_left_knee_slightly'
  | 'bend_right_knee_slightly'
  | 'straighten_left_leg_slightly'
  | 'straighten_right_leg_slightly'
  | 'raise_left_arm'
  | 'raise_right_arm'
  | 'lower_left_arm'
  | 'lower_right_arm'
  | 'raise_left_elbow'
  | 'raise_right_elbow'
  | 'lower_left_elbow'
  | 'lower_right_elbow'
  | 'bring_arms_level'
  | 'widen_stance_slightly'
  | 'narrow_stance_slightly'
  | 'extend_arms_wider'
  | 'draw_elbows_inward'
  | 'center_shoulders_over_hips'

export type CoachDeviation = {
  id: string
  target_pose: string
  anatomical_side: string
  feature: string
  metric: string
  current_value: number
  target_range: readonly [number, number]
  direction: 'increase' | 'decrease'
  semantic_cue: SemanticCue
  natural_guidance: string
  normalized_distance: number
  severity: 'mild' | 'moderate' | 'large'
  confidence: number
  persistence_ms: number
  trend: 'improving' | 'steady' | 'worsening'
}

export type CoachContext = {
  sequence: number
  update_reason: 'pose_event' | 'meaningful_movement' | 'hold_milestone' | 'stable_heartbeat' | 'routine_transition'
  trigger_event: {
    type: CanonicalPoseEventType
    at_ms: number
    detail: string
    deviation?: CoachDeviation
  } | null
  session: {
    state: string
    elapsed_ms: number
  }
  routine: {
    round: number
    step: number
    target_pose: string
    pose_introduction: string
    hold_ms: number
    target_hold_ms: number
  }
  tracking: {
    status: 'stable' | 'lost'
    quality: number
  }
  observation: {
    pose: string
    confidence: number
  }
  deviations: CoachDeviation[]
  positive_evidence: string[]
  last_cue: {
    semantic_cue: string | null
    age_ms: number | null
  }
  speech_allowed: boolean
}

export type DeviationEvidence = {
  key: string
  pose: string
  anatomicalArea: string
  featureKey: string
  metric: string
  currentValue: number
  targetRange: readonly [number, number]
  direction: 'increase' | 'decrease'
  normalizedDistance: number
  severity: 'mild' | 'moderate' | 'large'
  confidence: number
  persistenceMs: number
  trend: 'improving' | 'steady' | 'worsening'
}

export function toCoachDeviation(deviation: DeviationEvidence): CoachDeviation {
  return {
    id: deviation.key,
    target_pose: deviation.pose,
    anatomical_side: deviation.anatomicalArea,
    feature: deviation.featureKey,
    metric: deviation.metric,
    current_value: Number(deviation.currentValue.toFixed(3)),
    target_range: deviation.targetRange,
    direction: deviation.direction,
    semantic_cue: semanticCueFor(deviation.featureKey, deviation.anatomicalArea, deviation.direction),
    natural_guidance: naturalGuidanceFor(deviation.pose, deviation.featureKey, deviation.anatomicalArea, deviation.direction),
    normalized_distance: Number(deviation.normalizedDistance.toFixed(3)),
    severity: deviation.severity,
    confidence: Number(deviation.confidence.toFixed(3)),
    persistence_ms: Math.round(deviation.persistenceMs),
    trend: deviation.trend,
  }
}

export function poseIntroduction(pose: string) {
  if (pose === 'chair') {
    return 'For Chair, soften both knees as if sitting back and reach both arms overhead, only as far as comfortable.'
  }
  if (pose === 'warrior_ii_left') {
    return 'For Warrior Two on the left, step wide, reach both arms out at shoulder height, soften the left knee, and keep the right leg long.'
  }
  if (pose === 'warrior_ii_right') {
    return 'For Warrior Two on the right, step wide, reach both arms out at shoulder height, soften the right knee, and keep the left leg long.'
  }
  return 'For Mountain, stand comfortably tall with your arms relaxed and your feet beneath you.'
}

export function rankDeviations(deviations: CoachDeviation[]) {
  const severityWeight = { mild: 1, moderate: 2, large: 3 }
  const trendWeight = { improving: -0.4, steady: 0, worsening: 0.7 }
  return [...deviations]
    .sort((left, right) => {
      const score = (item: CoachDeviation) =>
        severityWeight[item.severity] +
        item.normalized_distance +
        trendWeight[item.trend] +
        item.confidence * 0.25
      return score(right) - score(left)
    })
    .slice(0, 2)
}

function semanticCueFor(feature: string, area: string, direction: 'increase' | 'decrease'): SemanticCue {
  const side = area === 'left' ? 'left' : 'right'
  if (feature === 'leftKneeAngle' || feature === 'rightKneeAngle') {
    return direction === 'decrease'
      ? `bend_${side}_knee_slightly`
      : `straighten_${side}_leg_slightly`
  }
  if (feature === 'leftWristElevation' || feature === 'rightWristElevation') {
    return direction === 'increase' ? `raise_${side}_arm` : `lower_${side}_arm`
  }
  if (feature === 'leftElbowElevation' || feature === 'rightElbowElevation') {
    return direction === 'increase' ? `raise_${side}_elbow` : `lower_${side}_elbow`
  }
  if (feature === 'stanceWidth') return direction === 'increase' ? 'widen_stance_slightly' : 'narrow_stance_slightly'
  if (feature === 'elbowSpan') return direction === 'increase' ? 'extend_arms_wider' : 'draw_elbows_inward'
  if (feature === 'armHeightSymmetry' || feature === 'elbowHeightSymmetry') return 'bring_arms_level'
  return 'center_shoulders_over_hips'
}

function naturalGuidanceFor(pose: string, feature: string, area: string, direction: 'increase' | 'decrease') {
  const side = area === 'left' ? 'left' : 'right'
  if (feature === 'leftKneeAngle' || feature === 'rightKneeAngle') {
    if (direction === 'decrease') {
      return pose === 'chair'
        ? `Soften your ${side} knee a little more, as if settling gently into the chair.`
        : `Soften into your ${side} knee a little more, only as far as comfortable.`
    }
    if (pose === 'chair') return `Come up a little higher out of Chair, easing the bend in your ${side} knee.`
    return `Lengthen your ${side} leg a little more without locking the knee.`
  }
  if (feature === 'leftWristElevation' || feature === 'rightWristElevation') {
    return direction === 'increase'
      ? `Let your ${side} arm reach a little higher while keeping the shoulder relaxed.`
      : `Ease your ${side} arm slightly lower while keeping your reach relaxed.`
  }
  if (feature === 'leftElbowElevation' || feature === 'rightElbowElevation') {
    return direction === 'increase'
      ? `Float your ${side} arm back toward shoulder height.`
      : `Let your ${side} arm settle closer to shoulder height.`
  }
  if (feature === 'stanceWidth') {
    return direction === 'increase'
      ? 'Step your feet a little wider while staying steady.'
      : 'Bring your feet slightly closer together while staying steady.'
  }
  if (feature === 'elbowSpan') {
    return direction === 'increase'
      ? 'Reach outward through both arms to create a little more space across the chest.'
      : 'Soften the reach and draw your elbows slightly inward.'
  }
  if (feature === 'armHeightSymmetry' || feature === 'elbowHeightSymmetry') {
    return 'Bring both arms a little closer to the same height.'
  }
  return 'Bring your shoulders gently back over your hips and keep the torso easy.'
}
