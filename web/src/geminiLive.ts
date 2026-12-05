import type { RunningCoachContext } from '../../shared/runProtocol'
import { GoogleGenAI, Modality, Behavior, FunctionResponseScheduling, type Session, type LiveServerMessage } from '@google/genai'
import { encodePcm, decodePcm, stopReason } from './liveAudio'
import type { CoachContext } from './coaching'

export type CoachToolName =
  | 'pause_run'
  | 'resume_run'
  | 'begin_session'
  | 'stay_silent'
  | 'advance_pose'
  | 'extend_hold'
  | 'repeat_pose'
  | 'offer_rest'
  | 'end_session'

export type CoachToolCall = {
  name: CoachToolName
  arguments: Record<string, unknown>
}

export type GeminiLiveClient = {
  startGreeting(): void
  sendCoachContext(context: CoachContext): void
  sendRunContext(context: RunningCoachContext): void
  close(): void
}

export type RealtimeTraceEntry = {
  at_ms: number
  direction: 'client' | 'server' | 'local'
  type: string
  detail: string
  payload?: unknown
}

type ConnectOptions = {
  coachingMode?: 'running'
  model: string
  apiKey: string
  audioElement: HTMLAudioElement
  onStatus(status: string): void
  onTranscript(transcript: string): void
  onTrace(entry: RealtimeTraceEntry): void
  onToolCall(call: CoachToolCall): Promise<Record<string, unknown>>
}

const COACH_INSTRUCTIONS = `You are a warm, calm, concise yoga coach for a healthy adult demo. Sound like a person coaching one practitioner, not a diagnostic system.
At the beginning, greet the practitioner, briefly explain that this is a short standing routine, and ask whether they would like to start. Do not start coaching until they agree. When they agree, call begin_session before speaking. After an accepted tool result, warmly acknowledge the start and invite them to stand comfortably in Mountain in one short sentence. Follow coach_follow_up from other tool results, unless instructed to stay silent.
Use only pose_introduction, natural_guidance, measurements, and observations supplied in Coach Context. Never infer unseen body details, pain, fatigue, injury, safety, correctness, or medical risk. Never say perfect, correct, or safe form.
On routine_transition, introduce the new target in one or two natural sentences using pose_introduction. For a correction, use natural_guidance as the factual basis but phrase it conversationally. If the first two deviations describe the same feature on both sides, combine them into one bilateral cue. Give only one adjustment at a time.
Respect speech_allowed=false by calling stay_silent. Mountain is a neutral reset. During unstable tracking or pose transitions, prefer stay_silent. Positive feedback requires a hold milestone, improving trend, or resolved deviation.
Never say that an adjustment exists without actually giving the adjustment. Avoid robotic phrases such as move your arm, target range, deviation, metric, confidence, or degrees. Use anatomical left and right exactly as supplied.
The application validates every tool and remains authoritative for timing, transitions, tracking, and stop behavior.`
const MIN_DECISION_INTERVAL_MS = 2_000

const TOOLS = [
  tool('begin_session', 'Begin the routine only after the practitioner clearly agrees to start.', {
    consent: { type: 'boolean', enum: [true] },
  }, ['consent']),
  tool('stay_silent', 'Make the adaptive decision observable without speaking.', {
    reason: enumString(['no_new_evidence', 'cooldown', 'unstable_tracking', 'cue_already_given', 'no_grounded_cue']),
  }, ['reason']),
  tool('advance_pose', 'Request advancement from the current routine step. expected_step is optional and validated when supplied.', {
    expected_step: { type: 'integer' },
    reason: enumString(['hold_completed', 'practitioner_request']),
  }, ['reason']),
  tool('extend_hold', 'Add exactly five seconds to the current hold. expected_step is optional. Only the first extension is automatic.', {
    expected_step: { type: 'integer' },
    seconds: { type: 'integer', enum: [5] },
    reason: { type: 'string' },
    practitioner_confirmed: { type: 'boolean' },
  }, ['seconds', 'reason', 'practitioner_confirmed']),
  tool('repeat_pose', 'Restart the current pose hold. expected_step is optional.', {
    expected_step: { type: 'integer' },
    reason: { type: 'string' },
  }, ['reason']),
  tool('offer_rest', 'Offer a return to neutral Mountain or ending; this does not silently change the routine.', {
    reason: enumString(['practitioner_request', 'discomfort', 'tracking_recovery', 'coach_judgment']),
  }, ['reason']),
  tool('end_session', 'Request Session termination. Spoken stop is separately enforced immediately by the app.', {
    reason: enumString(['practitioner_request', 'stop', 'discomfort']),
  }, ['reason']),
]

