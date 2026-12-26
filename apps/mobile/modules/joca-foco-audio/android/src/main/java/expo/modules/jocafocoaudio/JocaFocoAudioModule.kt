package expo.modules.jocafocoaudio

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// Joca Studio (VOZ-PAUSA): o expo-audio só pede foco de áudio para tocar, nunca para gravar.
// AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE é o pedido do Android para «voice memo recording and speech
// recognition»: as outras apps pausam e retomam quando o foco é largado.
// https://developer.android.com/reference/android/media/AudioManager (verificado 2026-12-01)
// https://developer.android.com/media/optimize/audio-focus (verificado 2026-12-01; Android 15+ só em primeiro plano)
class JocaFocoAudioModule : Module() {
  private var pedido: AudioFocusRequest? = null
  private var ativo = false

  override fun definition() = ModuleDefinition {
    Name("JocaFocoAudio")

    // AudioFocusRequest só existe a partir do Android 8 (API 26); abaixo disso nada pausa.
    Function("pedir") {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return@Function false
      if (ativo) return@Function true
      val audioManager = audioManager() ?: return@Function false
      val atual = pedido ?: AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
        .setAudioAttributes(
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANT)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        )
        .setOnAudioFocusChangeListener { }
        .build()
        .also { pedido = it }
      ativo = audioManager.requestAudioFocus(atual) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
      ativo
    }

    Function("largar") {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && ativo) {
        ativo = false
        pedido?.let { audioManager()?.abandonAudioFocusRequest(it) }
      }
      Unit
    }
  }

  private fun audioManager(): AudioManager? =
    appContext.reactContext?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
}
