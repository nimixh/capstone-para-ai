import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const moduleUrl = source => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64')
const compile = source => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const audioUrl = moduleUrl(compile(await readFile(new URL('../src/liveAudio.ts', import.meta.url), 'utf8')))
const { encodePcm, decodePcm, stopReason } = await import(audioUrl)

test('PCM uses little endian signed 16-bit samples and preserves amplitude', () => {
  const samples = new Float32Array([-1, -.5, 0, .5, 1, 2, -2])
  const decoded = decodePcm(encodePcm(samples, 16000))
  assert.equal(decoded.length, samples.length)
  for (let i = 0; i < samples.length; i++) assert.ok(Math.abs(decoded[i] - Math.max(-1, Math.min(1, samples[i]))) < .00004)
  assert.deepEqual([...Uint8Array.from(atob(encodePcm(new Float32Array([-1, 1]), 16000)), c => c.charCodeAt(0))], [0, 128, 255, 127])
})
test('48 kHz microphone input is downsampled to 16 kHz', () => {
  const samples = new Float32Array(4800).fill(.25)
  const decoded = decodePcm(encodePcm(samples, 48000))
  assert.equal(decoded.length, 1600)
  assert.ok(decoded.every(sample => Math.abs(sample - .25) < .00004))
})
test('spoken stop and discomfort take the immediate session-end path', () => {
  assert.equal(stopReason('Please stop.'), 'stop')
  assert.equal(stopReason('End my session'), 'stop')
  assert.equal(stopReason('I feel dizzy'), 'discomfort')
  assert.equal(stopReason('Yes, begin the routine'), null)
})

const sdkUrl = moduleUrl(`
export class GoogleGenAI { constructor() { this.live = { connect: async options => globalThis.liveHarness.connect(options) } } }
export const Modality = { AUDIO: 'AUDIO' };
export const Behavior = { BLOCKING: 'BLOCKING', NON_BLOCKING: 'NON_BLOCKING' };
export const FunctionResponseScheduling = { SILENT: 'SILENT' };
`)
const transportSource = compile(await readFile(new URL('../src/geminiLive.ts', import.meta.url), 'utf8'))
  .replace("'@google/genai'", JSON.stringify(sdkUrl)).replace("'./liveAudio'", JSON.stringify(audioUrl))
const { connectGeminiLive } = await import(moduleUrl(transportSource))

function harness({ fail = false, onTool } = {}) {
  const state = { stopped: 0, audioClosed: 0, socketClosed: 0, disconnected: 0, input: [], output: [], statuses: [], calls: [], nodes: [] }
  const track = { stop() { state.stopped++ } }
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) } } })
  globalThis.AudioContext = class {
    sampleRate = 16000; currentTime = 0; destination = {}
    audioWorklet = { addModule: async () => {} }
    async resume() {}
    async close() { state.audioClosed++ }
    createMediaStreamSource() { return { connect() {}, disconnect() { state.disconnected++ } } }
    createBuffer(channels, length, rate) { return { duration: length / rate, getChannelData: () => new Float32Array(length) } }
    createBufferSource() { const node = { connect() {}, start() {}, stop() { state.playbackStopped = true } }; state.nodes.push(node); return node }
  }
  globalThis.AudioWorkletNode = class {
    port = {}
    constructor() { state.capture = this }
    connect() {}
    disconnect() { state.disconnected++ }
  }
  const session = {
    sendClientContent(v) { state.input.push(v) },
    sendRealtimeInput(v) { state.output.push(v) },
    sendToolResponse(v) { state.output.push(v) },
    close() { state.socketClosed++ },
  }
  globalThis.liveHarness = { async connect(options) { state.config = options.config; state.callbacks = options.callbacks; if (fail) throw new Error('secret-in-error'); return session } }
  state.options = { model: 'gemini-4-live', apiKey: 'test-secret', onStatus: v => state.statuses.push(v), onTrace() {}, onTranscript: v => { state.transcript = v }, async onToolCall(call) { state.calls.push(call); return onTool ? onTool(call) : { accepted: true } } }
  return state
}
const tick = () => new Promise(resolve => setImmediate(resolve))

