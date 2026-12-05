import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'
const source = await readFile(new URL('../src/poseFrame.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const { measurePoseFrame, profileMatch, classifyPose } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'))

function mountain() {
  const landmarks = Array.from({length:33}, () => ({ x:.5, y:.5, z:0, visibility:.95, presence:.95 }))
  for (const [i,x,y] of [[11,.4,.2],[12,.6,.2],[13,.38,.35],[14,.62,.35],[15,.38,.5],[16,.62,.5],[23,.45,.5],[24,.55,.5],[25,.45,.7],[26,.55,.7],[27,.45,.9],[28,.55,.9]]) landmarks[i] = {x,y,z:0,visibility:.95,presence:.95}
  return landmarks
}
test('local preview recognizes full-body Mountain and produces a score before any session lifecycle', () => {
  const frame = measurePoseFrame(mountain(), null)
  assert.equal(frame.framing.ready, true)
  assert.equal(frame.framing.coverage, 1)
  assert.equal(frame.observation.pose, 'mountain')
  assert.equal(frame.observation.confidence, .95)
  assert.equal(profileMatch('mountain', frame.features), 100)
})
test('cropped knees and ankles are explained, never counted as a recognized Mountain', () => {
  const landmarks = mountain()
  for (const i of [25,26,27,28]) landmarks[i].y = 1.2
  const frame = measurePoseFrame(landmarks, null)
  assert.equal(frame.framing.ready, false)
  assert.equal(frame.framing.coverage, .5)
  assert.deepEqual(frame.framing.missing, ['knees','ankles'])
  assert.match(frame.framing.message, /knees, ankles/)
  assert.equal(frame.observation.pose, 'unknown')
  assert.equal(profileMatch('mountain', frame.features), null)
})
test('one unmeasurable required feature makes the profile score unavailable', () => {
  const frame = measurePoseFrame(mountain(), null)
  frame.features.stanceWidth.confidence = .1
  assert.equal(profileMatch('mountain', frame.features), null)
  assert.equal(classifyPose(frame.features).pose, 'unknown')
})
test('losing full-body evidence immediately clears recognition despite smoothing from a good frame', () => {
  const previous = measurePoseFrame(mountain(), null)
  const cropped = mountain()
  cropped[27].visibility = .3
  const frame = measurePoseFrame(cropped, previous.features)
  assert.equal(frame.observation.pose, 'unknown')
  assert.deepEqual(frame.framing.missing, ['ankles'])
})
test('missing body and low-confidence wrists give actionable setup feedback', () => {
  const absent = measurePoseFrame(null, null)
  assert.equal(absent.observation.pose, 'unknown')
  assert.equal(absent.framing.coverage, 0)
  assert.match(absent.framing.message, /full body/)
  const landmarks = mountain(); landmarks[15].visibility = .2
  assert.deepEqual(measurePoseFrame(landmarks,null).framing.missing, ['wrists'])
})
