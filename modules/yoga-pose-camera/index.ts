import { requireNativeViewManager } from 'expo-modules-core'
import type { ViewProps } from 'react-native'

export type PoseLandmark = { x: number; y: number; z: number; visibility: number; presence: number }
export type PoseDiagnostics = { delegate: 'gpu' | 'cpu'; fps: number; inferenceMs: number; landmarkCount: number; landmarks: PoseLandmark[]; sequence: number; sourceHeight: number; sourceWidth: number }
type Props = ViewProps & { active?: boolean; onPose?: (event: { nativeEvent: PoseDiagnostics }) => void; onStatus?: (event: { nativeEvent: { state: string; message?: string } }) => void }
export default requireNativeViewManager<Props>('YogaPoseCamera')
