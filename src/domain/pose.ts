export type PoseName = 'mountain' | 'chair' | 'warrior_ii_left' | 'warrior_ii_right' | 'unknown'
export type TargetPose = Exclude<PoseName, 'unknown'>
export type Direction = 'increase' | 'decrease'
export type Severity = 'mild' | 'moderate' | 'large'
export type Trend = 'improving' | 'steady' | 'worsening'
export type FeatureKey = 'leftKneeAngle' | 'rightKneeAngle' | 'leftWristElevation' | 'rightWristElevation' | 'armHeightSymmetry' | 'leftElbowElevation' | 'rightElbowElevation' | 'elbowHeightSymmetry' | 'torsoLateralOffset' | 'torsoLean' | 'stanceWidth' | 'armSpan' | 'elbowSpan'
export type Feature = { value: number; confidence: number; unit: '°' | '× shoulder width' }
export type Features = Record<FeatureKey, Feature>
export type FeatureSet = Partial<Features>
export type NormalizedLandmark = { x: number; y: number; z: number; visibility: number; presence: number }
export type DeviationEvidence = { key: string; pose: TargetPose; anatomicalArea: 'left' | 'right' | 'arms' | 'body'; featureKey: FeatureKey; feature: string; metric: 'degrees' | 'shoulder widths'; currentValue: number; targetRange: readonly [number, number]; direction: Direction; normalizedDistance: number; severity: Severity; confidence: number; persistenceMs: number; trend: Trend }
export type DeviationCandidate = Omit<DeviationEvidence, 'persistenceMs' | 'trend'>
export type DeviationTracker = { deviation: DeviationCandidate; firstOutsideAt: number; activeAt?: number; suppressed: boolean; lastDistance: number; lastTrendAt: number; trend: Trend; lastEmittedSeverity: Severity; lastEmittedDirection: Direction; pendingChange: string; pendingChangeSince: number; insideSince: number }
export type PoseObservation = { pose: PoseName; confidence: number }
export type PoseEventType = 'tracking_lost' | 'tracking_restored' | 'pose_entered' | 'pose_exited' | 'pose_hold_completed' | 'deviation_started' | 'deviation_changed' | 'deviation_resolved'
/** A meaningful lifecycle change in camera-derived pose observation or deviation evidence. */
export type PoseEvent = { type: PoseEventType; atMs: number; observation?: PoseObservation; deviation?: DeviationEvidence }
export type DeviationTrackingResult = { trackers: DeviationTracker[]; active: DeviationEvidence[]; events: { type: 'started' | 'changed' | 'resolved'; evidence: DeviationEvidence }[] }
const ranges: Record<TargetPose, Partial<Record<FeatureKey, readonly [number, number]>>> = { mountain: { leftKneeAngle: [155,180], rightKneeAngle: [155,180], stanceWidth:[.3,2] }, chair: { leftKneeAngle:[90,155], rightKneeAngle:[90,155], leftWristElevation:[.45,3], rightWristElevation:[.45,3], stanceWidth:[.45,2.6] }, warrior_ii_left: { leftKneeAngle:[95,155],rightKneeAngle:[150,180],stanceWidth:[1.3,4.5],elbowSpan:[1.4,4] }, warrior_ii_right: { rightKneeAngle:[95,155],leftKneeAngle:[150,180],stanceWidth:[1.3,4.5],elbowSpan:[1.4,4] } }
export const TARGET_PROFILES = Object.fromEntries(Object.entries(ranges).map(([pose, rules]) => [pose, { label: formatPose(pose as TargetPose), rules: Object.entries(rules).map(([key, range]) => ({ key, range })) }])) as any
export function formatPose(pose: PoseName) { return pose === 'warrior_ii_left' ? 'Warrior II — left' : pose === 'warrior_ii_right' ? 'Warrior II — right' : pose === 'unknown' ? 'Unknown' : pose[0].toUpperCase() + pose.slice(1) }
export function classifyPose(features: FeatureSet) { const candidates = (Object.keys(ranges) as TargetPose[]).map((pose) => ({ pose, score: profileMatch(pose, features) })); const best = candidates.sort((a,b) => (b.score ?? 0)-(a.score ?? 0))[0]; return best && (best.score ?? 0) === 100 ? { pose: best.pose, confidence: .9 } : { pose: 'unknown' as const, confidence: 0 } }
export function profileMatch(pose: TargetPose, features: FeatureSet): number | null { const values: number[] = []; for (const [key, range] of Object.entries(ranges[pose]) as [FeatureKey, readonly [number, number]][]) { const value = features[key]; if (!value || value.confidence < .58) return null; values.push(value.value >= range[0] && value.value <= range[1] ? 100 : 0) } return Math.round(values.reduce((total, value) => total + value, 0) / values.length) }
export function targetProfileMatches(pose: TargetPose, features: FeatureSet) { return profileMatch(pose, features) === 100 }

