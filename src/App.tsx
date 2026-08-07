import {
  FilesetResolver,
  PoseLandmarker,
  type NormalizedLandmark,
} from '@mediapipe/tasks-vision'
import { useEffect, useRef, useState } from 'react'

const WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.0.1/wasm'
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'

const BODY_LANDMARKS = [11, 12, 23, 24, 25, 26, 27, 28]
const DELTA_LANDMARKS = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]
const LEFT_LANDMARKS = new Set([11, 13, 15, 23, 25, 27, 29, 31])
const LEAVE_TIMEOUT_MS = 30_000
const POSE_STABILITY_MS = 900
const DEVIATION_PERSISTENCE_MS = 850
const DEVIATION_CHANGE_MS = 650
const FEATURE_CONFIDENCE_MIN = 0.58

type SessionState =
  | 'idle'
  | 'waiting_for_practitioner'
  | 'active'
  | 'practitioner_missing'
  | 'ended'
type PoseName = 'mountain' | 'chair' | 'warrior_ii_left' | 'warrior_ii_right' | 'unknown'
type RoutinePhase = 'idle' | 'running' | 'paused'
type Direction = 'increase' | 'decrease'
type Severity = 'mild' | 'moderate' | 'large'
type Trend = 'improving' | 'steady' | 'worsening'
type FeatureKey =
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

type PoseEvent = {
  id: number
  type: string
  detail: string
  atMs: number
}

type Metrics = {
  inferenceMs: number
  updatesPerSecond: number
  bodyVisibility: number
  poseDelta: number
}

type Feature = {
  value: number
  confidence: number
  unit: '°' | '× shoulder width'
}

type Features = Record<FeatureKey, Feature>

type Range = readonly [number, number]
type ProfileRule = {
  key: FeatureKey
  label: string
  body: string
  range: Range
}
type PoseProfile = {
  label: string
  rules: ProfileRule[]
}

type Deviation = {
  key: string
  pose: PoseName
  anatomicalArea: string
  feature: string
  metric: string
  currentValue: number
  targetRange: Range
  direction: Direction
  normalizedDistance: number
  severity: Severity
  confidence: number
  persistenceMs: number
  trend: Trend
}

type DeviationTracker = {
  deviation: Omit<Deviation, 'persistenceMs' | 'trend'>
  firstOutsideAt: number
  activeAt?: number
  suppressed: boolean
  lastDistance: number
  lastTrendAt: number
  trend: Trend
  lastEmittedSeverity: Severity
  lastEmittedDirection: Direction
  pendingChange: string
  pendingChangeSince: number
  insideSince: number
}

type RoutineRuntime = {
  phase: RoutinePhase
  stepIndex: number
  round: number
  holdMs: number
  lastTickAt: number
}

type RoutineSnapshot = Omit<RoutineRuntime, 'lastTickAt'>

const EMPTY_FEATURES = {} as Features

/*
 * EXPERIMENT RANGES — deliberately broad for a fixed frontal portrait camera.
 * Change these values in this small block while calibrating the prototype.
 * Values are degrees unless the feature name says otherwise.
 */