const RUNNING_INSTRUCTIONS = `You are Para, a concise, warm running-in-place rhythm coach. The Practitioner has explicitly started the session in the app. This is a non-medical camera-based rhythm practice.
Use only the supplied RUN_CONTEXT measurements. Cadence is an estimated number of alternating steps per minute. Do not invent distance, speed, min/km pace, calories, heart rate, VO2 max, foot-strike details, fatigue, or fitness scores. Never claim a form or cadence is safe, perfect, or medically beneficial.
Speak at most one or two short sentences per update, grounded in natural_guidance. If speech_allowed=false, call stay_silent. If tracking is missing, ask for the indicated body parts to be brought into view rather than judging pacing. When cadence is below target, invite gently matching one step to each beat, without urging strenuous effort. Above target, invite easing the rhythm. Respect discomfort and any request to stop immediately. The Practitioner can choose a comfortable target or pause.
Use pause_run and resume_run only when asked. Call end_session for stop, discomfort, or an explicit end request. Keep silence between meaningful pace changes and milestones. Do not ask to start again after the app has started.`
const RUNNING_TOOLS = [
  TOOLS[1],
  tool('pause_run', 'Pause the running-in-place session when requested.', {}, []),
  tool('resume_run', 'Resume the running-in-place session when requested.', {}, []),
  TOOLS[6],
]