const LEFT_SHOULDER = 11, RIGHT_SHOULDER = 12, LEFT_ELBOW = 13, RIGHT_ELBOW = 14, LEFT_WRIST = 15, RIGHT_WRIST = 16, LEFT_HIP = 23, RIGHT_HIP = 24, LEFT_KNEE = 25, RIGHT_KNEE = 26, LEFT_ANKLE = 27, RIGHT_ANKLE = 28
const pointAt = (landmarks: readonly NormalizedLandmark[], index: number) => landmarks[index]
const isPoint = (point: NormalizedLandmark | undefined): point is NormalizedLandmark => !!point && [point.x, point.y, point.visibility, point.presence].every(Number.isFinite)
const pointConfidence = (point: NormalizedLandmark) => Math.min(point.visibility, point.presence)
const feature = (value: number, unit: Feature['unit'], points: readonly (NormalizedLandmark | undefined)[]): Feature | undefined => {
  if (!Number.isFinite(value) || !points.every(isPoint)) return undefined
  return { value, confidence: Math.min(...points.map(pointConfidence)), unit }
}
const angleAt = (start: NormalizedLandmark, vertex: NormalizedLandmark, end: NormalizedLandmark) => {
  const firstX = start.x - vertex.x, firstY = start.y - vertex.y, secondX = end.x - vertex.x, secondY = end.y - vertex.y
  const denominator = Math.hypot(firstX, firstY) * Math.hypot(secondX, secondY)
  return denominator > 0 ? Math.acos(Math.max(-1, Math.min(1, (firstX * secondX + firstY * secondY) / denominator))) * 180 / Math.PI : Number.NaN
}

