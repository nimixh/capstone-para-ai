import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { FIRST_ROUND_SETUP_MOUNTAIN_MS, ROUTINE_STEPS, createRoutineRuntime, nextRoutineLocation, routineTargetHoldMs } from '../../src/domain/routine'
test('routine starts with setup Mountain and skips it in round two', () => { const runtime=createRoutineRuntime(123); assert.equal(routineTargetHoldMs(runtime),FIRST_ROUND_SETUP_MOUNTAIN_MS); let location:{round:number;stepIndex:number}|null={round:1,stepIndex:0}; const seen:string[]=[]; while(location){seen.push(`${location.round}:${location.stepIndex}`);location=nextRoutineLocation(location)} assert.equal(seen.at(-1),'2:6');assert.equal(seen.includes('2:0'),false);assert.equal(ROUTINE_STEPS.length,7) })
