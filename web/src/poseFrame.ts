import type { NormalizedLandmark } from '@mediapipe/tasks-vision'

export const BODY_LANDMARKS = [11, 12, 23, 24, 25, 26, 27, 28]
export const FEATURE_CONFIDENCE_MIN = 0.58

export type PoseName = 'mountain' | 'chair' | 'warrior_ii_left' | 'warrior_ii_right' | 'unknown'

export type FeatureKey =
  | 'leftKneeAngle'
  | 'rightKneeAngle'
  | 'leftWristElevation'
  | 'rightWristElevation'
  | 'armHeightSymmetry'
  | 'leftElbowElevation'
  | 'rightElbowElevation'
  | 'elbowHeightSymmetry'
  | 'torsoLateralOffset'
  | 'torsoLean'
  | 'stanceWidth'
  | 'armSpan'
  | 'elbowSpan'


export type Feature = {
  value: number
  confidence: number
  unit: '°' | '× shoulder width'
}

export type Features = Record<FeatureKey, Feature>

export type Range = readonly [number, number]
export type ProfileRule = {
  key: FeatureKey
  label: string
  body: string
  range: Range
}
export type PoseProfile = {
  label: string
  rules: ProfileRule[]
}


export const POSE_RANGES = {
  mountain: {
    knees: [155, 180] as Range,
    maxWristElevation: 0.35,
    stance: [0.3, 2.0] as Range,
  },
  chair: {
    entryKnees: [90, 172] as Range,
    maxTargetKnee: 165,
    minWristElevation: 0.45,
    maxArmAsymmetry: 0.7,
  },
  warrior: {
    bentKnee: [95, 155] as Range,
    straightKnee: [150, 180] as Range,
    minStance: 1.3,
    horizontalElbowElevation: [-0.45, 0.45] as Range,
    maxElbowAsymmetry: 0.55,
    minElbowSpan: 1.4,
  },
}

/* Target profiles intentionally use only evidence available from a frontal 2D view. */
export const TARGET_PROFILES: Record<Exclude<PoseName, 'unknown'>, PoseProfile> = {
  mountain: {
    label: 'Mountain',
    rules: [
      { key: 'leftKneeAngle', label: 'knee angle', body: 'left', range: [155, 180] },
      { key: 'rightKneeAngle', label: 'knee angle', body: 'right', range: [155, 180] },
      { key: 'leftWristElevation', label: 'wrist elevation', body: 'left', range: [-2.5, 0.35] },
      { key: 'rightWristElevation', label: 'wrist elevation', body: 'right', range: [-2.5, 0.35] },
      { key: 'stanceWidth', label: 'stance width', body: 'body', range: [0.3, 2.0] },
    ],
  },
  chair: {
    label: 'Chair',
    rules: [
      { key: 'leftKneeAngle', label: 'knee angle', body: 'left', range: [90, 165] },
      { key: 'rightKneeAngle', label: 'knee angle', body: 'right', range: [90, 165] },
      { key: 'leftWristElevation', label: 'wrist elevation', body: 'left', range: [0.45, 3] },
      { key: 'rightWristElevation', label: 'wrist elevation', body: 'right', range: [0.45, 3] },
      { key: 'armHeightSymmetry', label: 'arm-height symmetry', body: 'arms', range: [-0.7, 0.7] },
      { key: 'stanceWidth', label: 'stance width', body: 'body', range: [0.45, 2.6] },
      { key: 'torsoLateralOffset', label: 'torso lateral offset', body: 'body', range: [-0.45, 0.45] },
    ],
  },
  warrior_ii_left: {
    label: 'Warrior II — left',
    rules: [
      { key: 'leftKneeAngle', label: 'knee angle', body: 'left', range: [95, 155] },
      { key: 'rightKneeAngle', label: 'knee angle', body: 'right', range: [150, 180] },
      { key: 'stanceWidth', label: 'stance width', body: 'body', range: [1.3, 4.5] },
      { key: 'leftElbowElevation', label: 'elbow elevation', body: 'left', range: [-0.45, 0.45] },
      { key: 'rightElbowElevation', label: 'elbow elevation', body: 'right', range: [-0.45, 0.45] },
      { key: 'elbowHeightSymmetry', label: 'elbow-height symmetry', body: 'arms', range: [-0.55, 0.55] },
      { key: 'elbowSpan', label: 'elbow span', body: 'arms', range: [1.4, 4] },
      { key: 'torsoLateralOffset', label: 'torso lateral offset', body: 'body', range: [-0.55, 0.55] },
    ],
  },
  warrior_ii_right: {
    label: 'Warrior II — right',
    rules: [
      { key: 'rightKneeAngle', label: 'knee angle', body: 'right', range: [95, 155] },
      { key: 'leftKneeAngle', label: 'knee angle', body: 'left', range: [150, 180] },
      { key: 'stanceWidth', label: 'stance width', body: 'body', range: [1.3, 4.5] },
      { key: 'leftElbowElevation', label: 'elbow elevation', body: 'left', range: [-0.45, 0.45] },
      { key: 'rightElbowElevation', label: 'elbow elevation', body: 'right', range: [-0.45, 0.45] },
      { key: 'elbowHeightSymmetry', label: 'elbow-height symmetry', body: 'arms', range: [-0.55, 0.55] },
      { key: 'elbowSpan', label: 'elbow span', body: 'arms', range: [1.4, 4] },
      { key: 'torsoLateralOffset', label: 'torso lateral offset', body: 'body', range: [-0.55, 0.55] },
    ],
  },
}


