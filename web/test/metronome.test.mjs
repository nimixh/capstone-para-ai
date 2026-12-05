import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'
const source = await readFile(new URL('../src/metronome.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const { Metronome } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'))

function audioHarness(resume) {
  const notes = []
  globalThis.AudioContext = class {
    currentTime = 10; state = 'running'; destination = {}
    constructor() { globalThis.beatTestAudio = this }
    async resume() { if (resume) await resume }
    async close() { this.state = 'closed' }
    createOscillator() { const note = { frequency: {}, connect() {}, disconnect() {}, start(at) { note.at = at }, stop() {} }; notes.push(note); return note }
    createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} } }
  }
  return notes
}
test('beat scheduling skips missed beats instead of replaying a burst after camera stalls', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const notes = audioHarness()
  const metronome = new Metronome(() => {})
  await metronome.start(120)
  assert.equal(notes.length, 1)
  assert.ok(Math.abs(notes[0].at - 10.04) < .001)
  globalThis.beatTestAudio.currentTime = 14
  t.mock.timers.tick(25)
  assert.equal(notes.length, 2)
  assert.ok(notes[1].at >= 14)
  metronome.stop()
  t.mock.timers.tick(3000)
  assert.equal(notes.length, 2)
  metronome.close()
})
test('pausing during audio startup cannot start a late metronome', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  let resolve
  const resumed = new Promise(r => { resolve = r })
  const notes = audioHarness(resumed)
  const metronome = new Metronome(() => {})
  const starting = metronome.start(110)
  metronome.stop()
  resolve()
  await starting
  t.mock.timers.tick(1000)
  assert.equal(notes.length, 0)
  metronome.close()
})
