import type { RoutineRuntime } from './routine'

export const COACH_TOOL_NAMES = ['begin_session', 'advance_pose', 'pause_session', 'continue_session', 'end_session'] as const
export type CoachToolName = typeof COACH_TOOL_NAMES[number]
export type RoutineToolAction = 'none' | 'begin' | 'advance' | 'pause' | 'continue' | 'end'
export type RoutineToolDecision = { accepted: boolean; reason: string; action: RoutineToolAction }

/** Lets the coach orchestrate the routine without overriding device-local pose evidence. */
export function decideRoutineTool(routine: RoutineRuntime, name: CoachToolName, args: Record<string, unknown> = {}): RoutineToolDecision {
  switch (name) {
    case 'begin_session':
      if (args.consent !== true) return { accepted: false, reason: 'Explicit practitioner consent is required before the routine begins.', action: 'none' }
      return routine.phase === 'idle'
        ? { accepted: true, reason: 'The guided routine is ready for device-local target acquisition.', action: 'begin' }
        : { accepted: true, reason: 'The guided routine is already active.', action: 'none' }
    case 'advance_pose':
      if (args.expected_step !== undefined && Number(args.expected_step) !== routine.stepIndex + 1) {
        return { accepted: false, reason: 'The requested routine step is stale.', action: 'none' }
      }
      return routine.phase === 'awaiting_advance'
        ? { accepted: true, reason: 'The completed target may advance.', action: 'advance' }
        : { accepted: false, reason: 'A target can advance only after its device-measured hold is complete.', action: 'none' }
    case 'pause_session':
      return routine.phase !== 'idle' && routine.phase !== 'paused'
        ? { accepted: true, reason: 'The guided routine is paused.', action: 'pause' }
        : { accepted: false, reason: routine.phase === 'paused' ? 'The guided routine is already paused.' : 'There is no active guided routine to pause.', action: 'none' }
    case 'continue_session':
      return routine.phase === 'paused'
        ? { accepted: true, reason: 'The guided routine is resumed; device-local pose validation remains required.', action: 'continue' }
        : { accepted: false, reason: 'The guided routine is not paused.', action: 'none' }
    case 'end_session':
      return { accepted: true, reason: routine.phase === 'idle' ? 'The coach session is ended before the routine begins.' : 'The guided routine is ended.', action: 'end' }
  }
}