const POSE_RANGES = {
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
const TARGET_PROFILES: Record<Exclude<PoseName, 'unknown'>, PoseProfile> = {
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

const ROUTINE_STEPS: { pose: Exclude<PoseName, 'unknown'>; holdMs: number }[] = [
  { pose: 'mountain', holdMs: 10_000 },
  { pose: 'chair', holdMs: 20_000 },
  { pose: 'mountain', holdMs: 10_000 },
  { pose: 'warrior_ii_left', holdMs: 25_000 },
  { pose: 'mountain', holdMs: 10_000 },
  { pose: 'warrior_ii_right', holdMs: 25_000 },
  { pose: 'mountain', holdMs: 10_000 },
]

const FEATURE_LABELS: { key: FeatureKey; label: string }[] = [
  { key: 'leftKneeAngle', label: 'Left knee' },
  { key: 'rightKneeAngle', label: 'Right knee' },
  { key: 'leftWristElevation', label: 'Left wrist elevation' },
  { key: 'rightWristElevation', label: 'Right wrist elevation' },
  { key: 'armHeightSymmetry', label: 'Arm-height symmetry' },
  { key: 'leftElbowElevation', label: 'Left elbow elevation' },
  { key: 'rightElbowElevation', label: 'Right elbow elevation' },
  { key: 'elbowHeightSymmetry', label: 'Elbow-height symmetry' },
  { key: 'torsoLateralOffset', label: 'Torso lateral offset' },
  { key: 'torsoLean', label: 'Torso lean' },
  { key: 'stanceWidth', label: 'Stance width' },
  { key: 'armSpan', label: 'Arm span' },
  { key: 'elbowSpan', label: 'Elbow span' },
]

function bodyVisibility(landmarks: NormalizedLandmark[]) {
  const visible = BODY_LANDMARKS.filter((index) => landmarkConfidence(landmarks[index]) >= 0.45).length
  return visible / BODY_LANDMARKS.length
}

function poseDelta(current: NormalizedLandmark[], previous: NormalizedLandmark[] | null) {
  if (!previous) return 0
  const total = DELTA_LANDMARKS.reduce((sum, index) => {
    const a = current[index]
    const b = previous[index]
    return sum + Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
  }, 0)
  return total / DELTA_LANDMARKS.length
}

function landmarkConfidence(point: NormalizedLandmark | undefined) {
  if (!point || point.x < -0.05 || point.x > 1.05 || point.y < -0.05 || point.y > 1.05) return 0
  return point.visibility ?? 0
}

function minimumConfidence(points: (NormalizedLandmark | undefined)[]) {
  return Math.min(...points.map(landmarkConfidence))
}

function distance(a: NormalizedLandmark, b: NormalizedLandmark) {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function angleAt(a: NormalizedLandmark, joint: NormalizedLandmark, b: NormalizedLandmark) {
  const first = { x: a.x - joint.x, y: a.y - joint.y }
  const second = { x: b.x - joint.x, y: b.y - joint.y }
  const denominator = Math.hypot(first.x, first.y) * Math.hypot(second.x, second.y)
  if (denominator < 0.0001) return 0
  const cosine = Math.max(-1, Math.min(1, (first.x * second.x + first.y * second.y) / denominator))
  return (Math.acos(cosine) * 180) / Math.PI
}

function calculateFeatures(landmarks: NormalizedLandmark[]): Features {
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

function smoothFeatures(current: Features, previous: Features | null): Features {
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

function inRange(value: number, range: Range) {
  return value >= range[0] && value <= range[1]
}

function hasFeature(features: Features, key: FeatureKey, range: Range) {
  const feature = features[key]
  return feature.confidence >= FEATURE_CONFIDENCE_MIN && inRange(feature.value, range)
}

function confidenceFor(features: Features, keys: FeatureKey[]) {
  return Math.min(...keys.map((key) => features[key].confidence))
}

function classifyPose(features: Features): { pose: PoseName; confidence: number } {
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

function outsideRange(value: number, range: Range) {
  if (value < range[0]) return { direction: 'increase' as const, distance: (range[0] - value) / (range[1] - range[0]) }
  if (value > range[1]) return { direction: 'decrease' as const, distance: (value - range[1]) / (range[1] - range[0]) }
  return null
}

function severityFor(distance: number): Severity {
  if (distance < 0.35) return 'mild'
  if (distance < 0.8) return 'moderate'
  return 'large'
}

function profileMatch(pose: Exclude<PoseName, 'unknown'>, features: Features) {
  const rules = TARGET_PROFILES[pose].rules
  const eligible = rules.flatMap((rule) => {
    const measurement = features[rule.key]
    if (!measurement || measurement.confidence < FEATURE_CONFIDENCE_MIN) return []
    const outside = outsideRange(measurement.value, rule.range)
    return [{ score: Math.max(0, 1 - (outside?.distance ?? 0) * 1.5), confidence: measurement.confidence }]
  })
  if (eligible.length < Math.ceil(rules.length * 0.7)) return null

  const mostLimiting = eligible
    .sort((a, b) => a.score - b.score)
    .slice(0, Math.min(3, eligible.length))
  const weightedScore = mostLimiting.reduce((total, item) => total + item.score * item.confidence, 0)
  const totalConfidence = mostLimiting.reduce((total, item) => total + item.confidence, 0)
  return Math.round((weightedScore / totalConfidence) * 100)
}

function deviationCandidates(
  pose: Exclude<PoseName, 'unknown'>,
  features: Features,
  minimumDistance = 0.08,
) {
  return TARGET_PROFILES[pose].rules.flatMap((rule) => {
    const measurement = features[rule.key]
    if (!measurement || measurement.confidence < FEATURE_CONFIDENCE_MIN) return []
    const outside = outsideRange(measurement.value, rule.range)
    // A small buffer before creation prevents stationary boundary jitter from becoming an event.
    if (!outside || outside.distance < minimumDistance) return []
    return [
      {
        key: `${pose}:${rule.key}`,
        pose,
        anatomicalArea: rule.body,
        feature: rule.label,
        metric: measurement.unit === '°' ? 'degrees' : 'shoulder widths',
        currentValue: measurement.value,
        targetRange: rule.range,
        direction: outside.direction,
        normalizedDistance: outside.distance,
        severity: severityFor(outside.distance),
        confidence: measurement.confidence,
      },
    ]
  })
}

function formatPose(pose: PoseName) {
  if (pose === 'warrior_ii_left') return 'Warrior II — left'
  if (pose === 'warrior_ii_right') return 'Warrior II — right'
  if (pose === 'unknown') return 'Unknown'
  return pose[0].toUpperCase() + pose.slice(1)
}

function formatValue(feature: Feature) {
  return feature.unit === '°' ? `${feature.value.toFixed(0)}°` : `${feature.value.toFixed(2)}×`
}

function formatRange(range: Range, metric: string) {
  const suffix = metric === 'degrees' ? '°' : '×'
  return `${range[0].toFixed(metric === 'degrees' ? 0 : 2)}–${range[1].toFixed(metric === 'degrees' ? 0 : 2)}${suffix}`
}

function App() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const landmarkerRef = useRef<PoseLandmarker | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const animationRef = useRef(0)
  const sessionStateRef = useRef<SessionState>('idle')
  const sessionStartedAtRef = useRef(0)
  const bodyVisibleSinceRef = useRef(0)
  const bodyMissingSinceRef = useRef(0)
  const previousLandmarksRef = useRef<NormalizedLandmark[] | null>(null)
  const previousFeaturesRef = useRef<Features | null>(null)
  const smoothedDeltaRef = useRef(0)
  const inferenceWindowRef = useRef({ startedAt: performance.now(), count: 0 })
  const eventIdRef = useRef(0)
  const candidatePoseRef = useRef<PoseName>('unknown')
  const candidatePoseSinceRef = useRef(0)
  const stablePoseRef = useRef<PoseName>('unknown')
  const stablePoseConfidenceRef = useRef(0)
  const deviationTrackersRef = useRef(new Map<string, DeviationTracker>())
  const routineRef = useRef<RoutineRuntime>({
    phase: 'idle',
    stepIndex: 0,
    round: 1,
    holdMs: 0,
    lastTickAt: 0,
  })
  const lastDisplayUpdateRef = useRef(0)

  const [modelStatus, setModelStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [cameraStatus, setCameraStatus] = useState<'off' | 'starting' | 'ready' | 'error' | 'unsupported'>('off')
  const [sessionState, setSessionState] = useState<SessionState>('idle')
  const [events, setEvents] = useState<PoseEvent[]>([])
  const [metrics, setMetrics] = useState<Metrics>({ inferenceMs: 0, updatesPerSecond: 0, bodyVisibility: 0, poseDelta: 0 })
  const [features, setFeatures] = useState<Features>(EMPTY_FEATURES)
  const [observedPose, setObservedPose] = useState({ pose: 'unknown' as PoseName, confidence: 0 })
  const [stablePose, setStablePose] = useState({ pose: 'unknown' as PoseName, confidence: 0 })
  const [activeDeviations, setActiveDeviations] = useState<Deviation[]>([])
  const [routine, setRoutine] = useState<RoutineSnapshot>({ phase: 'idle', stepIndex: 0, round: 1, holdMs: 0 })
  const [error, setError] = useState('')

  useEffect(() => {
    let disposed = false

    async function initializeModel() {
      try {
        const vision = await FilesetResolver.forVisionTasks(WASM_URL)
        const landmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.5,
          minPosePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
          outputSegmentationMasks: false,
        })
        if (disposed) {
          landmarker.close()
          return
        }
        landmarkerRef.current = landmarker
        setModelStatus('ready')
      } catch (cause) {
        console.error(cause)
        setModelStatus('error')
        setError('The pose model could not load. Check your connection and reload.')
      }
    }

    initializeModel()
    return () => {
      disposed = true
      cancelAnimationFrame(animationRef.current)
      streamRef.current?.getTracks().forEach((track) => track.stop())
      landmarkerRef.current?.close()
    }
  }, [])

  useEffect(() => {
    function emit(type: string, detail: string, now: number) {
      const event: PoseEvent = {
        id: ++eventIdRef.current,
        type,
        detail,
        atMs: Math.max(0, now - sessionStartedAtRef.current),
      }
      setEvents((current) => [event, ...current].slice(0, 16))
    }

    function transition(next: SessionState) {
      sessionStateRef.current = next
      setSessionState(next)
    }

    function publishRoutine() {
      const { phase, stepIndex, round, holdMs } = routineRef.current
      setRoutine({ phase, stepIndex, round, holdMs })
    }

    function drawPose(landmarks: NormalizedLandmark[]) {
      const video = videoRef.current
      const canvas = canvasRef.current
      if (!video || !canvas) return
      if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
        canvas.width = video.videoWidth
        canvas.height = video.videoHeight
      }
      const context = canvas.getContext('2d')
      if (!context) return
      context.clearRect(0, 0, canvas.width, canvas.height)
      context.lineCap = 'round'
      context.lineJoin = 'round'
      context.strokeStyle = '#c9ff65'
      context.lineWidth = Math.max(2, canvas.width / 320)
      for (const connection of PoseLandmarker.POSE_CONNECTIONS) {
        const start = landmarks[connection.start]
        const end = landmarks[connection.end]
        if (landmarkConfidence(start) < 0.35 || landmarkConfidence(end) < 0.35) continue
        context.beginPath()
        context.moveTo(start.x * canvas.width, start.y * canvas.height)
        context.lineTo(end.x * canvas.width, end.y * canvas.height)
        context.stroke()
      }
      for (let index = 0; index < landmarks.length; index += 1) {
        const point = landmarks[index]
        if (landmarkConfidence(point) < 0.35) continue
        context.beginPath()
        context.fillStyle = LEFT_LANDMARKS.has(index) ? '#8ae8ff' : '#ff9f6b'
        context.arc(point.x * canvas.width, point.y * canvas.height, Math.max(3, canvas.width / 240), 0, Math.PI * 2)
        context.fill()
      }
    }

    function updatePoseIdentity(observation: { pose: PoseName; confidence: number }, now: number) {
      if (observation.pose !== candidatePoseRef.current) {
        candidatePoseRef.current = observation.pose
        candidatePoseSinceRef.current = now
      }
      if (
        observation.pose !== stablePoseRef.current &&
        now - candidatePoseSinceRef.current >= POSE_STABILITY_MS
      ) {
        const previous = stablePoseRef.current
        stablePoseRef.current = observation.pose
        stablePoseConfidenceRef.current = observation.confidence
        if (previous !== 'unknown') emit('pose_exited', `${formatPose(previous)} no longer held stably.`, now)
        if (observation.pose !== 'unknown') {
          emit('pose_entered', `${formatPose(observation.pose)} held for ${(POSE_STABILITY_MS / 1000).toFixed(1)}s.`, now)
        }
      }
    }

    function updateDeviations(profilePose: Exclude<PoseName, 'unknown'>, nextFeatures: Features, now: number) {
      if (profilePose === 'mountain') {
        deviationTrackersRef.current.clear()
        return []
      }
      const candidates = new Map(
        deviationCandidates(profilePose, nextFeatures, 0).map((candidate) => [candidate.key, candidate]),
      )
      const trackers = deviationTrackersRef.current

      for (const [key, tracker] of trackers) {
        if (!key.startsWith(`${profilePose}:`)) {
          trackers.delete(key)
          continue
        }
        const candidate = candidates.get(key)
        if (!candidate) {
          const rule = TARGET_PROFILES[profilePose].rules.find((item) => `${profilePose}:${item.key}` === key)
          const measurement = rule ? nextFeatures[rule.key] : undefined
          // Low confidence is not evidence of resolution, so it stays suppressed rather than closing an event.
          if (!rule || !measurement || measurement.confidence < FEATURE_CONFIDENCE_MIN) {
            tracker.suppressed = true
            tracker.insideSince = 0
            continue
          }
          const rangeWidth = rule.range[1] - rule.range[0]
          const clearlyInside = inRange(measurement.value, [
            rule.range[0] + rangeWidth * 0.03,
            rule.range[1] - rangeWidth * 0.03,
          ])
          tracker.deviation = {
            ...tracker.deviation,
            currentValue: measurement.value,
            confidence: measurement.confidence,
            normalizedDistance: 0,
            severity: 'mild',
          }
          if (!clearlyInside) {
            tracker.insideSince = 0
            continue
          }
          if (!tracker.insideSince) tracker.insideSince = now
          if (now - tracker.insideSince >= DEVIATION_CHANGE_MS) {
            if (tracker.activeAt) emit('deviation_resolved', `${tracker.deviation.anatomicalArea} ${tracker.deviation.feature} returned to its broad target range.`, now)
            trackers.delete(key)
          }
          continue
        }

        tracker.deviation = candidate
        tracker.suppressed = false
        tracker.insideSince = 0
        if (!tracker.activeAt && now - tracker.firstOutsideAt >= DEVIATION_PERSISTENCE_MS) {
          tracker.activeAt = now
          tracker.lastDistance = candidate.normalizedDistance
          tracker.lastTrendAt = now
          tracker.lastEmittedSeverity = candidate.severity
          tracker.lastEmittedDirection = candidate.direction
          emit(
            'deviation_started',
            `${candidate.anatomicalArea} ${candidate.feature}: ${candidate.direction} (${candidate.severity}).`,
            now,
          )
        }
        if (tracker.activeAt) {
          const materialChange = `${candidate.severity}:${candidate.direction}`
          const emittedChange = `${tracker.lastEmittedSeverity}:${tracker.lastEmittedDirection}`
          if (materialChange !== emittedChange) {
            if (tracker.pendingChange !== materialChange) {
              tracker.pendingChange = materialChange
              tracker.pendingChangeSince = now
            } else if (now - tracker.pendingChangeSince >= DEVIATION_CHANGE_MS) {
              tracker.lastEmittedSeverity = candidate.severity
              tracker.lastEmittedDirection = candidate.direction
              tracker.pendingChange = ''
              emit(
                'deviation_changed',
                `${candidate.anatomicalArea} ${candidate.feature} is now ${candidate.severity}, ${candidate.direction}.`,
                now,
              )
            }
          } else {
            tracker.pendingChange = ''
          }
          if (now - tracker.lastTrendAt >= 700) {
            const change = candidate.normalizedDistance - tracker.lastDistance
            tracker.trend = change <= -0.06 ? 'improving' : change >= 0.06 ? 'worsening' : 'steady'
            tracker.lastDistance = candidate.normalizedDistance
            tracker.lastTrendAt = now
          }
        }
        candidates.delete(key)
      }

      for (const candidate of candidates.values()) {
        if (candidate.normalizedDistance < 0.08) continue
        trackers.set(candidate.key, {
          deviation: candidate,
          firstOutsideAt: now,
          suppressed: false,
          lastDistance: candidate.normalizedDistance,
          lastTrendAt: now,
          trend: 'steady',
          lastEmittedSeverity: candidate.severity,
          lastEmittedDirection: candidate.direction,
          pendingChange: '',
          pendingChangeSince: 0,
          insideSince: 0,
        })
      }

      return [...trackers.values()]
        .filter((tracker) => tracker.activeAt && !tracker.suppressed)
        .map((tracker) => ({
          ...tracker.deviation,
          persistenceMs: now - (tracker.activeAt ?? now),
          trend: tracker.trend,
        }))
    }

    function tickRoutine(now: number) {
      const currentRoutine = routineRef.current
      if (currentRoutine.phase !== 'running' || sessionStateRef.current !== 'active') return
      const target = ROUTINE_STEPS[currentRoutine.stepIndex]
      if (stablePoseRef.current !== target.pose) {
        currentRoutine.lastTickAt = now
        return
      }
      const elapsed = Math.min(250, Math.max(0, now - currentRoutine.lastTickAt))
      currentRoutine.holdMs = Math.min(target.holdMs, currentRoutine.holdMs + elapsed)
      currentRoutine.lastTickAt = now
      if (currentRoutine.holdMs >= target.holdMs) {
        emit('routine_step_completed', `${formatPose(target.pose)} recognition hold completed.`, now)
        currentRoutine.stepIndex += 1
        currentRoutine.holdMs = 0
        if (currentRoutine.stepIndex >= ROUTINE_STEPS.length) {
          if (currentRoutine.round >= 2) {
            currentRoutine.stepIndex = ROUTINE_STEPS.length - 1
            currentRoutine.phase = 'idle'
            transition('ended')
            emit('routine_completed', 'Two guided rounds completed.', now)
          } else {
            currentRoutine.stepIndex = 0
            currentRoutine.round += 1
            emit('routine_round_completed', `Starting round ${currentRoutine.round}.`, now)
          }
        }
      }
    }

    function processSession(landmarks: NormalizedLandmark[] | null, visibility: number, now: number) {
      const current = sessionStateRef.current
      if (current === 'idle' || current === 'ended') return
      const bodyIsReady = Boolean(landmarks) && visibility >= 0.75
      if (bodyIsReady) {
        bodyMissingSinceRef.current = 0
        if (!bodyVisibleSinceRef.current) bodyVisibleSinceRef.current = now
        if (
          (current === 'waiting_for_practitioner' || current === 'practitioner_missing') &&
          now - bodyVisibleSinceRef.current >= 600
        ) {
          transition('active')
          routineRef.current.lastTickAt = now
          emit(current === 'practitioner_missing' ? 'practitioner_returned' : 'practitioner_detected', 'Full body is visible. Pose profiling is active.', now)
        }
      } else {
        bodyVisibleSinceRef.current = 0
        if (!bodyMissingSinceRef.current) bodyMissingSinceRef.current = now
        if (current === 'active' && now - bodyMissingSinceRef.current >= 1_200) {
          transition('practitioner_missing')
          emit('practitioner_missing', 'Body visibility dropped. Recognition holds are paused.', now)
        }
        if (current === 'practitioner_missing' && now - bodyMissingSinceRef.current >= LEAVE_TIMEOUT_MS) {
          transition('ended')
          routineRef.current.phase = 'idle'
          publishRoutine()
          emit('session_ended', 'Practitioner remained out of frame for 30 seconds.', now)
        }
        return
      }

      if (!landmarks || sessionStateRef.current !== 'active') return
      const nextFeatures = smoothFeatures(calculateFeatures(landmarks), previousFeaturesRef.current)
      previousFeaturesRef.current = nextFeatures
      const observation = classifyPose(nextFeatures)
      updatePoseIdentity(observation, now)
      const profilePose = ROUTINE_STEPS[routineRef.current.stepIndex].pose
      const deviations = updateDeviations(profilePose, nextFeatures, now)
      tickRoutine(now)

      if (now - lastDisplayUpdateRef.current >= 150) {
        lastDisplayUpdateRef.current = now
        setFeatures(nextFeatures)
        setObservedPose(observation)
        setStablePose({ pose: stablePoseRef.current, confidence: stablePoseConfidenceRef.current })
        setActiveDeviations(deviations)
        publishRoutine()
      }
    }

    function detect() {
      const video = videoRef.current
      const canvas = canvasRef.current
      const landmarker = landmarkerRef.current
      const now = performance.now()
      if (video && canvas && landmarker && video.readyState >= 2) {
        const startedAt = performance.now()
        const result = landmarker.detectForVideo(video, now)
        const inferenceMs = performance.now() - startedAt
        const landmarks = result.landmarks[0] ?? null
        const visibility = landmarks ? bodyVisibility(landmarks) : 0
        const rawDelta = landmarks ? poseDelta(landmarks, previousLandmarksRef.current) : 0
        const delta = smoothedDeltaRef.current * 0.7 + rawDelta * 0.3
        smoothedDeltaRef.current = delta
        if (landmarks) {
          drawPose(landmarks)
          previousLandmarksRef.current = landmarks.map((point) => ({ ...point }))
        } else {
          canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
          previousLandmarksRef.current = null
          previousFeaturesRef.current = null
        }
        processSession(landmarks, visibility, now)
        const window = inferenceWindowRef.current
        window.count += 1
        if (now - window.startedAt >= 500) {
          setMetrics({ inferenceMs, updatesPerSecond: (window.count * 1_000) / (now - window.startedAt), bodyVisibility: visibility, poseDelta: delta })
          inferenceWindowRef.current = { startedAt: now, count: 0 }
        }
      }
      animationRef.current = requestAnimationFrame(detect)
    }

    animationRef.current = requestAnimationFrame(detect)
    return () => cancelAnimationFrame(animationRef.current)
  }, [])

  async function enableCamera() {
    setCameraStatus('starting')
    setError('')
    if (!window.isSecureContext) {
      setCameraStatus('unsupported')
      setError('Camera access requires HTTPS or localhost. Open this demo at http://localhost:5173 instead of a LAN IP or file URL.')
      return
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraStatus('unsupported')
      setError('This browser context does not expose camera access. Use a current browser window outside an embedded preview.')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
      })
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play()
      }
      setCameraStatus('ready')
    } catch (cause) {
      console.error(cause)
      setCameraStatus('error')
      const cameraError = cause instanceof DOMException ? cause : null
      const messages: Record<string, string> = {
        NotAllowedError: 'Camera permission was denied or blocked. Allow camera access for this site, then retry.',
        NotFoundError: 'No camera was found. Connect or enable a camera, then retry.',
        NotReadableError: 'The camera could not be opened. Close other apps or tabs using it, then retry.',
        OverconstrainedError: 'The camera cannot satisfy the requested video settings. Try another camera or browser.',
        SecurityError: 'The browser blocked camera access for this page. Open the demo directly at http://localhost:5173.',
        AbortError: 'Camera startup was interrupted. Retry the request.',
      }
      setError(cameraError ? messages[cameraError.name] ?? `${cameraError.name}: ${cameraError.message}` : cause instanceof Error ? cause.message : 'Unknown camera error.')
    }
  }

  function startSession() {
    const now = performance.now()
    sessionStartedAtRef.current = now
    bodyVisibleSinceRef.current = 0
    bodyMissingSinceRef.current = 0
    previousLandmarksRef.current = null
    previousFeaturesRef.current = null
    smoothedDeltaRef.current = 0
    candidatePoseRef.current = 'unknown'
    candidatePoseSinceRef.current = now
    stablePoseRef.current = 'unknown'
    stablePoseConfidenceRef.current = 0
    deviationTrackersRef.current.clear()
    routineRef.current = { phase: 'running', stepIndex: 0, round: 1, holdMs: 0, lastTickAt: now }
    sessionStateRef.current = 'waiting_for_practitioner'
    setSessionState('waiting_for_practitioner')
    setFeatures(EMPTY_FEATURES)
    setObservedPose({ pose: 'unknown', confidence: 0 })
    setStablePose({ pose: 'unknown', confidence: 0 })
    setActiveDeviations([])
    setRoutine({ phase: 'running', stepIndex: 0, round: 1, holdMs: 0 })
    setEvents([{ id: ++eventIdRef.current, type: 'session_started', detail: 'Round 1 begins with a stable full-body view and Mountain recognition.', atMs: 0 }])
  }

  function endSession() {
    const now = performance.now()
    sessionStateRef.current = 'ended'
    routineRef.current.phase = 'idle'
    setSessionState('ended')
    setRoutine((current) => ({ ...current, phase: 'idle' }))
    setEvents((current) => [{ id: ++eventIdRef.current, type: 'session_ended', detail: 'Ended manually.', atMs: Math.max(0, now - sessionStartedAtRef.current) }, ...current])
  }

  function togglePause() {
    const current = routineRef.current
    if (current.phase === 'idle') return
    current.phase = current.phase === 'running' ? 'paused' : 'running'
    const now = performance.now()
    current.lastTickAt = now
    setRoutine(({ stepIndex, round, holdMs }) => ({ phase: current.phase, stepIndex, round, holdMs }))
    setEvents((events) => [{
      id: ++eventIdRef.current,
      type: current.phase === 'paused' ? 'routine_paused' : 'routine_resumed',
      detail: current.phase === 'paused' ? 'Recognition holds are paused.' : 'Recognition holds resumed.',
      atMs: Math.max(0, now - sessionStartedAtRef.current),
    }, ...events].slice(0, 16))
  }

  function skipStep() {
    const current = routineRef.current
    if (current.phase === 'idle') return
    const skipped = ROUTINE_STEPS[current.stepIndex]
    const now = performance.now()
    const emittedEvents: PoseEvent[] = [{
      id: ++eventIdRef.current,
      type: 'routine_step_skipped',
      detail: `${formatPose(skipped.pose)} skipped.`,
      atMs: Math.max(0, now - sessionStartedAtRef.current),
    }]

    if (current.stepIndex === ROUTINE_STEPS.length - 1) {
      if (current.round >= 2) {
        current.phase = 'idle'
        sessionStateRef.current = 'ended'
        setSessionState('ended')
        emittedEvents.unshift({
          id: ++eventIdRef.current,
          type: 'routine_completed',
          detail: 'Two guided rounds finished.',
          atMs: Math.max(0, now - sessionStartedAtRef.current),
        })
      } else {
        current.stepIndex = 0
        current.round += 1
        emittedEvents.unshift({
          id: ++eventIdRef.current,
          type: 'routine_round_completed',
          detail: `Starting round ${current.round}.`,
          atMs: Math.max(0, now - sessionStartedAtRef.current),
        })
      }
    } else {
      current.stepIndex += 1
    }
    current.holdMs = 0
    current.lastTickAt = now
    setRoutine({ phase: current.phase, stepIndex: current.stepIndex, round: current.round, holdMs: 0 })
    setEvents((events) => [...emittedEvents, ...events].slice(0, 16))
  }

  const canStart = modelStatus === 'ready' && cameraStatus === 'ready'
  const sessionRunning = !['idle', 'ended'].includes(sessionState)
  const target = ROUTINE_STEPS[routine.stepIndex]
  const progress = Math.min(100, (routine.holdMs / target.holdMs) * 100)
  const matchPercentage = profileMatch(target.pose, features)

  return (
    <main>
      <header className="topbar">
        <div>
          <p className="eyebrow">Prototype 02 / frontal pose profiles</p>
          <h1>Yoga sensing lab</h1>
        </div>
        <div className="status-cluster" aria-label="System status">
          <StatusDot label="Model" value={modelStatus} />
          <StatusDot label="Camera" value={cameraStatus} />
        </div>
      </header>

      <p className="prototype-notice"><strong>Experimental prototype.</strong> The ranges are camera-specific experiments; matching them does not certify correct or safe alignment.</p>

      <section className="workspace">
        <div className="stage-card">
          <div className="stage">
            <video ref={videoRef} muted playsInline />
            <canvas ref={canvasRef} />
            {cameraStatus !== 'ready' && (
              <div className="stage-empty">
                <span>02</span>
                <strong>Camera stays on this device</strong>
                <p>Enable it to draw the 33-point MediaPipe skeleton.</p>
              </div>
            )}
            <div className={`session-badge state-${sessionState}`}>{sessionState.replaceAll('_', ' ')}</div>
            <PoseGuide pose={target.pose} matched={stablePose.pose === target.pose} matchPercentage={matchPercentage} />
          </div>
          <div className="controls">
            <button className="button-secondary" onClick={enableCamera} disabled={cameraStatus === 'starting' || cameraStatus === 'ready'}>
              {cameraStatus === 'ready' ? 'Camera enabled' : cameraStatus === 'error' || cameraStatus === 'unsupported' ? 'Retry camera' : 'Enable camera'}
            </button>
            <button className="button-primary" onClick={startSession} disabled={!canStart || sessionRunning}>
              {sessionState === 'ended' ? 'Start again' : 'Start'}
            </button>
            <button className="button-secondary" onClick={togglePause} disabled={!sessionRunning || routine.phase === 'idle'}>
              {routine.phase === 'paused' ? 'Resume' : 'Pause'}
            </button>
            <button className="button-secondary" onClick={skipStep} disabled={!sessionRunning || routine.phase === 'idle'}>Skip</button>
            <button className="button-quiet" onClick={endSession} disabled={!sessionRunning}>End</button>
          </div>
          {error && <p className="error-message">{error}</p>}

          <section className="routine-panel" aria-label="Guided routine">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">No-voice guided routine / round {routine.round}</p>
                <h2>Target: {formatPose(target.pose)}</h2>
              </div>
              <span>{routine.phase}</span>
            </div>
            <div className="hold-row">
              <strong>{(routine.holdMs / 1_000).toFixed(1)}s / {(target.holdMs / 1_000).toFixed(0)}s</strong>
              <span>recognition gate {stablePose.pose === target.pose && sessionState === 'active' && routine.phase === 'running' ? 'open' : 'closed'}</span>
            </div>
            <div className="hold-track" aria-label={`${progress.toFixed(0)}% hold progress`}><i style={{ width: `${progress}%` }} /></div>
            <p className="routine-sequence">Mountain → Chair → Mountain → Warrior II L → Mountain → Warrior II R → Mountain · repeats</p>
          </section>
        </div>

        <aside className="diagnostics">
          <section className="metric-panel">
            <div className="panel-heading">
              <p className="eyebrow">Camera diagnostics</p>
              <span>local only</span>
            </div>
            <div className="metric-grid">
              <Metric label="Inference" value={`${metrics.inferenceMs.toFixed(0)} ms`} />
              <Metric label="Updates" value={`${metrics.updatesPerSecond.toFixed(1)} /s`} />
              <Metric label="Body visible" value={`${Math.round(metrics.bodyVisibility * 100)}%`} />
              <Metric label="Pose delta" value={metrics.poseDelta.toFixed(3)} />
            </div>
          </section>

          <section className="identity-panel">
            <p className="eyebrow">Pose identity / stable after 0.9s</p>
            <div className="identity-row"><span>Detected</span><strong>{formatPose(observedPose.pose)}</strong><em>{Math.round(observedPose.confidence * 100)}%</em></div>
            <div className="identity-row"><span>Stable</span><strong>{formatPose(stablePose.pose)}</strong><em>{Math.round(stablePose.confidence * 100)}%</em></div>
          </section>

          <section className="feature-panel">
            <div className="panel-heading"><div><p className="eyebrow">Smoothed frontal features</p><h2>Normalized to shoulder width</h2></div></div>
            <div className="feature-list">
              {FEATURE_LABELS.map(({ key, label }) => {
                const feature = features[key]
                return <div className="feature-row" key={key}><span>{label}</span><strong>{feature ? formatValue(feature) : '—'}</strong><em>{feature ? `${Math.round(feature.confidence * 100)}%` : '—'}</em></div>
              })}
            </div>
          </section>

          <section className="deviation-panel">
            <div className="panel-heading"><div><p className="eyebrow">Active profile deviations</p><h2>{TARGET_PROFILES[target.pose].label} evidence only</h2></div><span>{activeDeviations.length}</span></div>
            <div className="deviation-list">
              {activeDeviations.length === 0 ? <p className="event-empty">No persistent, high-confidence out-of-range frontal features for this target.</p> : activeDeviations.map((deviation) => <DeviationCard deviation={deviation} key={deviation.key} />)}
            </div>
          </section>

          <section className="event-panel">
            <div className="panel-heading"><div><p className="eyebrow">Pose Events</p><h2>Lifecycle diagnostics</h2></div><span>{events.length}</span></div>
            <div className="event-list">
              {events.length === 0 ? <p className="event-empty">Start the routine, enter a pose, then hold it. Events are local and transient.</p> : events.map((event) => <article className="event-row" key={event.id}><time>{(event.atMs / 1_000).toFixed(1)}s</time><div><strong>{event.type}</strong><p>{event.detail}</p></div></article>)}
            </div>
          </section>
        </aside>
      </section>

      <details className="thresholds">
        <summary>Prototype threshold assumptions (editable in <code>POSE_RANGES</code>)</summary>
        <p>Mountain: knees {POSE_RANGES.mountain.knees.join('–')}°, wrists at or below {POSE_RANGES.mountain.maxWristElevation}× shoulder height. Chair entry: both knees {POSE_RANGES.chair.entryKnees.join('–')}°, at least one knee ≤ {POSE_RANGES.chair.maxTargetKnee}°, and wrists ≥ {POSE_RANGES.chair.minWristElevation}×. Warrior II: stance ≥ {POSE_RANGES.warrior.minStance}×, named knee {POSE_RANGES.warrior.bentKnee.join('–')}°, opposite knee {POSE_RANGES.warrior.straightKnee.join('–')}°, elbows wide near shoulder height.</p>
      </details>
      <footer>
        <p>Anatomical left/right comes from MediaPipe landmarks, not the mirrored display. No video, landmarks, or events leave this browser.</p>
        <p>Only frontal 2D evidence is shown: no depth, foot, load, or safety claims.</p>
      </footer>
    </main>
  )
}

