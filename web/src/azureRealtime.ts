import type { CoachContext } from './coaching'

export type CoachToolName =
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

export type AzureRealtimeClient = {
  startGreeting(): void
  sendCoachContext(context: CoachContext): void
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
  resource: string
  deployment: string
  apiKey: string
  audioElement: HTMLAudioElement
  onStatus(status: string): void
  onTranscript(transcript: string): void
  onTrace(entry: RealtimeTraceEntry): void
  onToolCall(call: CoachToolCall): Promise<Record<string, unknown>>
}

const COACH_INSTRUCTIONS = `You are a warm, calm, concise yoga coach for a healthy adult demo. Sound like a person coaching one practitioner, not a diagnostic system.
At the beginning, greet the practitioner, briefly explain that this is a short standing routine, and ask whether they would like to start. Do not start coaching until they agree. When they agree, call begin_session without speaking in the same response; wait for the tool result before acknowledging them.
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

export async function connectAzureRealtime(options: ConnectOptions): Promise<AzureRealtimeClient> {
  const traceStartedAt = performance.now()
  const trace = (direction: RealtimeTraceEntry['direction'], type: string, detail: string, payload?: unknown) => {
    options.onTrace({ at_ms: Math.round(performance.now() - traceStartedAt), direction, type, detail, payload })
  }
  options.onStatus('requesting microphone')
  const microphone = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  })
  const peer = new RTCPeerConnection()
  const dataChannel = peer.createDataChannel('realtime-channel')
  const microphoneTrack = microphone.getAudioTracks()[0]
  let closed = false
  let responseActive = false
  let audioPlaying = false
  let userTurnActive = false
  let pendingContext: CoachContext | null = null
  let lastContextSentAt = 0
  let pendingTimer = 0

  peer.addTrack(microphoneTrack, microphone)
  peer.ontrack = (event) => {
    options.audioElement.srcObject = event.streams[0]
    void options.audioElement.play().catch(() => options.onStatus('tap the page to enable coach audio'))
  }
  peer.onconnectionstatechange = () => {
    options.onStatus(peer.connectionState)
    trace('local', 'peer.connection_state', peer.connectionState)
  }

  const send = (event: Record<string, unknown>) => {
    if (dataChannel.readyState !== 'open') throw new Error('Realtime data channel is not open.')
    dataChannel.send(JSON.stringify(event))
    trace('client', String(event.type), summarizeClientEvent(event), event.type === 'response.create' ? event : undefined)
  }

  const sendContext = (context: CoachContext) => {
    if (closed) return
    if (userTurnActive) return
    if (responseActive || audioPlaying) {
      pendingContext = choosePendingContext(pendingContext, context)
      return
    }
    const delay = MIN_DECISION_INTERVAL_MS - (performance.now() - lastContextSentAt)
    if (delay > 0) {
      pendingContext = choosePendingContext(pendingContext, context)
      if (!pendingTimer) {
        pendingTimer = window.setTimeout(() => {
          pendingTimer = 0
          const next = pendingContext
          pendingContext = null
          if (next) sendContext(next)
        }, delay)
      }
      return
    }
    responseActive = true
    lastContextSentAt = performance.now()
    send({
      type: 'response.create',
      event_id: `coach-context-${context.sequence}`,
      response: {
        conversation: 'none',
        metadata: { source: 'coach_context', sequence: String(context.sequence) },
        output_modalities: ['audio'],
        max_output_tokens: 300,
        instructions: `Make exactly one decision from this Coach Context. On routine_transition, briefly introduce target_pose using pose_introduction. Otherwise, if speech_allowed is false, call stay_silent. If deviations is nonempty and you speak, use natural_guidance from the first deviation as the factual cue; if the first two entries are the same feature on opposite sides, combine them into one bilateral instruction. Never read semantic_cue aloud or merely announce that an adjustment exists. If there is no deviation and no positive_evidence, call stay_silent. Mountain entry alone is not a reason to speak.`,
        input: [{
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: `COACH_CONTEXT v1\n${JSON.stringify(context)}` }],
        }],
      },
    })
  }

  const flushPendingContext = () => {
    if (closed || responseActive || audioPlaying || userTurnActive || !pendingContext) return
    const next = pendingContext
    pendingContext = null
    sendContext(next)
  }

  const startGreeting = () => {
    if (closed || responseActive || audioPlaying) return
    responseActive = true
    send({
      type: 'response.create',
      event_id: 'coach-greeting',
      response: {
        metadata: { source: 'greeting' },
        output_modalities: ['audio'],
        max_output_tokens: 300,
        instructions: 'Greet the practitioner warmly in no more than three short sentences. Say this is a short standing yoga routine, then ask exactly one question: Would you like to start?',
      },
    })
  }

  dataChannel.addEventListener('message', (message) => {
    void handleServerEvent(JSON.parse(message.data as string) as Record<string, any>)
  })

  async function handleServerEvent(event: Record<string, any>) {
    if (event.type === 'input_audio_buffer.speech_started') {
      trace('server', event.type, audioPlaying ? 'Practitioner speech interrupted coach audio.' : 'Practitioner speech started.')
      userTurnActive = true
      pendingContext = null
    }
    if (event.type === 'input_audio_buffer.speech_stopped') trace('server', event.type, 'Practitioner speech stopped.')
    if (event.type === 'output_audio_buffer.started') {
      audioPlaying = true
      microphoneTrack.enabled = false
      trace('server', event.type, 'Coach audio playback started.')
    }
    if (event.type === 'output_audio_buffer.stopped') {
      audioPlaying = false
      microphoneTrack.enabled = true
      trace('server', event.type, 'Coach audio playback stopped.')
      flushPendingContext()
    }
    if (event.type === 'response.created') responseActive = true
    if (event.type === 'response.output_audio_transcript.done') {
      const transcript = event.transcript ?? ''
      options.onTranscript(transcript)
      trace('server', event.type, transcript)
    }
    if (event.type === 'error') {
      options.onStatus(`error: ${event.error?.message ?? 'Realtime request failed'}`)
      trace('server', event.type, event.error?.message ?? 'Realtime request failed', event.error)
    }
    if (event.type !== 'response.done') return

    responseActive = false
    trace('server', event.type, `${event.response?.status ?? 'unknown'} response${event.response?.status_details?.reason ? ` · ${event.response.status_details.reason}` : ''}`, {
      id: event.response?.id,
      metadata: event.response?.metadata,
      status_details: event.response?.status_details,
      usage: event.response?.usage,
      output: (event.response?.output ?? []).map((item: Record<string, unknown>) => ({
        type: item.type,
        name: item.name,
        call_id: item.call_id,
        arguments: item.arguments,
      })),
    })
    const isAdaptiveResponse = event.response?.metadata?.source === 'coach_context'
    if (!isAdaptiveResponse) userTurnActive = false
    const calls = (event.response?.output ?? []).filter((item: Record<string, unknown>) => item.type === 'function_call')
    for (const item of calls) {
      const name = item.name as CoachToolName
      let args: Record<string, unknown> = {}
      try {
        args = JSON.parse(item.arguments || '{}')
      } catch {
        args = {}
      }
      trace('server', 'function_call', name, args)
      const result = await options.onToolCall({ name, arguments: args })
      trace('local', 'function_result', name, result)
      if (name !== 'stay_silent' && name !== 'end_session') {
        responseActive = true
        send({
          type: 'conversation.item.create',
          item: { type: 'function_call_output', call_id: item.call_id, output: JSON.stringify(result) },
        })
        send({
          type: 'response.create',
          response: {
            output_modalities: ['audio'],
            max_output_tokens: 240,
            instructions: toolFollowUpInstruction(name, result),
          },
        })
      }
    }
    flushPendingContext()
  }

  try {
    options.onStatus('creating Azure session')
    const tokenResponse = await fetch(`https://${options.resource}.openai.azure.com/openai/v1/realtime/client_secrets`, {
      method: 'POST',
      headers: { 'api-key': options.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session: {
          type: 'realtime',
          model: options.deployment,
          instructions: COACH_INSTRUCTIONS,
          max_output_tokens: 300,
          output_modalities: ['audio'],
          audio: {
            input: {
              noise_reduction: { type: 'far_field' },
              turn_detection: { type: 'semantic_vad', eagerness: 'low', create_response: true, interrupt_response: true },
            },
            output: { voice: 'marin' },
          },
          tools: TOOLS,
          tool_choice: 'auto',
          tracing: null,
        },
      }),
    })
    if (!tokenResponse.ok) throw new Error(`Azure session failed (${tokenResponse.status}): ${await tokenResponse.text()}`)
    const token = await tokenResponse.json() as { value?: string }
    if (!token.value) throw new Error('Azure did not return a Realtime client secret.')

    const offer = await peer.createOffer()
    await peer.setLocalDescription(offer)
    const sdpResponse = await fetch(`https://${options.resource}.openai.azure.com/openai/v1/realtime/calls`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token.value}`, 'Content-Type': 'application/sdp' },
      body: offer.sdp,
    })
    if (!sdpResponse.ok) throw new Error(`Azure WebRTC negotiation failed (${sdpResponse.status}): ${await sdpResponse.text()}`)
    await peer.setRemoteDescription({ type: 'answer', sdp: await sdpResponse.text() })
    await waitForOpen(dataChannel)
    options.onStatus('ready')
    trace('local', 'realtime.ready', options.deployment)
  } catch (error) {
    microphone.getTracks().forEach((track) => track.stop())
    peer.close()
    throw error
  }

  return {
    startGreeting,
    sendCoachContext: sendContext,
    close() {
      closed = true
      window.clearTimeout(pendingTimer)
      dataChannel.close()
      peer.close()
      microphone.getTracks().forEach((track) => track.stop())
      options.audioElement.srcObject = null
      options.onStatus('off')
    },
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

function summarizeClientEvent(event: Record<string, unknown>) {
  if (event.type === 'response.create') {
    const response = event.response as Record<string, any> | undefined
    return `response source=${response?.metadata?.source ?? 'conversation'}`
  }
  if (event.type === 'conversation.item.create') return 'function call output'
  return String(event.type)
}

function toolFollowUpInstruction(name: CoachToolName, result: Record<string, unknown>) {
  if (result.accepted !== true) return 'Briefly explain that the requested action is not available yet. Do not invent a reason beyond the tool result.'
  if (name === 'begin_session') return 'Warmly acknowledge the start, then ask the practitioner to stand comfortably in Mountain so the camera can find them. Keep it to one sentence.'
  if (name === 'extend_hold') return 'Say you have added five seconds and encourage an easy, steady breath. Use one short sentence.'
  if (name === 'repeat_pose') return 'Say you will repeat the current pose and invite the practitioner to reset comfortably. Use one short sentence.'
  if (name === 'offer_rest') return 'Offer a brief return to Mountain or the option to end. Ask one short question.'
  return 'Acknowledge the validated routine action in one short natural sentence.'
}

function enumString(values: string[]) {
  return { type: 'string', enum: values }
}

function tool(name: CoachToolName, description: string, properties: Record<string, unknown>, required: string[]) {
  return { type: 'function', name, description, parameters: { type: 'object', properties, required, additionalProperties: false } }
}

function waitForOpen(channel: RTCDataChannel) {
  if (channel.readyState === 'open') return Promise.resolve()
  return new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error('Timed out opening the Realtime data channel.')), 15_000)
    channel.addEventListener('open', () => {
      window.clearTimeout(timeout)
      resolve()
    }, { once: true })
    channel.addEventListener('error', () => {
      window.clearTimeout(timeout)
      reject(new Error('Realtime data channel failed to open.'))
    }, { once: true })
  })
}
