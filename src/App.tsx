import {
  FilesetResolver,
  PoseLandmarker,
  type NormalizedLandmark,
} from '@mediapipe/tasks-vision'
import { useEffect, useRef, useState } from 'react'

const WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.0.1/wasm'
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'

const BODY_LANDMARKS = [11, 12, 23, 24, 25, 26, 27, 28]
const DELTA_LANDMARKS = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]
const LEFT_LANDMARKS = new Set([11, 13, 15, 23, 25, 27, 29, 31])
const LEAVE_TIMEOUT_MS = 5_000

type SessionState =
  | 'idle'
  | 'waiting_for_practitioner'
  | 'active'
  | 'practitioner_missing'
  | 'ended'

type PoseEvent = {
  id: number
  type: string
  detail: string
  atMs: number
}

type Metrics = {
  inferenceMs: number
  updatesPerSecond: number
  bodyVisibility: number
  poseDelta: number
}

function bodyVisibility(landmarks: NormalizedLandmark[]) {
  const visible = BODY_LANDMARKS.filter((index) => {
    const point = landmarks[index]
    return (
      (point.visibility ?? 0) >= 0.45 &&
      point.x >= -0.05 &&
      point.x <= 1.05 &&
      point.y >= -0.05 &&
      point.y <= 1.05
    )
  }).length

  return visible / BODY_LANDMARKS.length
}

function poseDelta(
  current: NormalizedLandmark[],
  previous: NormalizedLandmark[] | null,
) {
  if (!previous) return 0

  const total = DELTA_LANDMARKS.reduce((sum, index) => {
    const a = current[index]
    const b = previous[index]
    return sum + Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
  }, 0)

  return total / DELTA_LANDMARKS.length
}

