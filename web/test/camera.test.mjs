import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'
const source = await readFile(new URL('../src/camera.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const { openPortraitCamera } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'))
function setup({ landscape = false, failApply = false } = {}) {
  const state = { requested: null, applied: null, stopped: 0 }
  const track = {
    getSettings() { return landscape ? { width: 1280, height: 720 } : { width: 720, height: 1280 } },
    async applyConstraints(c) { state.applied = c; if (failApply) throw new Error('unsupported'); landscape = false },
    stop() { state.stopped++ },
  }
  const stream = { getVideoTracks: () => [track], getTracks: () => [track] }
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { async getUserMedia(c) { state.requested = c; return stream } } } })
  return { state, stream }
}
test('camera startup explicitly requires portrait capture, rather than only suggesting a size', async () => {
  const { state, stream } = setup()
  assert.equal(await openPortraitCamera(), stream)
  assert.equal(state.requested.audio, false)
  assert.equal(state.requested.video.aspectRatio.exact, 9 / 16)
  assert.equal(state.requested.video.resizeMode, 'crop-and-scale')
  assert.equal(state.applied, null)
})
test('a landscape Android stream is corrected at the track before it reaches preview or inference', async () => {
  const { state, stream } = setup({ landscape: true })
  assert.equal(await openPortraitCamera(), stream)
  assert.equal(state.applied.aspectRatio.exact, 9 / 16)
  assert.equal(state.stopped, 0)
})
test('failure to apply portrait constraints releases the camera', async () => {
  const { state } = setup({ landscape: true, failApply: true })
  await assert.rejects(openPortraitCamera())
  assert.equal(state.stopped, 1)
})
