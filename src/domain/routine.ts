export type RoutinePhase = 'idle' | 'awaiting_pose' | 'holding' | 'awaiting_advance' | 'paused'
export type ActiveRoutinePhase = Exclude<RoutinePhase, 'idle' | 'paused'>
export type RoutineStep = { pose: TargetPose; holdMs: number }
import type { TargetPose } from './pose'
export type RoutineRuntime = { phase: RoutinePhase; resumePhase: ActiveRoutinePhase; stepIndex: number; round: number; holdMs: number; extraHoldMs: number; extensionCount: number; lastTickAt: number; targetWaitingSince: number; inactivityStage: 0 | 1 | 2; holdCompletionEmitted: boolean; holdArmed: boolean }
export const ROUTINE_ROUNDS = 2
export const ROUTINE_HOLD_MS = 5_000
export const FIRST_ROUND_SETUP_MOUNTAIN_MS = ROUTINE_HOLD_MS
export const ROUTINE_STEPS: readonly RoutineStep[] = [
  { pose: 'mountain', holdMs: ROUTINE_HOLD_MS }, { pose: 'chair', holdMs: ROUTINE_HOLD_MS }, { pose: 'mountain', holdMs: ROUTINE_HOLD_MS }, { pose: 'warrior_ii_left', holdMs: ROUTINE_HOLD_MS }, { pose: 'mountain', holdMs: ROUTINE_HOLD_MS }, { pose: 'warrior_ii_right', holdMs: ROUTINE_HOLD_MS }, { pose: 'mountain', holdMs: ROUTINE_HOLD_MS },
]
export function createRoutineRuntime(now = 0): RoutineRuntime { return { phase: 'idle', resumePhase: 'awaiting_pose', stepIndex: 0, round: 1, holdMs: 0, extraHoldMs: 0, extensionCount: 0, lastTickAt: now, targetWaitingSince: 0, inactivityStage: 0, holdCompletionEmitted: false, holdArmed: false } }
export function routineStepAt(stepIndex: number): RoutineStep { const step = ROUTINE_STEPS[stepIndex]; if (!step) throw new RangeError(`No guided-routine step exists at index ${stepIndex}.`); return step }
export function routineTargetHoldMs(routine: Pick<RoutineRuntime, 'round' | 'stepIndex' | 'extraHoldMs'>) { return (routine.round === 1 && routine.stepIndex === 0 ? FIRST_ROUND_SETUP_MOUNTAIN_MS : routineStepAt(routine.stepIndex).holdMs) + routine.extraHoldMs }
export function isFinalRoutineStep(routine: Pick<RoutineRuntime, 'round' | 'stepIndex'>) { return routine.round >= ROUTINE_ROUNDS && routine.stepIndex === ROUTINE_STEPS.length - 1 }
export function nextRoutineLocation(routine: Pick<RoutineRuntime, 'round' | 'stepIndex'>): Pick<RoutineRuntime, 'round' | 'stepIndex'> | null { if (isFinalRoutineStep(routine)) return null; return routine.stepIndex === ROUTINE_STEPS.length - 1 ? { round: routine.round + 1, stepIndex: 1 } : { round: routine.round, stepIndex: routine.stepIndex + 1 } }