// Gemini Live sends 16 kHz PCM input and returns 24 kHz PCM audio.
export async function connectGeminiLive(options: ConnectOptions): Promise<GeminiLiveClient> {
  const running = options.coachingMode === 'running'
  const tools = running ? RUNNING_TOOLS : TOOLS
  const startedAt = performance.now()
  const trace = (direction: RealtimeTraceEntry['direction'], type: string, detail: string, payload?: unknown) =>
    options.onTrace({ at_ms: Math.round(performance.now() - startedAt), direction, type, detail, payload })
  let session: Session | undefined
  let microphone: MediaStream | undefined
  let audio: AudioContext | undefined
  let capture: AudioWorkletNode | undefined
  let source: MediaStreamAudioSourceNode | undefined
  let closed = false
  let responseActive = false
  let userSpeaking = false
  let pending: CoachContext | RunningCoachContext | null = null
  let pendingTimer: ReturnType<typeof setTimeout> | undefined
  let lastContextAt = -Infinity
  let playbackAt = 0
  let transcript = ''
  let inputTranscript = ''
  let stopRequested = false
  const playing = new Set<AudioBufferSourceNode>()
  const cancelledCalls = new Set<string>()

  function clearPlayback() {
    for (const node of playing) { node.onended = null; try { node.stop() } catch {} }
    playing.clear()
    playbackAt = 0
  }
  function cleanup(status: string) {
    if (closed) return
    closed = true
    clearTimeout(pendingTimer)
    if (capture) capture.port.onmessage = null
    capture?.disconnect()
    source?.disconnect()
    microphone?.getTracks().forEach(track => track.stop())
    clearPlayback()
    void audio?.close()
    session?.close()
    options.onStatus(status)
  }
  function flush() {
    if (closed || responseActive || userSpeaking || playing.size || !pending) return
    const delay = MIN_DECISION_INTERVAL_MS - (performance.now() - lastContextAt)
    clearTimeout(pendingTimer)
    if (delay > 0) { pendingTimer = setTimeout(flush, delay); return }
    const context = pending
    pending = null
    lastContextAt = performance.now()
    responseActive = true
    session?.sendClientContent({ turns: [{ role: 'user', parts: [{ text:
      'mode' in context
        ? `Give one brief pacing cue using only natural_guidance and measured cadence. Respect speech_allowed=false by staying silent. RUN_CONTEXT v1\n${JSON.stringify(context)}`
        : `Make exactly one grounded decision. For routine_transition introduce pose_introduction briefly. Otherwise respect speech_allowed=false with stay_silent; if no deviation or positive_evidence, stay_silent. Combine bilateral cues. COACH_CONTEXT v1\n${JSON.stringify(context)}`,
    }] }], turnComplete: true })
    trace('client', 'coach_context', `sequence=${context.sequence}`)
  }
  async function handleMessage(message: LiveServerMessage) {
    if (closed) return
    for (const id of message.toolCallCancellation?.ids ?? []) cancelledCalls.add(id)
    const content = message.serverContent
    if (content?.interrupted) {
      clearPlayback()
      responseActive = false
      userSpeaking = true
      pending = null
      trace('server', 'interrupted', 'Practitioner interrupted coach audio.')
    }
    if (content?.inputTranscription?.text) {
      userSpeaking = true
      pending = null
      inputTranscript += content.inputTranscription.text
      trace('server', 'input_transcription', content.inputTranscription.text)
      const reason = stopReason(inputTranscript)
      if (reason && !stopRequested) {
        stopRequested = true
        clearPlayback()
        await options.onToolCall({ name: 'end_session', arguments: { reason } })
        if (closed) return
      }
    }
    if (content?.outputTranscription?.text) {
      transcript += content.outputTranscription.text
      options.onTranscript(transcript)
    }
    for (const part of content?.modelTurn?.parts ?? []) {
      if (!part.inlineData?.data || !part.inlineData.mimeType?.startsWith('audio/pcm') || !audio) continue
      responseActive = true
      const samples = decodePcm(part.inlineData.data)
      const buffer = audio.createBuffer(1, samples.length, 24000)
      buffer.getChannelData(0).set(samples)
      const node = audio.createBufferSource()
      node.buffer = buffer
      node.connect(audio.destination)
      playing.add(node)
      node.onended = () => { playing.delete(node); flush() }
      playbackAt = Math.max(audio.currentTime, playbackAt)
      node.start(playbackAt)
      playbackAt += buffer.duration
    }
    for (const call of message.toolCall?.functionCalls ?? []) {
      if (closed || (call.id && cancelledCalls.has(call.id))) continue
      const name = call.name as CoachToolName
      const known = tools.some(tool => tool.name === name)
      let result: Record<string, unknown>
      try {
        result = known ? await options.onToolCall({ name, arguments: call.args ?? {} }) : { accepted: false, error: 'unknown_tool' }
      } catch { result = { accepted: false, error: 'tool_failed' } }
      trace('local', 'function_result', name, result)
      // Ending a session may synchronously close the client. Never send on a closed socket.
      if (closed || (call.id && cancelledCalls.has(call.id))) continue
      session?.sendToolResponse({ functionResponses: [{ id: call.id, name: call.name, response: { ...result, coach_follow_up: toolFollowUpInstruction(name, result) },
        ...(name === 'stay_silent' || name === 'end_session' ? { scheduling: FunctionResponseScheduling.SILENT } : {}),
      }] })
      if (name === 'stay_silent') responseActive = false
    }
    if (content?.turnComplete) {
      responseActive = false
      userSpeaking = false
      transcript = ''
      inputTranscript = ''
      trace('server', 'turn_complete', 'Gemini turn complete.')
      flush()
    }
    if (message.goAway) {
      trace('server', 'go_away', 'Gemini session is expiring; reconnect to continue.')
      cleanup('offline')
    }
  }

  try {
    options.onStatus('requesting microphone')
    microphone = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    audio = new AudioContext({ sampleRate: 16000 })
    await audio.resume()
    const ai = new GoogleGenAI({ apiKey: options.apiKey, httpOptions: { apiVersion: 'v1beta' } })
    options.onStatus('connecting to Gemini Live')
    session = await ai.live.connect({
      model: options.model,
      config: {
        responseModalities: [Modality.AUDIO], systemInstruction: running ? RUNNING_INSTRUCTIONS : COACH_INSTRUCTIONS,
        inputAudioTranscription: {}, outputAudioTranscription: {},
        tools: [{ functionDeclarations: tools }],
        contextWindowCompression: { slidingWindow: {} },
      },
      callbacks: {
        onmessage: message => { void handleMessage(message).catch(() => cleanup('error: Gemini response could not be processed')) },
        onerror: () => cleanup('error: Gemini Live connection failed'),
        onclose: () => cleanup('offline'),
      },
    })
    if (closed) { session.close(); throw new Error('Gemini Live connection closed during setup.') }
    // Capture only: processor emits no audio, avoiding microphone feedback.
    const workletUrl = URL.createObjectURL(new Blob([`
      class Capture extends AudioWorkletProcessor {
        constructor() { super(); this.samples = new Float32Array(2048); this.used = 0; }
        process(inputs) {
          const channel = inputs[0]?.[0];
          if (channel) for (let i = 0; i < channel.length; i++) {
            this.samples[this.used++] = channel[i];
            if (this.used === this.samples.length) { this.port.postMessage(this.samples); this.used = 0; }
          }
          return true;
        }
      }
      registerProcessor('gemini-pcm-capture', Capture);
    `], { type: 'text/javascript' }))
    try { await audio.audioWorklet.addModule(workletUrl) } finally { URL.revokeObjectURL(workletUrl) }
    if (closed) throw new Error('Gemini Live connection closed during audio setup.')
    source = audio.createMediaStreamSource(microphone)
    capture = new AudioWorkletNode(audio, 'gemini-pcm-capture')
    capture.port.onmessage = (event: MessageEvent<Float32Array>) => {
      if (closed || !session || !audio) return
      try {
        session.sendRealtimeInput({ audio: { data: encodePcm(event.data, audio.sampleRate), mimeType: 'audio/pcm;rate=16000' } })
      } catch { cleanup('error: Gemini audio stream disconnected') }
    }
    source.connect(capture)
    capture.connect(audio.destination)
    options.onStatus('connected')
    trace('local', 'session_ready', options.model)
  } catch (error) {
    cleanup('error')
    // Do not expose transport URLs, which may contain the credential.
    throw new Error(error instanceof DOMException ? error.message : 'Could not connect to Gemini Live. Check the API key, model access, and microphone permission.')
  }

  return {
    startGreeting() {
      if (closed || responseActive) return
      responseActive = true
      session?.sendClientContent({ turns: [{ role: 'user', parts: [{ text: running ? 'The running-in-place session has started. Briefly greet me and invite an easy rhythm, with one step on each metronome beat. Keep it to two sentences.' : 'Greet me warmly in at most three short sentences, explain this short standing yoga routine, and ask: Would you like to start?' }] }], turnComplete: true })
    },
    sendCoachContext(context) { if (!closed) { pending = choosePendingContext(pending && !('mode' in pending) ? pending : null, context); flush() } },
    sendRunContext(context) { if (!closed && running) { pending = context; flush() } },
    close() { cleanup('off') },
  }
}