export function bodyVisibility(landmarks: NormalizedLandmark[]) {
  const visible = BODY_LANDMARKS.filter((index) => landmarkConfidence(landmarks[index]) >= 0.45).length
  return visible / BODY_LANDMARKS.length
}


export function landmarkConfidence(point: NormalizedLandmark | undefined) {
  if (!point || point.x < -0.05 || point.x > 1.05 || point.y < -0.05 || point.y > 1.05) return 0
  return point.visibility ?? 0
}

export function minimumConfidence(points: (NormalizedLandmark | undefined)[]) {
  return Math.min(...points.map(landmarkConfidence))
}

export function distance(a: NormalizedLandmark, b: NormalizedLandmark) {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

export function angleAt(a: NormalizedLandmark, joint: NormalizedLandmark, b: NormalizedLandmark) {
  const first = { x: a.x - joint.x, y: a.y - joint.y }
  const second = { x: b.x - joint.x, y: b.y - joint.y }
  const denominator = Math.hypot(first.x, first.y) * Math.hypot(second.x, second.y)
  if (denominator < 0.0001) return 0
  const cosine = Math.max(-1, Math.min(1, (first.x * second.x + first.y * second.y) / denominator))
  return (Math.acos(cosine) * 180) / Math.PI
}

export function calculateFeatures(landmarks: NormalizedLandmark[]): Features {
  const leftShoulder = landmarks[11]
  const rightShoulder = landmarks[12]
  const leftHip = landmarks[23]
  const rightHip = landmarks[24]
  const leftKnee = landmarks[25]
  const rightKnee = landmarks[26]
  const leftAnkle = landmarks[27]
  const rightAnkle = landmarks[28]
  const leftWrist = landmarks[15]
  const rightWrist = landmarks[16]
  const leftElbow = landmarks[13]
  const rightElbow = landmarks[14]
  const shoulderConfidence = minimumConfidence([leftShoulder, rightShoulder])
  const shoulderWidth = distance(leftShoulder, rightShoulder)
  const scaleConfidence = shoulderWidth >= 0.05 ? shoulderConfidence : 0
  const normalized = (value: number, confidence: number): Feature => ({
    value: shoulderWidth >= 0.05 ? value / shoulderWidth : 0,
    confidence: Math.min(confidence, scaleConfidence),
    unit: '× shoulder width',
  })

  const leftWristElevation = normalized(
    leftShoulder.y - leftWrist.y,
    minimumConfidence([leftShoulder, rightShoulder, leftWrist]),
  )
  const rightWristElevation = normalized(
    rightShoulder.y - rightWrist.y,
    minimumConfidence([leftShoulder, rightShoulder, rightWrist]),
  )
  const leftElbowElevation = normalized(
    leftShoulder.y - leftElbow.y,
    minimumConfidence([leftShoulder, rightShoulder, leftElbow]),
  )
  const rightElbowElevation = normalized(
    rightShoulder.y - rightElbow.y,
    minimumConfidence([leftShoulder, rightShoulder, rightElbow]),
  )
  const shoulderCenter = { x: (leftShoulder.x + rightShoulder.x) / 2, y: (leftShoulder.y + rightShoulder.y) / 2 }
  const hipCenter = { x: (leftHip.x + rightHip.x) / 2, y: (leftHip.y + rightHip.y) / 2 }
  const torsoConfidence = minimumConfidence([leftShoulder, rightShoulder, leftHip, rightHip])

  return {
    leftKneeAngle: {
      value: angleAt(leftHip, leftKnee, leftAnkle),
      confidence: minimumConfidence([leftHip, leftKnee, leftAnkle]),
      unit: '°',
    },
    rightKneeAngle: {
      value: angleAt(rightHip, rightKnee, rightAnkle),
      confidence: minimumConfidence([rightHip, rightKnee, rightAnkle]),
      unit: '°',
    },
    leftWristElevation,
    rightWristElevation,
    armHeightSymmetry: {
      value: leftWristElevation.value - rightWristElevation.value,
      confidence: Math.min(leftWristElevation.confidence, rightWristElevation.confidence),
      unit: '× shoulder width',
    },
    leftElbowElevation,
    rightElbowElevation,
    elbowHeightSymmetry: {
      value: leftElbowElevation.value - rightElbowElevation.value,
      confidence: Math.min(leftElbowElevation.confidence, rightElbowElevation.confidence),
      unit: '× shoulder width',
    },
    torsoLateralOffset: normalized(
      shoulderCenter.x - hipCenter.x,
      torsoConfidence,
    ),
    torsoLean: {
      value: (Math.atan2(shoulderCenter.x - hipCenter.x, hipCenter.y - shoulderCenter.y) * 180) / Math.PI,
      confidence: torsoConfidence,
      unit: '°',
    },
    stanceWidth: normalized(
      Math.abs(leftAnkle.x - rightAnkle.x),
      minimumConfidence([leftShoulder, rightShoulder, leftAnkle, rightAnkle]),
    ),
    armSpan: normalized(
      Math.abs(leftWrist.x - rightWrist.x),
      minimumConfidence([leftShoulder, rightShoulder, leftWrist, rightWrist]),
    ),
    elbowSpan: normalized(
      Math.abs(leftElbow.x - rightElbow.x),
      minimumConfidence([leftShoulder, rightShoulder, leftElbow, rightElbow]),
    ),
  }
}

export function smoothFeatures(current: Features, previous: Features | null): Features {
  if (!previous) return current
  return Object.fromEntries(
    (Object.keys(current) as FeatureKey[]).map((key) => {
      const next = current[key]
      const before = previous[key]
      return [
        key,
        {
          ...next,
          value: before.value * 0.72 + next.value * 0.28,
          confidence: before.confidence * 0.55 + next.confidence * 0.45,
        },
      ]
    }),
  ) as Features
}

export function inRange(value: number, range: Range) {
  return value >= range[0] && value <= range[1]
}

export function hasFeature(features: Features, key: FeatureKey, range: Range) {
  const feature = features[key]
  return feature.confidence >= FEATURE_CONFIDENCE_MIN && inRange(feature.value, range)
}

export function confidenceFor(features: Features, keys: FeatureKey[]) {
  return Math.min(...keys.map((key) => features[key].confidence))
}

export function classifyPose(features: Features): { pose: PoseName; confidence: number } {
  const chairKeys: FeatureKey[] = [
    'leftKneeAngle',
    'rightKneeAngle',
    'leftWristElevation',
    'rightWristElevation',
    'armHeightSymmetry',
  ]
  if (
    hasFeature(features, 'leftKneeAngle', POSE_RANGES.chair.entryKnees) &&
    hasFeature(features, 'rightKneeAngle', POSE_RANGES.chair.entryKnees) &&
    Math.min(features.leftKneeAngle.value, features.rightKneeAngle.value) <= POSE_RANGES.chair.maxTargetKnee &&
    features.leftWristElevation.confidence >= FEATURE_CONFIDENCE_MIN &&
    features.rightWristElevation.confidence >= FEATURE_CONFIDENCE_MIN &&
    features.leftWristElevation.value >= POSE_RANGES.chair.minWristElevation &&
    features.rightWristElevation.value >= POSE_RANGES.chair.minWristElevation &&
    Math.abs(features.armHeightSymmetry.value) <= POSE_RANGES.chair.maxArmAsymmetry
  ) {
    return { pose: 'chair', confidence: confidenceFor(features, chairKeys) }
  }

  const warriorKeys: FeatureKey[] = [
    'leftKneeAngle',
    'rightKneeAngle',
    'stanceWidth',
    'leftElbowElevation',
    'rightElbowElevation',
    'elbowHeightSymmetry',
    'elbowSpan',
  ]
  const warriorCommon =
    features.stanceWidth.confidence >= FEATURE_CONFIDENCE_MIN &&
    features.stanceWidth.value >= POSE_RANGES.warrior.minStance &&
    hasFeature(features, 'leftElbowElevation', POSE_RANGES.warrior.horizontalElbowElevation) &&
    hasFeature(features, 'rightElbowElevation', POSE_RANGES.warrior.horizontalElbowElevation) &&
    features.elbowHeightSymmetry.confidence >= FEATURE_CONFIDENCE_MIN &&
    Math.abs(features.elbowHeightSymmetry.value) <= POSE_RANGES.warrior.maxElbowAsymmetry &&
    features.elbowSpan.confidence >= FEATURE_CONFIDENCE_MIN &&
    features.elbowSpan.value >= POSE_RANGES.warrior.minElbowSpan

  if (
    warriorCommon &&
    hasFeature(features, 'leftKneeAngle', POSE_RANGES.warrior.bentKnee) &&
    hasFeature(features, 'rightKneeAngle', POSE_RANGES.warrior.straightKnee)
  ) {
    return { pose: 'warrior_ii_left', confidence: confidenceFor(features, warriorKeys) }
  }
  if (
    warriorCommon &&
    hasFeature(features, 'rightKneeAngle', POSE_RANGES.warrior.bentKnee) &&
    hasFeature(features, 'leftKneeAngle', POSE_RANGES.warrior.straightKnee)
  ) {
    return { pose: 'warrior_ii_right', confidence: confidenceFor(features, warriorKeys) }
  }

  const mountainKeys: FeatureKey[] = [
    'leftKneeAngle',
    'rightKneeAngle',
    'leftWristElevation',
    'rightWristElevation',
    'stanceWidth',
  ]
  if (
    hasFeature(features, 'leftKneeAngle', POSE_RANGES.mountain.knees) &&
    hasFeature(features, 'rightKneeAngle', POSE_RANGES.mountain.knees) &&
    hasFeature(features, 'stanceWidth', POSE_RANGES.mountain.stance) &&
    features.leftWristElevation.confidence >= FEATURE_CONFIDENCE_MIN &&
    features.rightWristElevation.confidence >= FEATURE_CONFIDENCE_MIN &&
    features.leftWristElevation.value <= POSE_RANGES.mountain.maxWristElevation &&
    features.rightWristElevation.value <= POSE_RANGES.mountain.maxWristElevation
  ) {
    return { pose: 'mountain', confidence: confidenceFor(features, mountainKeys) }
  }

  return { pose: 'unknown', confidence: 0 }
}


export function outsideRange(value: number, range: Range) {
  if (value < range[0]) return { direction: 'increase' as const, distance: (range[0] - value) / (range[1] - range[0]) }
  if (value > range[1]) return { direction: 'decrease' as const, distance: (value - range[1]) / (range[1] - range[0]) }
  return null
}


export function profileMatch(pose: Exclude<PoseName, 'unknown'>, features: Features) {
  const rules = TARGET_PROFILES[pose].rules
  const eligible = rules.flatMap((rule) => {
    const measurement = features[rule.key]
    if (!measurement || measurement.confidence < FEATURE_CONFIDENCE_MIN) return []
    const outside = outsideRange(measurement.value, rule.range)
    return [{ score: Math.max(0, 1 - (outside?.distance ?? 0) * 1.5), confidence: measurement.confidence }]
  })
  if (eligible.length < rules.length) return null

  const mostLimiting = eligible
    .sort((a, b) => a.score - b.score)
    .slice(0, Math.min(3, eligible.length))
  const weightedScore = mostLimiting.reduce((total, item) => total + item.score * item.confidence, 0)
  const totalConfidence = mostLimiting.reduce((total, item) => total + item.confidence, 0)
  return Math.round((weightedScore / totalConfidence) * 100)
}


/** Local Camera Preview feedback; this never emits Pose Events or starts a session. */
export function assessFraming(landmarks: NormalizedLandmark[] | null) {
  const groups = [
    { label: 'shoulders', indices: [11, 12] },
    { label: 'hips', indices: [23, 24] },
    { label: 'knees', indices: [25, 26] },
    { label: 'ankles', indices: [27, 28] },
    { label: 'wrists', indices: [15, 16] },
  ]
  const missing = groups.filter(group => group.indices.some(index => landmarkConfidence(landmarks?.[index]) < FEATURE_CONFIDENCE_MIN)).map(group => group.label)
  const coverage = landmarks ? bodyVisibility(landmarks) : 0
  return {
    coverage,
    ready: missing.length === 0,
    missing,
    message: !landmarks ? 'Step back so your full body, including your feet, fits in the camera.'
      : missing.length ? `Move back or adjust the camera until both ${missing.join(', ')} are clearly visible.`
      : 'Full body visible. Keep facing the camera.',
  }
}

export function measurePoseFrame(landmarks: NormalizedLandmark[] | null, previousFeatures: Features | null) {
  const framing = assessFraming(landmarks)
  const features = landmarks ? smoothFeatures(calculateFeatures(landmarks), previousFeatures) : {} as Features
  const observation = landmarks && framing.ready ? classifyPose(features) : { pose: 'unknown' as PoseName, confidence: 0 }
  return { framing, features, observation }
}