test('Live dispatches consent tools, returns results, transcribes, streams PCM, and releases resources', async () => {
  const state = harness()
  const client = await connectGeminiLive(state.options)
  assert.deepEqual(state.config.responseModalities, ['AUDIO'])
  client.startGreeting()
  assert.equal(state.input.length, 1)
  await state.callbacks.onmessage({ toolCall: { functionCalls: [{ id: 'begin-1', name: 'begin_session', args: { consent: true } }] } })
  await tick()
  assert.deepEqual(state.calls, [{ name: 'begin_session', arguments: { consent: true } }])
  assert.equal(state.output[0].functionResponses[0].id, 'begin-1')
  state.capture.port.onmessage({ data: new Float32Array(2048) })
  assert.equal(state.output[1].audio.mimeType, 'audio/pcm;rate=16000')
  state.callbacks.onmessage({ serverContent: { outputTranscription: { text: 'Welcome.' }, modelTurn: { parts: [{ inlineData: { data: encodePcm(new Float32Array(20), 16000), mimeType: 'audio/pcm;rate=24000' } }] } } })
  assert.equal(state.transcript, 'Welcome.')
  assert.equal(state.nodes.length, 1)
  client.close(); client.close()
  assert.equal(state.stopped, 1)
  assert.equal(state.audioClosed, 1)
  assert.equal(state.socketClosed, 1)
  assert.equal(state.capture.port.onmessage, null)
})
test('interruption stops queued audio; spoken stop closes without sending on the closed socket', async () => {
  let client
  const state = harness({ onTool: () => { client.close(); return { accepted: true } } })
  client = await connectGeminiLive(state.options)
  state.callbacks.onmessage({ serverContent: { modelTurn: { parts: [{ inlineData: { data: encodePcm(new Float32Array(10), 16000), mimeType: 'audio/pcm;rate=24000' } }] } } })
  state.callbacks.onmessage({ serverContent: { interrupted: true } })
  assert.equal(state.playbackStopped, true)
  state.callbacks.onmessage({ serverContent: { inputTranscription: { text: 'Stop the session' } } })
  await tick()
  assert.equal(state.calls[0].name, 'end_session')
  assert.equal(state.calls[0].arguments.reason, 'stop')
  assert.equal(state.output.length, 0)
})
test('cancelled tool calls never execute; unknown tools are rejected', async () => {
  const state = harness()
  const client = await connectGeminiLive(state.options)
  state.callbacks.onmessage({ toolCallCancellation: { ids: ['cancelled'] } })
  state.callbacks.onmessage({ toolCall: { functionCalls: [{ id: 'cancelled', name: 'begin_session', args: { consent: true } }, { id: 'unknown', name: 'invented_tool' }] } })
  await tick()
  assert.equal(state.calls.length, 0)
  assert.equal(state.output[0].functionResponses[0].response.error, 'unknown_tool')
  client.close()
})
test('connection failures release the mic and redact transport errors', async () => {
  const state = harness({ fail: true })
  await assert.rejects(connectGeminiLive(state.options), error => !error.message.includes('secret-in-error'))
  assert.equal(state.stopped, 1)
  assert.equal(state.audioClosed, 1)
})

test('running mode offers running controls and sends cadence context without yoga prompts', async () => {
  const state = harness()
  state.options.coachingMode = 'running'
  const client = await connectGeminiLive(state.options)
  const names = state.config.tools[0].functionDeclarations.map(t => t.name)
  assert.deepEqual(names, ['stay_silent', 'pause_run', 'resume_run', 'end_session'])
  assert.match(state.config.systemInstruction, /running-in-place/)
  client.sendRunContext({ mode: 'camera-running', sequence: 1, elapsed_s: 20, target_spm: 120, cadence_spm: 100, estimated_steps: 34, tracking_confidence: .9, pacing: 'slower', update_reason: 'pace_change', natural_guidance: 'Try one step on each beat.', speech_allowed: true })
  assert.match(state.input[0].turns[0].parts[0].text, /RUN_CONTEXT/)
  assert.doesNotMatch(state.input[0].turns[0].parts[0].text, /pose_introduction|Mountain/)
  state.callbacks.onmessage({ toolCall: { functionCalls: [{ id: 'pause-1', name: 'pause_run', args: {} }] } })
  await tick()
  assert.equal(state.calls[0].name, 'pause_run')
  client.close()
})