function choosePendingContext(current: CoachContext | null, candidate: CoachContext) {
  if (!current) return candidate
  const priority: Record<CoachContext['update_reason'], number> = {
    stable_heartbeat: 0,
    meaningful_movement: 1,
    hold_milestone: 2,
    pose_event: 3,
    routine_transition: 4,
  }
  return priority[candidate.update_reason] >= priority[current.update_reason] ? candidate : current
}

function enumString(values: string[]) { return { type: 'string', enum: values } }
function tool(name: CoachToolName, description: string, properties: Record<string, unknown>, required: string[]) {
  return { name, description, behavior: name === 'stay_silent' ? Behavior.NON_BLOCKING : Behavior.BLOCKING, parametersJsonSchema: { type: 'object', properties, required, additionalProperties: false } }
}

function toolFollowUpInstruction(name: CoachToolName, result: Record<string, unknown>) {
  if (name === 'stay_silent' || name === 'end_session') return 'Remain silent.'
  if (result.accepted !== true) return 'Briefly explain that the requested action is not available using only the tool result.'
  if (name === 'pause_run') return 'Briefly acknowledge that the running session is paused.'
  if (name === 'resume_run') return 'Briefly acknowledge that the running session has resumed.'
  if (name === 'begin_session') return 'Warmly acknowledge the start and ask the practitioner to stand comfortably in Mountain in one short sentence.'
  if (name === 'extend_hold') return 'Say five seconds have been added and encourage an easy breath in one short sentence.'
  if (name === 'repeat_pose') return 'Invite the practitioner to reset comfortably for the repeated pose in one short sentence.'
  if (name === 'offer_rest') return 'Offer Mountain or ending with one short question.'
  return 'Acknowledge the validated routine action in one short sentence.'
}
