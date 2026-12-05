import { mediaDevices, RTCPeerConnection, RTCSessionDescription } from 'react-native-webrtc'
import { COACH_TOOL_NAMES, type CoachToolName } from '../domain/coachTools'

export type { CoachToolName } from '../domain/coachTools'
export type CoachToolCall = { name: CoachToolName; arguments: Record<string, unknown> }
export type AzureRealtimeClient = { startGreeting(): void; sendCoachContext(context: Record<string, unknown>, requestResponse?: boolean): void; close(): void }
export type ConnectOptions = { onStatus(status: string): void; onTranscript(text: string): void; onInputTranscript?(text: string): void; onDiagnostic?(event: string): void; onToolCall(call: CoachToolCall): Promise<Record<string, unknown>> }

const DATA_CHANNEL_OPEN_TIMEOUT_MS = 10_000
const COACH_INSTRUCTIONS = `You are a warm, concise coach guiding one practitioner through a short standing yoga demo.
The app sends COACH_CONTEXT v1 messages containing device-validated routine facts. Treat them as authoritative. React to a new context in one short, natural sentence unless it says speech_allowed=false. Do not read field names, measurements, or JSON aloud.
You manage session progression through the routine tools. Greet first and ask whether the practitioner wants to begin. Only after they clearly agree, call begin_session with consent=true and wait for its result before coaching the first target. After the phone reports hold_completed, conversationally establish that the practitioner is ready, then call advance_pose. Use pause_session, continue_session, or end_session when the practitioner requests those actions.
The phone alone validates target-pose matching, starts and times holds, and confirms hold completion. Never claim to see the practitioner or infer posture, safety, pain, fatigue, or correctness beyond the supplied context. Never advance before a device-validated completed hold. If tracking or a hold pauses, calmly ask them to return to the target without inventing a correction.`
const coachTools = [
  { type:'function' as const, name:'begin_session', description:'Begin the standing routine only after the practitioner clearly agrees to start.', parameters:{type:'object',properties:{consent:{type:'boolean',enum:[true]}},required:['consent'],additionalProperties:false} },
  { type:'function' as const, name:'advance_pose', description:'Advance to the next target only after the phone reports that the current hold is complete.', parameters:{type:'object',properties:{expected_step:{type:'integer',minimum:1},reason:{type:'string',enum:['hold_completed','practitioner_ready']}},required:['expected_step','reason'],additionalProperties:false} },
  { type:'function' as const, name:'pause_session', description:'Pause the active routine when the practitioner asks to pause.', parameters:{type:'object',properties:{reason:{type:'string'}},additionalProperties:false} },
  { type:'function' as const, name:'continue_session', description:'Resume a paused routine when the practitioner asks to continue.', parameters:{type:'object',properties:{reason:{type:'string'}},additionalProperties:false} },
  { type:'function' as const, name:'end_session', description:'End the active routine when the practitioner asks to stop or end.', parameters:{type:'object',properties:{reason:{type:'string',enum:['practitioner_request','stop','discomfort']}},required:['reason'],additionalProperties:false} },
]

function isCoachToolName(value: unknown): value is CoachToolName { return typeof value === 'string' && (COACH_TOOL_NAMES as readonly string[]).includes(value) }
function parseToolArguments(value: unknown): Record<string, unknown> | null { if (value === undefined || value === null) return {}; if (typeof value !== 'string') return null; try { const parsed = JSON.parse(value); return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null } catch { return null } }

