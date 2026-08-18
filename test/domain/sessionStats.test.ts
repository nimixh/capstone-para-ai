import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createHoldMeasurement, finishHoldMeasurement, parseSessionHistory, summarizeSession } from '../../src/domain/sessionStats'
test('finishes and summarizes holds',()=>{const hold=createHoldMeasurement('chair',1,1,1000,'one');Object.assign(hold,{trackedMs:1000,recognizedMs:800,matchWeightedMs:72000,matchMeasuredMs:1000,visibilityWeightedMs:900});const finished=finishHoldMeasurement(hold,1000);assert.equal(finished.averageMatch,72);assert.deepEqual(summarizeSession('s','2026-08-13T12:00:00.000Z',1000,true,[finished]).poses[0]?.completedHolds,1)})
test('parses valid capped history and rejects malformed data',()=>{const s=summarizeSession('s','2026-08-13T12:00:00.000Z',1,true,[]);assert.equal(parseSessionHistory(JSON.stringify(Array.from({length:21},(_,i)=>({...s,id:String(i)})))).length,20);assert.deepEqual(parseSessionHistory('{bad'),[])})
