import { FilesetResolver, PoseLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision'
import { memo, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { CadenceTracker, cadenceBand, cadenceGuidance, summarizeCadence, targetCadence, runFraming, type CadenceSample, type CadenceSnapshot, type CadenceBand } from '../../src/domain/runCadence'
import type { RunningBridgeMessage, RunningSessionResult } from '../../shared/runProtocol'
import { connectGeminiLive, type GeminiLiveClient, type CoachToolCall } from './geminiLive'
import { Metronome } from './metronome'
import { openPortraitCamera } from './camera'
import './run.css'

type Phase = 'setup' | 'running' | 'paused' | 'finished'
type Runtime = {
  phase: Phase; startedAt: string; id: string; elapsedMs: number; lastAt: number
  baseSpm: number; build: boolean; durationMs: number; samples: CadenceSample[]
  lastSampleAt: number; lastCoachAt: number; candidateBand: CadenceBand; bandSince: number
  lastBand: CadenceBand | null; lastTarget: number; lastMilestone: number; sequence: number
}
const initialRuntime = (): Runtime => ({ phase: 'setup', startedAt: '', id: '', elapsedMs: 0, lastAt: 0, baseSpm: 110, build: false, durationMs: 120_000, samples: [], lastSampleAt: -1000, lastCoachAt: -Infinity, candidateBand: 'finding', bandSince: 0, lastBand: null, lastTarget: 110, lastMilestone: 0, sequence: 0 })
const emptyObservation: CadenceSnapshot = { steps: 0, cadenceSpm: null, trackingConfidence: 0, bodyVisiblePct: 0, ready: false, missing: ['shoulders', 'hips', 'knees', 'ankles'] }
const settings = (window as unknown as { __YOGA_SESSION_CONFIG__?: { geminiApiKey?: string; geminiModel?: string } }).__YOGA_SESSION_CONFIG__ ?? {}
const apiKey = settings.geminiApiKey || import.meta.env.VITE_GEMINI_API_KEY || ''
const model = settings.geminiModel || import.meta.env.VITE_GEMINI_LIVE_MODEL || 'gemini-4-live'
const time = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`
function post(message: RunningBridgeMessage) {
  window.ReactNativeWebView?.postMessage(JSON.stringify(message))
  window.dispatchEvent(new CustomEvent('capstone-run-message', { detail: message }))
}

export default function RunApp() {
  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const camera = useRef<MediaStream | null>(null)
  const landmarker = useRef<PoseLandmarker | null>(null)
  const animation = useRef(0)
  const runtime = useRef(initialRuntime())
  const tracker = useRef(new CadenceTracker())
  const latest = useRef(emptyObservation)
  const beat = useRef<Metronome | null>(null)
  const voice = useRef<GeminiLiveClient | null>(null)
  const voiceAttempt = useRef(0)
  const connecting = useRef(false)
  const mounted = useRef(true)
  const actions = useRef({ finish: (_outcome: 'completed' | 'ended') => {}, pause: () => {}, resume: () => {} })
  const [phase, setPhase] = useState<Phase>('setup')
  const [cameraState, setCameraState] = useState('off')
  const [modelState, setModelState] = useState('loading')
  const [observation, setObservation] = useState(emptyObservation)
  const [elapsed, setElapsed] = useState(0)
  const [baseSpm, setBaseSpm] = useState(110)
  const [build, setBuild] = useState(false)
  const [durationMs, setDurationMs] = useState(120_000)
  const [beatEnabled, setBeatEnabled] = useState(true)
  const beatEnabledRef = useRef(true)
  const [voiceEnabled, setVoiceEnabled] = useState(true)
  const [voiceStatus, setVoiceStatus] = useState('off')
  const [transcript, setTranscript] = useState('')
  const [beatIndex, setBeatIndex] = useState(-1)
  const [error, setError] = useState('')
  const [result, setResult] = useState<RunningSessionResult | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [narrationOpen, setNarrationOpen] = useState(false)
  const active = phase === 'running' || phase === 'paused'
  const target = targetCadence(active ? runtime.current.baseSpm : baseSpm, elapsed, active ? runtime.current.build : build)
  const band = cadenceBand(observation.cadenceSpm, target, observation.ready)
  const guidance = cadenceGuidance(band, observation.missing)

  function stopVoice() {
    voiceAttempt.current++
    connecting.current = false
    voice.current?.close(); voice.current = null
    if (mounted.current) setVoiceStatus('off')
  }
  async function connectVoice() {
    if (!apiKey) { setVoiceStatus('unavailable'); return }
    if (voice.current || connecting.current) return
    const attempt = ++voiceAttempt.current
    connecting.current = true
    setVoiceStatus('connecting')
    try {
      const next = await connectGeminiLive({
        coachingMode: 'running', model, apiKey, audioElement: document.createElement('audio'),
        onStatus(status) {
          if (attempt !== voiceAttempt.current || !mounted.current) return
          setVoiceStatus(status)
          if (status === 'offline' || status.startsWith('error')) { voice.current = null; connecting.current = false }
        },
        onTranscript(text) { if (attempt === voiceAttempt.current && mounted.current) setTranscript(text) },
        onTrace() {},
        async onToolCall(call: CoachToolCall) {
          if (attempt !== voiceAttempt.current) return { accepted: false, error: 'session_closed' }
          if (call.name === 'stay_silent') return { accepted: true, silent: true }
          if (call.name === 'end_session') { actions.current.finish('ended'); return { accepted: true } }
          if (call.name === 'pause_run') { actions.current.pause(); return { accepted: true } }
          if (call.name === 'resume_run') { actions.current.resume(); return { accepted: true } }
          return { accepted: false, error: 'unsupported_action' }
        },
      })
      if (attempt !== voiceAttempt.current || runtime.current.phase === 'finished' || !mounted.current) { next.close(); return }
      connecting.current = false; voice.current = next
      runtime.current.lastCoachAt = runtime.current.elapsedMs
      next.startGreeting()
    } catch {
      if (attempt === voiceAttempt.current && mounted.current) { connecting.current = false; setVoiceStatus('unavailable') }
    }
  }
  function updateClock(now: number) {
    const r = runtime.current
    if (r.phase === 'running') r.elapsedMs = Math.min(r.durationMs, r.elapsedMs + Math.max(0, now - r.lastAt))
    r.lastAt = now
  }
  function finish(outcome: 'completed' | 'ended') {
    const r = runtime.current
    if (r.phase !== 'running' && r.phase !== 'paused') return
    updateClock(performance.now())
    r.phase = 'finished'
    beat.current?.close(); stopVoice()
    cancelAnimationFrame(animation.current)
    camera.current?.getTracks().forEach(track => track.stop())
    const summary: RunningSessionResult = {
      version: 1, mode: 'camera-running', id: r.id, startedAt: r.startedAt, completedAt: new Date().toISOString(),
      durationMs: Math.round(r.elapsedMs), outcome, steps: latest.current.steps, baseTargetSpm: r.baseSpm, build: r.build,
      ...summarizeCadence(r.samples), samples: r.samples,
    }
    setPhase('finished'); setResult(summary); setElapsed(r.elapsedMs)
    post({ version: 1, type: 'run.ended', result: summary })
  }
  function pause() {
    if (runtime.current.phase !== 'running') return
    updateClock(performance.now()); runtime.current.phase = 'paused'
    tracker.current.resetSignal(); beat.current?.stop(); setPhase('paused')
    setObservation({ ...latest.current, cadenceSpm: null })
  }
  function resume() {
    if (runtime.current.phase !== 'paused') return
    tracker.current.resetSignal(); runtime.current.lastAt = performance.now(); runtime.current.phase = 'running'
    setError(''); setPhase('running')
    if (beatEnabledRef.current) void beat.current?.start(targetCadence(runtime.current.baseSpm, runtime.current.elapsedMs, runtime.current.build)).catch(() => setError('Tap Beat on to enable the metronome.'))
  }
  actions.current = { finish, pause, resume }

  useEffect(() => {
    mounted.current = true
    beat.current = new Metronome(setBeatIndex)
    const end = () => actions.current.finish('ended')
    const visibility = () => {
      if (document.hidden && runtime.current.phase === 'running') {
        actions.current.pause(); stopVoice(); setError('Your run is paused while the app is out of view. Resume when you’re ready.')
      }
    }
    window.addEventListener('capstone-run-end', end)
    document.addEventListener('visibilitychange', visibility)
    void (async () => {
      try {
        const files = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.0.1/wasm')
        const options = { baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task', delegate: 'GPU' as const }, runningMode: 'VIDEO' as const, numPoses: 1, minPoseDetectionConfidence: .5, minPosePresenceConfidence: .5, minTrackingConfidence: .5 }
        let engine: PoseLandmarker
        try { engine = await PoseLandmarker.createFromOptions(files, options) }
        catch { engine = await PoseLandmarker.createFromOptions(files, { ...options, baseOptions: { ...options.baseOptions, delegate: 'CPU' } }) }
        if (!mounted.current) { engine.close(); return }
        landmarker.current = engine; setModelState('ready')
        post({ version: 1, type: 'run.ready' })
      } catch { if (mounted.current) { setModelState('error'); setError('The camera tracker could not load. Check your connection and reopen the run.') } }
    })()
    let lastDisplay = 0
    let lastVideoTime = -1
    function frame() {
      if (!mounted.current || runtime.current.phase === 'finished') return
      const now = performance.now()
      updateClock(now)
      const r = runtime.current
      const v = video.current
      let next = latest.current
      if (v && landmarker.current && v.readyState >= 2 && v.currentTime !== lastVideoTime) {
        lastVideoTime = v.currentTime
        try {
          const points = landmarker.current.detectForVideo(v, now).landmarks[0] ?? null
          // Setup may observe framing, but never counts steps before Start.
          next = r.phase === 'running' ? tracker.current.observe(points, now) : { ...runFraming(points), steps: latest.current.steps, cadenceSpm: null }
          if (r.phase !== 'running') next = { ...next, steps: latest.current.steps, cadenceSpm: null }
          latest.current = next
          setError(previous => previous.startsWith('Tracking was interrupted.') ? '' : previous)
          draw(points)
        } catch {
          next = tracker.current.observe(null, now); latest.current = next
          setError('Tracking was interrupted. Keep your full body visible or pause to reset.')
        }
      } else if (r.phase === 'running') {
        next = tracker.current.snapshot(now)
        // A stalled camera must not keep displaying an old cadence.
        latest.current = next
      }
      const nextTarget = targetCadence(r.baseSpm, r.elapsedMs, r.build)
      if (r.phase === 'running') {
        const nextBand = cadenceBand(next.cadenceSpm, nextTarget, next.ready)
        if (nextBand !== r.candidateBand) { r.candidateBand = nextBand; r.bandSince = r.elapsedMs }
        if (r.elapsedMs - r.lastSampleAt >= 1000) {
          r.lastSampleAt = r.elapsedMs
          r.samples.push({ elapsedMs: Math.round(r.elapsedMs), cadenceSpm: next.cadenceSpm, targetSpm: nextTarget, confidence: next.trackingConfidence })
        }
        if (nextTarget !== r.lastTarget) beat.current?.setTempo(nextTarget)
        const milestone = Math.floor(r.elapsedMs / 30_000)
        const reason = nextTarget !== r.lastTarget ? 'target_change' : milestone > r.lastMilestone ? 'milestone' : nextBand === 'framing' ? 'tracking' : 'pace_change'
        const stableChange = r.elapsedMs - r.bandSince >= 5000 && nextBand !== r.lastBand
        if (voice.current && r.elapsedMs - r.lastCoachAt >= 15_000 && (stableChange || nextTarget !== r.lastTarget || milestone > r.lastMilestone)) {
          voice.current.sendRunContext({ mode: 'camera-running', sequence: ++r.sequence, elapsed_s: Math.round(r.elapsedMs / 1000), target_spm: nextTarget, cadence_spm: next.cadenceSpm, estimated_steps: next.steps, tracking_confidence: next.trackingConfidence, pacing: nextBand, update_reason: reason, natural_guidance: cadenceGuidance(nextBand, next.missing), speech_allowed: true })
          r.lastCoachAt = r.elapsedMs; r.lastBand = nextBand; r.lastMilestone = milestone
        }
        r.lastTarget = nextTarget
        if (r.elapsedMs >= r.durationMs) { actions.current.finish('completed'); return }
      }
      if (now - lastDisplay >= 120) { lastDisplay = now; setElapsed(r.elapsedMs); setObservation({ ...next }) }
      animation.current = requestAnimationFrame(frame)
    }
    function draw(points: NormalizedLandmark[] | null) {
      const v = video.current, c = canvas.current
      if (!v || !c) return
      if (c.width !== v.videoWidth || c.height !== v.videoHeight) { c.width = v.videoWidth; c.height = v.videoHeight }
      const ctx = c.getContext('2d'); if (!ctx) return
      ctx.clearRect(0, 0, c.width, c.height)
      if (!points) return
      ctx.lineWidth = Math.max(2, c.width / 340); ctx.strokeStyle = 'rgba(255,255,255,.68)'; ctx.lineCap = 'round'
      for (const edge of PoseLandmarker.POSE_CONNECTIONS) {
        if (edge.start < 11 || edge.end < 11) continue
        const a = points[edge.start], b = points[edge.end]
        if ((a.visibility ?? 0) < .5 || (b.visibility ?? 0) < .5) continue
        ctx.beginPath(); ctx.moveTo(a.x * c.width, a.y * c.height); ctx.lineTo(b.x * c.width, b.y * c.height); ctx.stroke()
      }
    }
    animation.current = requestAnimationFrame(frame)
    return () => {
      mounted.current = false; cancelAnimationFrame(animation.current)
      window.removeEventListener('capstone-run-end', end); document.removeEventListener('visibilitychange', visibility)
      camera.current?.getTracks().forEach(track => track.stop()); landmarker.current?.close()
      beat.current?.close(); stopVoice()
    }
  }, [])

  async function enableCamera() {
    setError(''); setCameraState('starting')
    try {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('Open the app in a secure camera-enabled view.')
      const stream = await openPortraitCamera()
      if (!mounted.current) { stream.getTracks().forEach(track => track.stop()); return }
      camera.current = stream
      if (video.current) { video.current.srcObject = stream; await video.current.play() }
      setCameraState('ready')
    } catch (cause) { setCameraState('error'); setError(cause instanceof DOMException && cause.name === 'NotAllowedError' ? 'Allow camera access, then try again.' : 'The portrait camera could not start. Close other camera apps and try again.') }
  }
  function start() {
    if (cameraState !== 'ready' || modelState !== 'ready' || phase !== 'setup') return
    runtime.current = { ...initialRuntime(), phase: 'running', id: `rhythm-${Date.now()}`, startedAt: new Date().toISOString(), lastAt: performance.now(), baseSpm, build, durationMs, lastTarget: baseSpm }
    tracker.current = new CadenceTracker(); latest.current = { ...latest.current, steps: 0, cadenceSpm: null }
    setPhase('running'); setError(''); setElapsed(0)
    post({ version: 1, type: 'run.started' })
    if (beatEnabled) void beat.current?.start(baseSpm).catch(() => setError('Tap Beat on to enable the metronome.'))
    if (voiceEnabled) void connectVoice()
  }
  function toggleBeat() {
    const enabled = !beatEnabled
    setBeatEnabled(enabled); beatEnabledRef.current = enabled
    if (!enabled) beat.current?.stop()
    else if (runtime.current.phase === 'running') void beat.current?.start(target).catch(() => setError('Audio could not start. Try Beat on again.'))
  }

  const voiceConnected = voiceStatus === 'connected'
  const voiceUnavailable = voiceStatus === 'unavailable' || voiceStatus === 'offline' || voiceStatus.startsWith('error')
  const planDuration = active ? runtime.current.durationMs : durationMs
  const progress = Math.min(100, elapsed / planDuration * 100)
  const cueTitle = phase === 'paused' ? 'A moment to reset.' : band === 'on_target' ? 'Right in rhythm.' : band === 'faster' ? 'Find a little ease.' : band === 'slower' ? 'Catch the next beat.' : 'Let’s find your rhythm.'
  const framingText = cameraState !== 'ready' ? 'Your camera view stays on this device.' : !observation.ready ? cadenceGuidance('framing', observation.missing) : phase === 'setup' ? 'You’re in view. Start when you’re ready.' : 'Full body in view'

  if (result) return (
    <main className="run-app r-finished">
      <div className="r-complete-mark"><RunIcon name="check" /></div>
      <p className="r-eyebrow">SESSION COMPLETE</p>
      <h1>A little more rhythm.</h1>
      <p className="r-finished-copy">{time(result.durationMs)} of running-in-place practice.</p>
      <section className="r-summary" aria-label="Running session summary">
        <div className="r-summary-primary"><span>Average cadence</span><strong>{result.averageCadenceSpm ?? '—'}</strong><small>estimated steps / min</small></div>
        <div><strong>{result.timeOnTargetPct === null ? '—' : `${result.timeOnTargetPct}%`}</strong><small>measured time on beat</small></div>
        <div><strong>{result.steps}</strong><small>estimated steps</small></div>
      </section>
      <p className="r-summary-note">Cadence was measurable for {result.measurementCoveragePct}% of this session.</p>
      {!window.ReactNativeWebView && <button className="r-primary" onClick={() => window.location.reload()}>Start another run <RunIcon name="arrow" /></button>}
    </main>
  )

  return (
    <main className={`run-app r-band-${band} r-is-${phase}`}>
      <header className="r-header">
        <div><p className="r-eyebrow">RUN IN PLACE</p><h1>{active ? 'Your rhythm. Your run.' : 'Make room for a good run.'}</h1></div>
        <span className={`r-phase ${phase === 'running' ? 'r-live' : ''}`}><i />{phase === 'running' ? 'Live' : phase === 'paused' ? 'Paused' : `${time(durationMs)} practice`}</span>
      </header>

      <section className="r-workspace">
        <div className="r-camera-column">
          <div className="r-camera">
            <video ref={video} playsInline muted /><canvas ref={canvas} />
            {cameraState !== 'ready' ? (
              <div className="r-camera-empty">
                <div className="r-framing-outline" aria-hidden="true"><i /><i /><i /><i /></div>
                <div className="r-setup-figure"><RunnerDemo running={false} tempo={baseSpm} /></div>
                <div className="r-camera-invitation"><strong>A little space.<br />Your whole body.</strong><p>Prop up your phone and step back until your feet fit in view.</p><button onClick={() => void enableCamera()} disabled={cameraState === 'starting'}><RunIcon name="camera" />{cameraState === 'starting' ? 'Opening camera…' : cameraState === 'error' ? 'Try camera again' : 'Enable camera'}</button></div>
              </div>
            ) : (
              <>
                <div className={`r-camera-label ${observation.ready ? 'r-tracking-ready' : ''}`}><i />{observation.ready ? 'You’re in view' : 'Adjust your framing'}</div>
                <div className="r-camera-shade" aria-hidden="true" />
                <div className="r-camera-metrics" aria-label="Live running cadence">
                  <div><span>Estimated cadence</span><strong className="r-cadence">{observation.cadenceSpm ?? '—'}</strong><small>steps / min</small></div>
                  <div className="r-target"><span>Target rhythm</span><strong>{target}</strong><small>steps / min</small></div>
                </div>
                <div className="r-camera-confidence"><RunIcon name="frame" /><span>{Math.round(observation.trackingConfidence * 100)}% <small>tracking confidence</small></span></div>
                <div className="r-demo"><RunnerDemo running={phase === 'running'} tempo={target} /><span>Step<br />with me</span></div>
                {phase === 'paused' && <div className="r-camera-paused"><RunIcon name="pause" /><span>Paused</span></div>}
              </>
            )}
          </div>
          <p className={`r-framing ${observation.ready ? 'r-ready' : ''}`} role="status"><RunIcon name={observation.ready ? 'check' : 'frame'} /><span>{framingText}</span></p>
        </div>

        <div className="r-dashboard">
          {phase === 'setup' ? (
            <section className="r-plan-card" aria-label="Your running plan">
              <div className="r-plan-heading"><div><p className="r-eyebrow">YOUR SESSION</p><h2>Start easy. Find your flow.</h2></div><RunIcon name="rhythm" /></div>
              <div className="r-plan-summary"><div><strong>{time(durationMs)}</strong><span>practice time</span></div><div><strong>{baseSpm}<small> spm</small></strong><span>starting rhythm</span></div><div><strong>{build ? 'Build' : 'Steady'}</strong><span>{build ? '+5 spm / 30 sec' : 'one consistent beat'}</span></div></div>
              <button className="r-settings-toggle" aria-expanded={settingsOpen} aria-controls="run-settings" onClick={() => setSettingsOpen(open => !open)}><span>Make it yours</span><RunIcon name={settingsOpen ? 'minus' : 'plus'} /></button>
              <div id="run-settings" className="r-settings" hidden={!settingsOpen}>
                <div className="r-setting-line"><label htmlFor="target-cadence">Starting rhythm</label><output htmlFor="target-cadence">{baseSpm} steps/min</output></div>
                <div className="r-tempo-control"><button aria-label="Decrease target cadence" onClick={() => setBaseSpm(n => Math.max(70, n - 5))}><RunIcon name="minus" /></button><input id="target-cadence" aria-label="Target cadence" type="range" min="70" max="170" step="5" value={baseSpm} onChange={e => setBaseSpm(Number(e.target.value))} /><button aria-label="Increase target cadence" onClick={() => setBaseSpm(n => Math.min(170, n + 5))}><RunIcon name="plus" /></button></div>
                <div className="r-setting-line"><label htmlFor="run-duration">Practice length</label><select id="run-duration" value={durationMs} onChange={e => setDurationMs(Number(e.target.value))}><option value={120000}>2 minutes</option><option value={180000}>3 minutes</option><option value={300000}>5 minutes</option></select></div>
                <label className="r-check"><span>Gradually build<small>Add 5 steps/min every 30 seconds, up to 180.</small></span><input type="checkbox" checked={build} onChange={e => setBuild(e.target.checked)} /></label>
                <label className="r-check"><span>Voice coach<small>Brief pacing cues. Say pause or stop anytime.</small></span><input type="checkbox" checked={voiceEnabled} onChange={e => setVoiceEnabled(e.target.checked)} /></label>
              </div>
            </section>
          ) : (
            <>
              <section className="r-coach-card" aria-label="Pacing guidance">
                <div className={`r-coach-orb ${phase === 'running' && beatEnabled ? 'r-orb-active' : ''}`}><RunIcon name={phase === 'paused' ? 'pause' : band === 'on_target' ? 'check' : 'rhythm'} /></div>
                <div><p className="r-eyebrow">{phase === 'paused' ? 'TAKE YOUR TIME' : band === 'on_target' ? 'WITH THE BEAT' : 'YOUR PACE GUIDE'}</p><h2>{cueTitle}</h2><p>{phase === 'paused' ? 'Resume whenever you feel ready.' : guidance}</p></div>
              </section>
              <div className="r-beat-lane" aria-label="Target beat"><span>Follow the beat</span><div>{Array.from({ length: 8 }, (_, i) => <i key={i} className={phase === 'running' && beatIndex >= 0 && beatIndex % 8 === i ? 'r-beat-now' : ''} />)}</div><strong>{target}<small> spm</small></strong></div>
              <div className="r-session-progress"><div><span>{time(elapsed)}</span><span>{time(planDuration)} total</span></div><div className="r-progress" role="progressbar" aria-label="Session progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}><i style={{ transform: `scaleX(${progress / 100})` }} /></div></div>
              <div className="r-stats"><div><strong>{observation.steps}</strong><span>Estimated steps</span></div><div><strong>{`${Math.round(observation.trackingConfidence * 100)}%`}</strong><span>Tracking confidence</span></div><div><strong>{Math.max(0, Math.ceil((planDuration - elapsed) / 1000))}<small> sec</small></strong><span>Remaining</span></div></div>
            </>
          )}
          {error && <p className="r-error" role="alert"><RunIcon name="info" />{error}</p>}
          {active && (
            <section className="r-voice" aria-label="Voice coach">
              <button className="r-voice-toggle" aria-expanded={narrationOpen} aria-controls="voice-transcript" onClick={() => setNarrationOpen(open => !open)}><RunIcon name="voice" /><span>{!voiceEnabled ? 'On-screen guidance' : voiceConnected ? 'Your coach is listening' : voiceUnavailable ? 'Voice coach unavailable' : voiceStatus === 'off' ? 'Voice coach off' : 'Connecting your coach…'}</span><RunIcon name="chevron" /></button>
              {narrationOpen && <div id="voice-transcript"><p>{transcript || (voiceEnabled ? 'Your coach speaks when there’s a meaningful change in rhythm.' : 'Follow the beat and your on-screen pacing cue.')}</p>{voiceEnabled && !connecting.current && !voice.current && <button onClick={() => void connectVoice()}>Reconnect voice</button>}</div>}
            </section>
          )}
          {phase === 'setup' && <p className="r-session-note"><RunIcon name="shield" />Choose a comfortable rhythm. Cadence is an estimate of steps per minute.</p>}
        </div>
      </section>

      <footer className="r-control-dock">
        <div className="r-control-inner">
          <button className={`r-audio ${beatEnabled ? 'r-audio-on' : ''}`} aria-label={beatEnabled ? 'Turn beat off' : 'Turn beat on'} aria-pressed={beatEnabled} onClick={toggleBeat}><RunIcon name={beatEnabled ? 'sound' : 'muted'} /><span>{beatEnabled ? 'Beat on' : 'Beat off'}</span></button>
          {phase === 'setup' ? <button className="r-primary" onClick={start} disabled={cameraState !== 'ready' || modelState !== 'ready'}>{modelState === 'loading' ? 'Preparing tracker…' : 'Start running'}<RunIcon name="arrow" /></button> : <><button className="r-primary r-pause" onClick={phase === 'paused' ? resume : pause}><RunIcon name={phase === 'paused' ? 'play' : 'pause'} />{phase === 'paused' ? 'Resume' : 'Pause'}</button><button className="r-stop" aria-label="End and save run" onClick={() => finish('ended')}><RunIcon name="stop" /><span>Finish</span></button></>}
        </div>
      </footer>
    </main>
  )
}

type IconName = 'camera' | 'check' | 'frame' | 'pause' | 'play' | 'stop' | 'sound' | 'muted' | 'arrow' | 'rhythm' | 'plus' | 'minus' | 'chevron' | 'info' | 'voice' | 'shield'
function RunIcon({ name }: { name: IconName }) {
  const paths: Record<IconName, ReactNode> = {
    camera: <><path d="M4 7h4l2-3h4l2 3h4v13H4z" /><circle cx="12" cy="13" r="4" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    frame: <><path d="M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5" /><path d="M8 12h8" /></>,
    pause: <><path d="M8 5v14M16 5v14" /></>,
    play: <path d="m8 4 12 8-12 8z" />,
    stop: <rect x="5" y="5" width="14" height="14" rx="3" />,
    sound: <><path d="m11 4-6 5H2v6h3l6 5zM16 8a6 6 0 0 1 0 8M19 4a11 11 0 0 1 0 16" /></>,
    muted: <><path d="m11 4-6 5H2v6h3l6 5zM17 9l5 6M22 9l-5 6" /></>,
    arrow: <path d="M4 12h15m-6-6 6 6-6 6" />,
    rhythm: <path d="M3 12h3l3-7 4 14 3-7h5" />,
    plus: <path d="M12 5v14M5 12h14" />,
    minus: <path d="M5 12h14" />,
    chevron: <path d="m8 5 7 7-7 7" />,
    info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7v.1" /></>,
    voice: <><path d="M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4" /></>,
    shield: <><path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6z" /><path d="m8 12 3 3 5-6" /></>,
  }
  return <svg className="r-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>
}

const RunnerDemo = memo(function RunnerDemo({ running, tempo }: { running: boolean; tempo: number }) {
  return (
    <svg className={`r-runner ${running ? 'r-runner-moving' : ''}`} style={{ '--stride-time': `${120 / tempo}s`, '--stride-delay': `${-60 / tempo}s` } as CSSProperties} viewBox="0 0 100 160" role="img" aria-label="Alternating-step rhythm demonstration">
      <ellipse className="r-runner-shadow" cx="50" cy="153" rx="24" ry="4" />
      <g className="r-runner-body"><circle className="r-runner-head" cx="50" cy="20" r="10" /><path className="r-runner-shirt" d="M39 35q11-5 22 0l5 44H35z" /><path className="r-runner-shorts" d="m35 77 31 0-4 16H40z" />
        <g className="r-arm-left"><path className="r-runner-skin" d="M39 40 25 60 32 70" /></g><g className="r-arm-right"><path className="r-runner-skin" d="m61 40 15 20-7 10" /></g>
        <g className="r-leg-left"><path className="r-runner-leg" d="m43 89-9 29 7 25" /><path className="r-runner-shoe" d="m41 144-12 2" /></g><g className="r-leg-right"><path className="r-runner-leg r-runner-leg-back" d="m57 89 9 29-7 25" /><path className="r-runner-shoe" d="m59 144 12 2" /></g>
      </g>
    </svg>
  )
})