function StatusDot({ label, value }: { label: string; value: string }) {
  return <span className={`status status-${value}`}><i />{label}: {value}</span>
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="metric"><span>{label}</span><strong>{value}</strong></div>
}

const GUIDE_CUES: Record<Exclude<PoseName, 'unknown'>, [string, string]> = {
  mountain: ['Arms relaxed', 'Feet under hips'],
  chair: ['Bend both knees', 'Reach arms overhead'],
  warrior_ii_left: ['Bend your left knee', 'Reach arms wide'],
  warrior_ii_right: ['Bend your right knee', 'Reach arms wide'],
}

function PoseGuide({
  pose,
  matched,
  matchPercentage,
}: {
  pose: Exclude<PoseName, 'unknown'>
  matched: boolean
  matchPercentage: number | null
}) {
  const isChair = pose === 'chair'
  const isWarrior = pose === 'warrior_ii_left' || pose === 'warrior_ii_right'
  const bentOnScreenRight = pose === 'warrior_ii_left'
  const [firstCue, secondCue] = GUIDE_CUES[pose]

  return (
    <div className={`pose-guide ${matched ? 'pose-guide-matched' : ''}`} aria-label={`Target guide: ${formatPose(pose)}`}>
      <div className="pose-guide-heading">
        <span>Match target</span>
        <strong>{formatPose(pose)}</strong>
      </div>
      <svg viewBox="0 0 100 150" role="img" aria-label={`${formatPose(pose)} stick figure`}>
        <circle cx="50" cy="18" r="9" />
        <path d="M50 27 L50 78" />
        {isWarrior ? (
          <>
            <path d="M50 46 L14 53 M50 46 L86 53" />
            {bentOnScreenRight ? (
              <path d="M50 78 L22 132 M50 78 L76 101 L78 132" />
            ) : (
              <path d="M50 78 L78 132 M50 78 L24 101 L22 132" />
            )}
          </>
        ) : isChair ? (
          <>
            <path d="M50 46 L35 22 M50 46 L65 22" />
            <path d="M50 78 L34 101 L35 132 M50 78 L66 101 L65 132" />
          </>
        ) : (
          <>
            <path d="M50 46 L36 85 M50 46 L64 85" />
            <path d="M50 78 L43 132 M50 78 L57 132" />
          </>
        )}
      </svg>
      <div className="pose-guide-match">
        <span>Camera-profile match</span>
        <strong>{matchPercentage === null ? '—' : `${matchPercentage}%`}</strong>
        <i><b style={{ width: `${matchPercentage ?? 0}%` }} /></i>
      </div>
      <p>{firstCue}</p>
      <p>{secondCue}</p>
      <span className="pose-guide-state">{matched ? 'Target recognized' : 'Move toward guide'}</span>
    </div>
  )
}

function DeviationCard({ deviation }: { deviation: Deviation }) {
  return (
    <article className={`deviation-card severity-${deviation.severity}`}>
      <div className="deviation-title"><strong>{formatPose(deviation.pose)} · {deviation.anatomicalArea} {deviation.feature} ({deviation.metric})</strong><span>{deviation.severity}</span></div>
      <div className="deviation-values"><span>current {deviation.metric === 'degrees' ? `${deviation.currentValue.toFixed(0)}°` : `${deviation.currentValue.toFixed(2)}×`}</span><span>target {formatRange(deviation.targetRange, deviation.metric)}</span></div>
      <p>{deviation.direction} · {(deviation.normalizedDistance * 100).toFixed(0)}% outside · {Math.round(deviation.confidence * 100)}% confidence · {(deviation.persistenceMs / 1_000).toFixed(1)}s · {deviation.trend}</p>
    </article>
  )
}

export default App