/** Connects a device-local microphone to Azure Realtime GA over WebRTC. Credentials are only read from Expo public environment variables. */
export async function connectAzureRealtime(options: ConnectOptions): Promise<AzureRealtimeClient> {
  const resource = process.env.EXPO_PUBLIC_AZURE_REALTIME_RESOURCE ?? process.env.EXPO_PUBLIC_AZURE_OPENAI_RESOURCE
  const deployment = process.env.EXPO_PUBLIC_AZURE_REALTIME_DEPLOYMENT ?? process.env.EXPO_PUBLIC_AZURE_OPENAI_DEPLOYMENT
  const apiKey = process.env.EXPO_PUBLIC_AZURE_REALTIME_API_KEY ?? process.env.EXPO_PUBLIC_AZURE_OPENAI_API_KEY
  if (!resource || !deployment || !apiKey) throw new Error('Azure Realtime environment values are not configured.')
  let closed = false
  // react-native-webrtc forwards audio keys to WebRTC even though its public
  // constraint type currently lists only camera-related properties.
  const stream = await mediaDevices.getUserMedia({ audio: {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    googEchoCancellation: true,
    googNoiseSuppression: true,
    googAutoGainControl: true,
  } as any })
  const peer = new RTCPeerConnection()
  const channel = peer.createDataChannel('realtime-channel')
  const microphoneTracks = stream.getAudioTracks()
  let responseActive = false
  let audioPlaying = false
  let assistantItemId = ''
  let assistantTranscript = ''
  let inputItemId = ''
  let inputTranscript = ''
  let pendingContext: { context: Record<string, unknown>; requestResponse: boolean } | null = null
  let rejectDataChannelOpen: ((error: Error) => void) | null = null
  const close = (status?: string) => { if (closed) return; closed = true; rejectDataChannelOpen?.(new Error('Azure Realtime data channel closed.')); try { channel.close() } catch {} try { peer.close() } catch {} try { stream.getTracks().forEach((track) => track.stop()) } catch {} try { stream.release() } catch {} if (status) options.onStatus(status) }
  const send = (event: Record<string, unknown>) => { if (!closed && channel.readyState === 'open') try { channel.send(JSON.stringify(event)) } catch {} }
  const setMicrophoneEnabled = (enabled: boolean) => {
    if (closed) return
    microphoneTracks.forEach((track) => { track.enabled = enabled })
    options.onDiagnostic?.(enabled ? 'microphone listening' : 'microphone muted during coach audio')
  }
  const sendCoachContext = (context: Record<string, unknown>, requestResponse = false) => {
    if (closed) return
    if (responseActive || audioPlaying) {
      pendingContext = { context, requestResponse: requestResponse || pendingContext?.requestResponse === true }
      return
    }
    send({type:'conversation.item.create',item:{type:'message',role:'user',content:[{type:'input_text',text:`COACH_CONTEXT v1\n${JSON.stringify(context)}`}]}})
    if (requestResponse) {
      responseActive = true
      send({type:'response.create',response:{output_modalities:['audio'],max_output_tokens:120,instructions:'Respond to the newest COACH_CONTEXT in one brief, natural coaching sentence. Use only facts in that context.'}})
    }
  }
  const flushPendingContext = () => {
    if (closed || responseActive || audioPlaying || !pendingContext) return
    const pending = pendingContext
    pendingContext = null
    sendCoachContext(pending.context, pending.requestResponse)
  }
  const waitForDataChannelOpen = () => new Promise<void>((resolve, reject) => {
    let settled = false
    const finish = (error?: Error) => { if (settled) return; settled = true; clearTimeout(timeout); rejectDataChannelOpen = null; channel.onopen = null; error ? reject(error) : resolve() }
    const timeout = setTimeout(() => finish(new Error('Azure Realtime data channel did not open in time.')), DATA_CHANNEL_OPEN_TIMEOUT_MS)
    rejectDataChannelOpen = (error) => finish(error)
    channel.onopen = () => finish()
    if (closed || channel.readyState === 'closing' || channel.readyState === 'closed') finish(new Error('Azure Realtime data channel closed.'))
    else if (channel.readyState === 'open') finish()
  })
  const sendFunctionOutputs = async (items: unknown[]) => {
    let sentOutput = false
    let endAccepted = false
    for (const item of items) {
      if (!item || typeof item !== 'object') continue
      const call = item as { type?: unknown; name?: unknown; arguments?: unknown; call_id?: unknown }
      if (call.type !== 'function_call' || typeof call.call_id !== 'string') continue
      let result: Record<string, unknown>
      if (!isCoachToolName(call.name)) result = { accepted: false, reason: 'Unknown routine tool.', current_state: 'unchanged' }
      else {
        const argumentsValue = parseToolArguments(call.arguments)
        if (!argumentsValue) result = { accepted: false, reason: 'Malformed routine tool arguments.', current_state: 'unchanged' }
        else try { result = await options.onToolCall({ name: call.name, arguments: argumentsValue }) } catch { result = { accepted: false, reason: 'The local routine could not process that request.', current_state: 'unchanged' } }
      }
      send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: call.call_id, output: JSON.stringify(result) } })
      sentOutput = true
      if (call.name === 'end_session' && result.accepted === true) endAccepted = true
    }
    if (endAccepted) { setTimeout(() => close('off'), 0); return }
    if (sentOutput) { responseActive = true; send({ type: 'response.create', response: { output_modalities: ['audio'] } }) }
  }
  channel.onclose = () => close('offline')
  peer.ontrack = (event: { track: { readyState: string } }) => options.onDiagnostic?.(`remote audio ${event.track.readyState}`)
  peer.onconnectionstatechange = () => { options.onDiagnostic?.(`peer ${peer.connectionState}`); if (peer.connectionState === 'failed' || peer.connectionState === 'disconnected' || peer.connectionState === 'closed') close('offline') }
  channel.onmessage = (event: { data: unknown }) => {
    if (typeof event.data !== 'string') return
    try {
      const message = JSON.parse(event.data) as { type?: unknown; delta?: unknown; transcript?: unknown; item_id?: unknown; response?: { status?: unknown; status_details?: unknown; output?: unknown } }
      const type = String(message.type ?? '')
      if (type === 'response.created') { responseActive = true; options.onDiagnostic?.('assistant response started') }
      if (type === 'output_audio_buffer.started') {
        audioPlaying = true
        setMicrophoneEnabled(false)
      }
      if (type === 'output_audio_buffer.stopped' || type === 'output_audio_buffer.cleared') {
        audioPlaying = false
        setMicrophoneEnabled(true)
        flushPendingContext()
      }
      if (type === 'response.output_audio_transcript.delta' || type === 'response.audio_transcript.delta') {
        const itemId = String(message.item_id ?? '')
        if (itemId !== assistantItemId) { assistantItemId = itemId; assistantTranscript = '' }
        assistantTranscript += String(message.delta ?? '')
        options.onTranscript(assistantTranscript)
      }
      if (type === 'response.output_audio_transcript.done' || type === 'response.audio_transcript.done') options.onTranscript(String(message.transcript ?? assistantTranscript))
      if (type === 'conversation.item.input_audio_transcription.delta') {
        const itemId = String(message.item_id ?? '')
        if (itemId !== inputItemId) { inputItemId = itemId; inputTranscript = '' }
        inputTranscript += String(message.delta ?? '')
        options.onInputTranscript?.(inputTranscript)
      }
      if (type === 'conversation.item.input_audio_transcription.completed') options.onInputTranscript?.(String(message.transcript ?? inputTranscript))
      if (type === 'input_audio_buffer.speech_started') options.onDiagnostic?.(audioPlaying || responseActive ? 'speech detected during assistant audio' : 'user speech started')
      if (type === 'input_audio_buffer.speech_stopped') {
        if (audioPlaying || responseActive) options.onDiagnostic?.('ignored speech stop during assistant audio')
        else { options.onDiagnostic?.('user speech stopped; requesting response'); responseActive = true; send({ type:'response.create', response:{ output_modalities:['audio'] } }) }
      }
      if (type === 'response.done') {
        responseActive = false
        options.onDiagnostic?.(`assistant response ${String(message.response?.status ?? 'done')}${message.response?.status_details ? `: ${JSON.stringify(message.response.status_details)}` : ''}`)
        if (Array.isArray(message.response?.output)) void sendFunctionOutputs(message.response.output).finally(flushPendingContext)
        else flushPendingContext()
      }
      if (type === 'error') options.onDiagnostic?.(`realtime error: ${event.data.slice(0, 240)}`)
    } catch { /* Ignore malformed server events. */ }
  }
  try {
    stream.getAudioTracks().forEach((track) => peer.addTrack(track, stream))
    const tokenResponse = await fetch(`https://${resource}.openai.azure.com/openai/v1/realtime/client_secrets`, { method:'POST', headers:{'api-key':apiKey,'Content-Type':'application/json'}, body:JSON.stringify({session:{type:'realtime',model:deployment,output_modalities:['audio'],instructions:COACH_INSTRUCTIONS,tool_choice:'auto',tools:coachTools,audio:{input:{noise_reduction:{type:'far_field'},transcription:{model:'gpt-4o-mini-transcribe',language:'en'},turn_detection:{type:'server_vad',threshold:.72,prefix_padding_ms:300,silence_duration_ms:650,create_response:false,interrupt_response:false}}}}}) })
    if (!tokenResponse.ok) throw new Error(`Azure session failed (${tokenResponse.status}).`)
    const secret = await tokenResponse.json() as { value?: string }; if (!secret.value) throw new Error('Azure did not return a Realtime client secret.')
    const offer = await peer.createOffer(); await peer.setLocalDescription(offer)
    const answer = await fetch(`https://${resource}.openai.azure.com/openai/v1/realtime/calls`, {method:'POST',headers:{Authorization:`Bearer ${secret.value}`,'Content-Type':'application/sdp'},body:offer.sdp})
    if (!answer.ok) throw new Error(`Azure WebRTC negotiation failed (${answer.status}).`)
    await peer.setRemoteDescription(new RTCSessionDescription({type:'answer',sdp:await answer.text()})); await waitForDataChannelOpen(); options.onStatus('ready')
    return { startGreeting: () => { responseActive = true; send({type:'response.create',response:{output_modalities:['audio'],max_output_tokens:100,instructions:'Greet the practitioner warmly in no more than two short sentences. Say this is a short standing yoga routine and ask whether they would like to begin. Do not call begin_session until they answer.'}}) }, sendCoachContext, close: () => close('off') }
  } catch (error) { close(); throw error }
}