function App() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const landmarkerRef = useRef<PoseLandmarker | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const animationRef = useRef(0)
  const sessionStateRef = useRef<SessionState>('idle')
  const sessionStartedAtRef = useRef(0)
  const bodyVisibleSinceRef = useRef(0)
  const bodyMissingSinceRef = useRef(0)
  const previousLandmarksRef = useRef<NormalizedLandmark[] | null>(null)
  const smoothedDeltaRef = useRef(0)
  const motionActiveRef = useRef(false)
  const stableSinceRef = useRef(0)
  const stableEventSentRef = useRef(false)
  const inferenceWindowRef = useRef({ startedAt: performance.now(), count: 0 })
  const eventIdRef = useRef(0)

  const [modelStatus, setModelStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [cameraStatus, setCameraStatus] = useState<
    'off' | 'starting' | 'ready' | 'error' | 'unsupported'
  >('off')
  const [sessionState, setSessionState] = useState<SessionState>('idle')
  const [events, setEvents] = useState<PoseEvent[]>([])
  const [metrics, setMetrics] = useState<Metrics>({
    inferenceMs: 0,
    updatesPerSecond: 0,
    bodyVisibility: 0,
    poseDelta: 0,
  })
  const [error, setError] = useState('')

  useEffect(() => {
    let disposed = false

    async function initializeModel() {
      try {
        const vision = await FilesetResolver.forVisionTasks(WASM_URL)
        const landmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: MODEL_URL,
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.5,
          minPosePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
          outputSegmentationMasks: false,
        })

        if (disposed) {
          landmarker.close()
          return
        }

        landmarkerRef.current = landmarker
        setModelStatus('ready')
      } catch (cause) {
        console.error(cause)
        setModelStatus('error')
        setError('The pose model could not load. Check your connection and reload.')
      }
    }

    initializeModel()

    return () => {
      disposed = true
      cancelAnimationFrame(animationRef.current)
      streamRef.current?.getTracks().forEach((track) => track.stop())
      landmarkerRef.current?.close()
    }
  }, [])

  useEffect(() => {
    function emit(type: string, detail: string, now: number) {
      const event: PoseEvent = {
        id: ++eventIdRef.current,
        type,
        detail,
        atMs: Math.max(0, now - sessionStartedAtRef.current),
      }
      setEvents((current) => [event, ...current].slice(0, 12))
    }

    function transition(next: SessionState) {
      sessionStateRef.current = next
      setSessionState(next)
    }

    function drawPose(landmarks: NormalizedLandmark[]) {
      const video = videoRef.current
      const canvas = canvasRef.current
      if (!video || !canvas) return

      if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
        canvas.width = video.videoWidth
        canvas.height = video.videoHeight
      }

      const context = canvas.getContext('2d')
      if (!context) return

      context.clearRect(0, 0, canvas.width, canvas.height)
      context.lineCap = 'round'
      context.lineJoin = 'round'
      context.strokeStyle = '#c9ff65'
      context.lineWidth = Math.max(2, canvas.width / 320)

      for (const connection of PoseLandmarker.POSE_CONNECTIONS) {
        const start = landmarks[connection.start]
        const end = landmarks[connection.end]
        if ((start.visibility ?? 0) < 0.35 || (end.visibility ?? 0) < 0.35) continue

        context.beginPath()
        context.moveTo(start.x * canvas.width, start.y * canvas.height)
        context.lineTo(end.x * canvas.width, end.y * canvas.height)
        context.stroke()
      }

      for (let index = 0; index < landmarks.length; index += 1) {
        const point = landmarks[index]
        if ((point.visibility ?? 0) < 0.35) continue

        context.beginPath()
        context.fillStyle = LEFT_LANDMARKS.has(index) ? '#8ae8ff' : '#ff9f6b'
        context.arc(
          point.x * canvas.width,
          point.y * canvas.height,
          Math.max(3, canvas.width / 240),
          0,
          Math.PI * 2,
        )
        context.fill()
      }
    }

    function processSession(
      landmarks: NormalizedLandmark[] | null,
      visibility: number,
      delta: number,
      now: number,
    ) {
      const current = sessionStateRef.current
      if (current === 'idle' || current === 'ended') return

      const bodyIsReady = Boolean(landmarks) && visibility >= 0.75

      if (bodyIsReady) {
        bodyMissingSinceRef.current = 0
        if (!bodyVisibleSinceRef.current) bodyVisibleSinceRef.current = now

        if (
          (current === 'waiting_for_practitioner' || current === 'practitioner_missing') &&
          now - bodyVisibleSinceRef.current >= 600
        ) {
          transition('active')
          emit(
            current === 'practitioner_missing' ? 'practitioner_returned' : 'practitioner_detected',
            'Full body is visible. Pose updates are active.',
            now,
          )
        }
      } else {
        bodyVisibleSinceRef.current = 0
        if (!bodyMissingSinceRef.current) bodyMissingSinceRef.current = now

        if (current === 'active' && now - bodyMissingSinceRef.current >= 1_200) {
          transition('practitioner_missing')
          emit('practitioner_missing', 'Body visibility dropped. Waiting before ending.', now)
        }

        if (
          current === 'practitioner_missing' &&
          now - bodyMissingSinceRef.current >= LEAVE_TIMEOUT_MS
        ) {
          transition('ended')
          emit('session_ended', 'Practitioner remained out of frame for 5 seconds.', now)
        }
      }

      if (sessionStateRef.current !== 'active') return

      if (delta >= 0.04) {
        stableSinceRef.current = 0
        stableEventSentRef.current = false
        if (!motionActiveRef.current) {
          motionActiveRef.current = true
          emit('major_pose_delta', `Average landmark movement ${delta.toFixed(3)}.`, now)
        }
      } else if (delta <= 0.02) {
        if (!stableSinceRef.current) stableSinceRef.current = now
        if (!stableEventSentRef.current && now - stableSinceRef.current >= 1_200) {
          stableEventSentRef.current = true
          motionActiveRef.current = false
          emit('pose_stable', 'Landmark movement stayed below the stability threshold.', now)
        }
      } else {
        stableSinceRef.current = 0
      }
    }

    function detect() {
      const video = videoRef.current
      const canvas = canvasRef.current
      const landmarker = landmarkerRef.current
      const now = performance.now()

      if (video && canvas && landmarker && video.readyState >= 2) {
        const startedAt = performance.now()
        const result = landmarker.detectForVideo(video, now)
        const inferenceMs = performance.now() - startedAt
        const landmarks = result.landmarks[0] ?? null
        const visibility = landmarks ? bodyVisibility(landmarks) : 0
        const rawDelta = landmarks ? poseDelta(landmarks, previousLandmarksRef.current) : 0
        const delta = smoothedDeltaRef.current * 0.7 + rawDelta * 0.3
        smoothedDeltaRef.current = delta

        if (landmarks) {
          drawPose(landmarks)
          previousLandmarksRef.current = landmarks.map((point) => ({ ...point }))
        } else {
          canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
          previousLandmarksRef.current = null
        }

        processSession(landmarks, visibility, delta, now)

        const window = inferenceWindowRef.current
        window.count += 1
        if (now - window.startedAt >= 500) {
          setMetrics({
            inferenceMs,
            updatesPerSecond: (window.count * 1_000) / (now - window.startedAt),
            bodyVisibility: visibility,
            poseDelta: delta,
          })
          inferenceWindowRef.current = { startedAt: now, count: 0 }
        }
      }

      animationRef.current = requestAnimationFrame(detect)
    }

    animationRef.current = requestAnimationFrame(detect)
    return () => cancelAnimationFrame(animationRef.current)
  }, [])

  async function enableCamera() {
    setCameraStatus('starting')
    setError('')

    if (!window.isSecureContext) {
      setCameraStatus('unsupported')
      setError(
        'Camera access requires HTTPS or localhost. Open this demo at http://localhost:5173 instead of a LAN IP or file URL.',
      )
      return
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraStatus('unsupported')
      setError(
        'This browser context does not expose camera access. Use a current Chrome, Edge, Firefox, or Safari window outside an embedded preview.',
      )
      return
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: 'user',
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      })
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play()
      }
      setCameraStatus('ready')
    } catch (cause) {
      console.error(cause)
      setCameraStatus('error')
      const cameraError = cause instanceof DOMException ? cause : null
      const messages: Record<string, string> = {
        NotAllowedError:
          'Camera permission was denied or blocked. Allow camera access for this site in the browser address bar and check the operating-system camera privacy setting, then retry.',
        NotFoundError: 'No camera was found. Connect or enable a camera, then retry.',
        NotReadableError:
          'The camera exists but could not be opened. Close other apps or tabs using it, then retry.',
        OverconstrainedError:
          'The camera cannot satisfy the requested video settings. Try another camera or browser.',
        SecurityError:
          'The browser blocked camera access for this page. Open the demo directly at http://localhost:5173.',
        AbortError: 'Camera startup was interrupted. Retry the request.',
      }
      const reason = cameraError
        ? messages[cameraError.name] ?? `${cameraError.name}: ${cameraError.message}`
        : cause instanceof Error
          ? cause.message
          : 'Unknown camera error.'
      setError(reason)
    }
  }

  function startSession() {
    const now = performance.now()
    sessionStartedAtRef.current = now
    bodyVisibleSinceRef.current = 0
    bodyMissingSinceRef.current = 0
    previousLandmarksRef.current = null
    smoothedDeltaRef.current = 0
    motionActiveRef.current = false
    stableSinceRef.current = 0
    stableEventSentRef.current = false
    sessionStateRef.current = 'waiting_for_practitioner'
    setSessionState('waiting_for_practitioner')
    setEvents([
      {
        id: ++eventIdRef.current,
        type: 'session_started',
        detail: 'Waiting for a stable full-body view.',
        atMs: 0,
      },
    ])
  }

  function endSession() {
    const now = performance.now()
    sessionStateRef.current = 'ended'
    setSessionState('ended')
    setEvents((current) => [
      {
        id: ++eventIdRef.current,
        type: 'session_ended',
        detail: 'Ended manually.',
        atMs: Math.max(0, now - sessionStartedAtRef.current),
      },
      ...current,
    ])
  }

  const canStart = modelStatus === 'ready' && cameraStatus === 'ready'
  const sessionRunning = !['idle', 'ended'].includes(sessionState)

  return (
    <main>
      <header className="topbar">
        <div>
          <p className="eyebrow">Prototype 01 / sensing before speech</p>
          <h1>Yoga sensing lab</h1>
        </div>
        <div className="status-cluster" aria-label="System status">
          <StatusDot label="Model" value={modelStatus} />
          <StatusDot label="Camera" value={cameraStatus} />
        </div>
      </header>

      <section className="workspace">
        <div className="stage-card">
          <div className="stage">
            <video ref={videoRef} muted playsInline />
            <canvas ref={canvasRef} />
            {cameraStatus !== 'ready' && (
              <div className="stage-empty">
                <span>01</span>
                <strong>Camera stays on this device</strong>
                <p>Enable it to draw the 33-point MediaPipe skeleton.</p>
              </div>
            )}
            <div className={`session-badge state-${sessionState}`}>
              {sessionState.replaceAll('_', ' ')}
            </div>
          </div>

          <div className="controls">
            <button
              className="button-secondary"
              onClick={enableCamera}
              disabled={cameraStatus === 'starting' || cameraStatus === 'ready'}
            >
              {cameraStatus === 'ready'
                ? 'Camera enabled'
                : cameraStatus === 'error' || cameraStatus === 'unsupported'
                  ? 'Retry camera'
                  : 'Enable camera'}
            </button>
            <button className="button-primary" onClick={startSession} disabled={!canStart || sessionRunning}>
              {sessionState === 'ended' ? 'Start again' : 'Start session'}
            </button>
            <button className="button-quiet" onClick={endSession} disabled={!sessionRunning}>
              End
            </button>
          </div>
          {error && <p className="error-message">{error}</p>}
        </div>

        <aside className="diagnostics">
          <section className="metric-panel">
            <div className="panel-heading">
              <p className="eyebrow">Live evidence</p>
              <span>local only</span>
            </div>
            <div className="metric-grid">
              <Metric label="Inference" value={`${metrics.inferenceMs.toFixed(0)} ms`} />
              <Metric label="Updates" value={`${metrics.updatesPerSecond.toFixed(1)} /s`} />
              <Metric label="Body visible" value={`${Math.round(metrics.bodyVisibility * 100)}%`} />
              <Metric label="Pose delta" value={metrics.poseDelta.toFixed(3)} />
            </div>
          </section>

          <section className="event-panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">Pose Events</p>
                <h2>What the voice model would receive</h2>
              </div>
              <span>{events.length}</span>
            </div>
            <div className="event-list">
              {events.length === 0 ? (
                <p className="event-empty">Start a session, move into frame, change pose, then hold still.</p>
              ) : (
                events.map((event) => (
                  <article className="event-row" key={event.id}>
                    <time>{(event.atMs / 1_000).toFixed(1)}s</time>
                    <div>
                      <strong>{event.type}</strong>
                      <p>{event.detail}</p>
                    </div>
                  </article>
                ))
              )}
            </div>
          </section>
        </aside>
      </section>

      <footer>
        <p>Demo test: enter fully, make one large pose change, hold still, then leave frame for five seconds.</p>
        <p>No video, landmarks, or events are uploaded or stored.</p>
      </footer>
    </main>
  )
}

function StatusDot({ label, value }: { label: string; value: string }) {
  return (
    <span className={`status status-${value}`}>
      <i />
      {label}: {value}
    </span>
  )
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="metric">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  )
}

export default App
