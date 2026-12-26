package expo.modules.jocaenvioaudio

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class JocaEnvioAudioModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("JocaEnvioAudio")

    Function("porEnviar") { ha: Boolean ->
      appContext.reactContext?.let { JocaEnvioAudioJob.porEnviar(it.applicationContext, ha) }
      Unit
    }
  }
}
