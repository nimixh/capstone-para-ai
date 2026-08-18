const { withMainApplication } = require('@expo/config-plugins')

const IMPORTS = `import android.media.AudioAttributes
import com.oney.WebRTCModule.WebRTCModuleOptions
import org.webrtc.audio.JavaAudioDeviceModule`
const SETUP = `    val webRTCOptions = WebRTCModuleOptions.getInstance()
    val speechAudioAttributes = AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_MEDIA)
      .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
      .build()
    webRTCOptions.audioDeviceModule = JavaAudioDeviceModule.builder(this)
      .setAudioAttributes(speechAudioAttributes)
      .createAudioDeviceModule()
`
module.exports = function withWebRTCMediaAudio(config) {
  return withMainApplication(config, (mod) => {
    let source = mod.modResults.contents
    if (!source.includes('import com.oney.WebRTCModule.WebRTCModuleOptions')) {
      const packageDeclaration = /^package .+$/m
      if (!packageDeclaration.test(source)) throw new Error('Could not find the Android application package declaration')
      source = source.replace(packageDeclaration, (match) => `${match}\n\n${IMPORTS}`)
    }
    if (!source.includes('val webRTCOptions = WebRTCModuleOptions.getInstance()')) {
      const onCreate = '  override fun onCreate() {\n    super.onCreate()\n'
      if (!source.includes(onCreate)) throw new Error('Could not find MainApplication.onCreate()')
      source = source.replace(onCreate, `${onCreate}${SETUP}`)
    }
    mod.modResults.contents = source
    return mod
  })
}
