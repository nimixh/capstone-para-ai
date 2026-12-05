/** Ask the camera pipeline itself for a portrait image, keeping inference and preview aligned. */
export async function openPortraitCamera(): Promise<MediaStream> {
  const constraints: MediaTrackConstraints & { resizeMode: string } = {
    facingMode: 'user', aspectRatio: { exact: 9 / 16 },
    width: { ideal: 720 }, height: { ideal: 1280 }, resizeMode: 'crop-and-scale',
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: constraints })
  try {
    const track = stream.getVideoTracks()[0]
    const settings = track.getSettings()
    // Some Android WebViews initially choose the sensor's landscape resolution.
    if (settings.width && settings.height && settings.width >= settings.height) {
      await track.applyConstraints(constraints)
      const applied = track.getSettings()
      if (applied.width && applied.height && applied.width >= applied.height) throw new Error('Portrait camera capture is unavailable.')
    }
    return stream
  } catch (error) {
    stream.getTracks().forEach(track => track.stop())
    throw error
  }
}
