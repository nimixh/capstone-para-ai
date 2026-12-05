/** Encode mono float samples as little-endian 16-bit PCM at 16 kHz. */
export function encodePcm(samples: Float32Array, sampleRate: number): string {
  const ratio = sampleRate / 16000
  const count = Math.floor(samples.length / ratio)
  const bytes = new Uint8Array(count * 2)
  const view = new DataView(bytes.buffer)
  for (let i = 0; i < count; i++) {
    const start = Math.floor(i * ratio)
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * ratio)))
    let sample = 0
    for (let j = start; j < end; j++) sample += samples[j]
    sample = Math.max(-1, Math.min(1, sample / (end - start)))
    view.setInt16(i * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true)
  }
  return btoa(String.fromCharCode(...bytes))
}
export function decodePcm(base64: string): Float32Array {
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0))
  const view = new DataView(bytes.buffer)
  const samples = new Float32Array(Math.floor(bytes.length / 2))
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 32768
  return samples
}
export function stopReason(text: string): 'stop' | 'discomfort' | null {
  if (/\b(stop|end (the |this |my )?(session|run)|quit)\b/i.test(text)) return 'stop'
  if (/\b(hurts?|pain|dizzy|dizziness|uncomfortable)\b/i.test(text)) return 'discomfort'
  return null
}
