/** Schedules the target beat ahead of playback so camera inference does not set its timing. */
export class Metronome {
  private audio: AudioContext | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private callbacks = new Set<ReturnType<typeof setTimeout>>()
  private notes = new Set<OscillatorNode>()
  private nextAt = 0
  private tempo = 110
  private beat = 0
  private generation = 0
  constructor(private onBeat: (beat: number) => void) {}
  async start(tempo: number) {
    this.stop()
    const generation = this.generation
    this.audio ??= new AudioContext()
    await this.audio.resume()
    if (generation !== this.generation) return
    this.tempo = tempo
    this.nextAt = this.audio.currentTime + .04
    const schedule = () => {
      const audio = this.audio
      if (!audio || audio.state !== 'running') return
      if (this.nextAt < audio.currentTime - .1) this.nextAt = audio.currentTime + .02
      while (this.nextAt < audio.currentTime + .12) {
        const at = Math.max(audio.currentTime, this.nextAt)
        const oscillator = audio.createOscillator()
        const gain = audio.createGain()
        oscillator.frequency.value = this.beat % 2 ? 880 : 1100
        gain.gain.setValueAtTime(.0001, at)
        gain.gain.exponentialRampToValueAtTime(.12, at + .004)
        gain.gain.exponentialRampToValueAtTime(.0001, at + .055)
        oscillator.connect(gain); gain.connect(audio.destination)
        this.notes.add(oscillator)
        oscillator.onended = () => { this.notes.delete(oscillator); oscillator.disconnect(); gain.disconnect() }
        oscillator.start(at); oscillator.stop(at + .06)
        const beat = this.beat++
        const callback = setTimeout(() => { this.callbacks.delete(callback); this.onBeat(beat) }, Math.max(0, (at - audio.currentTime) * 1000))
        this.callbacks.add(callback)
        this.nextAt += 60 / this.tempo
      }
    }
    schedule(); this.timer = setInterval(schedule, 25)
  }
  setTempo(tempo: number) { this.tempo = tempo }
  stop() {
    this.generation++
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    for (const callback of this.callbacks) clearTimeout(callback)
    this.callbacks.clear()
    for (const note of this.notes) { try { note.stop() } catch {} }
    this.notes.clear()
  }
  close() { this.stop(); void this.audio?.close(); this.audio = null }
}
