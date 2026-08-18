import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { decideRoutineTool } from '../../src/domain/coachTools'
import { createRoutineRuntime } from '../../src/domain/routine'

test('coach cannot begin without consent or bypass the device-local hold gate', () => {
  const awaitingPose = { ...createRoutineRuntime(), phase: 'awaiting_pose' as const }
  assert.equal(decideRoutineTool(createRoutineRuntime(), 'begin_session').accepted, false)
  assert.equal(decideRoutineTool(createRoutineRuntime(), 'begin_session', { consent: true }).action, 'begin')
  assert.deepEqual(decideRoutineTool(awaitingPose, 'advance_pose'), { accepted: false, reason: 'A target can advance only after its device-measured hold is complete.', action: 'none' })
})

test('voice may only advance a completed target and may pause or resume the routine', () => {
  const completed = { ...createRoutineRuntime(), phase: 'awaiting_advance' as const }
  const paused = { ...createRoutineRuntime(), phase: 'paused' as const }
  assert.equal(decideRoutineTool(completed, 'advance_pose', { expected_step: 1 }).action, 'advance')
  assert.equal(decideRoutineTool(completed, 'advance_pose', { expected_step: 2 }).accepted, false)
  assert.equal(decideRoutineTool(completed, 'pause_session').action, 'pause')
  assert.equal(decideRoutineTool(paused, 'continue_session').action, 'continue')
  assert.equal(decideRoutineTool(completed, 'end_session').action, 'end')
  assert.equal(decideRoutineTool(createRoutineRuntime(), 'end_session').action, 'end')
})