/** Converts MediaPipe's 33 normalized landmarks into the profile features used by coaching. */
export function poseFeaturesFromLandmarks(landmarks: readonly NormalizedLandmark[]): FeatureSet {
  const leftShoulder = pointAt(landmarks, LEFT_SHOULDER), rightShoulder = pointAt(landmarks, RIGHT_SHOULDER)
  const leftElbow = pointAt(landmarks, LEFT_ELBOW), rightElbow = pointAt(landmarks, RIGHT_ELBOW)
  const leftWrist = pointAt(landmarks, LEFT_WRIST), rightWrist = pointAt(landmarks, RIGHT_WRIST)
  const leftHip = pointAt(landmarks, LEFT_HIP), rightHip = pointAt(landmarks, RIGHT_HIP)
  const leftKnee = pointAt(landmarks, LEFT_KNEE), rightKnee = pointAt(landmarks, RIGHT_KNEE)
  const leftAnkle = pointAt(landmarks, LEFT_ANKLE), rightAnkle = pointAt(landmarks, RIGHT_ANKLE)
  if (!isPoint(leftShoulder) || !isPoint(rightShoulder)) return {}

  const shoulderWidth = Math.abs(leftShoulder.x - rightShoulder.x)
  if (shoulderWidth < .02) return {}
  const shoulderY = (leftShoulder.y + rightShoulder.y) / 2
  const relative = (value: number, points: readonly (NormalizedLandmark | undefined)[]) => feature(value / shoulderWidth, '× shoulder width', points)
  const result: FeatureSet = {
    leftKneeAngle: isPoint(leftHip) && isPoint(leftKnee) && isPoint(leftAnkle) ? feature(angleAt(leftHip, leftKnee, leftAnkle), '°', [leftHip, leftKnee, leftAnkle]) : undefined,
    rightKneeAngle: isPoint(rightHip) && isPoint(rightKnee) && isPoint(rightAnkle) ? feature(angleAt(rightHip, rightKnee, rightAnkle), '°', [rightHip, rightKnee, rightAnkle]) : undefined,
    leftWristElevation: isPoint(leftWrist) ? relative(shoulderY - leftWrist.y, [leftShoulder, rightShoulder, leftWrist]) : undefined,
    rightWristElevation: isPoint(rightWrist) ? relative(shoulderY - rightWrist.y, [leftShoulder, rightShoulder, rightWrist]) : undefined,
    stanceWidth: isPoint(leftAnkle) && isPoint(rightAnkle) ? relative(Math.abs(leftAnkle.x - rightAnkle.x), [leftShoulder, rightShoulder, leftAnkle, rightAnkle]) : undefined,
    elbowSpan: isPoint(leftElbow) && isPoint(rightElbow) ? relative(Math.abs(leftElbow.x - rightElbow.x), [leftShoulder, rightShoulder, leftElbow, rightElbow]) : undefined,
  }
  return Object.fromEntries(Object.entries(result).filter(([, value]) => value !== undefined)) as FeatureSet
}
export function trackDeviationEvidence(pose: TargetPose, features: FeatureSet, now: number, previous: readonly DeviationTracker[], options: { persistenceMs?: number; changeMs?: number } = {}): DeviationTrackingResult { const persistence = options.persistenceMs ?? 850; const change = options.changeMs ?? 650; const trackers = previous.filter((tracker) => tracker.deviation.pose === pose).map((tracker) => ({ ...tracker, deviation: { ...tracker.deviation } })); const events: DeviationTrackingResult['events'] = []; for (const tracker of [...trackers]) { const value = features[tracker.deviation.featureKey]; const range = ranges[pose][tracker.deviation.featureKey]; if (!value || value.confidence < .58) { tracker.suppressed = true; continue } const inside = value.value >= range![0] && value.value <= range![1]; if (inside) { if (!tracker.insideSince) tracker.insideSince=now; if(now-tracker.insideSince>=change){ const evidence={...tracker.deviation,persistenceMs:now-(tracker.activeAt??now),trend:'improving' as const}; events.push({type:'resolved',evidence}); trackers.splice(trackers.indexOf(tracker),1) }; continue } tracker.insideSince=0; tracker.suppressed=false; if (tracker.activeAt === undefined && now-tracker.firstOutsideAt>=persistence) { tracker.activeAt=now; events.push({type:'started',evidence:{...tracker.deviation,persistenceMs:0,trend:'steady'}}) } }
for (const [key, range] of Object.entries(ranges[pose]) as [FeatureKey, readonly [number,number]][]) { const value=features[key]; if(!value || value.confidence<.58 || (value.value>=range[0]&&value.value<=range[1]) || trackers.some(t=>t.deviation.featureKey===key)) continue; const distance=value.value<range[0]?(range[0]-value.value)/(range[1]-range[0]):(value.value-range[1])/(range[1]-range[0]); trackers.push({deviation:{key:`${pose}:${key}`,pose,anatomicalArea:key.includes('left')?'left':key.includes('right')?'right':'body',featureKey:key,feature:key,metric:value.unit==='°'?'degrees':'shoulder widths',currentValue:value.value,targetRange:range,direction:value.value<range[0]?'increase':'decrease',normalizedDistance:distance,severity:distance>=.8?'large':distance>=.35?'moderate':'mild',confidence:value.confidence},firstOutsideAt:now,suppressed:false,lastDistance:distance,lastTrendAt:now,trend:'steady',lastEmittedSeverity:'mild',lastEmittedDirection:'increase',pendingChange:'',pendingChangeSince:0,insideSince:0}) }
return {trackers, active:trackers.filter(t=>t.activeAt!==undefined&&!t.suppressed).map(t=>({...t.deviation,persistenceMs:now-(t.activeAt??now),trend:t.trend})),events} }
