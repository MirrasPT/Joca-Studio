package expo.modules.jocaconversaaudio

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import android.os.Build
import expo.modules.audio.RecordingInputRoute
import expo.modules.audio.getMapFromDeviceInfo
import expo.modules.audio.recordingInputUid
import expo.modules.audio.recordingInputs
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.jni.ArrayBuffer
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

private const val RITMO = 16_000

// 100 ms de PCM de 16 bits, um canal.
private const val TROCO_BYTES = RITMO / 10 * 2

private const val PARADA = "The voice conversation was stopped."

// Joca Studio: o microfone da conversa por voz. O stream do expo-audio grava com MIC, sem
// cancelamento de eco, e por isso o telemóvel ouvia a própria resposta. VOICE_COMMUNICATION é o
// caminho do Android para chamadas, com o cancelamento de eco do aparelho quando ele o tem.
// https://developer.android.com/reference/android/media/MediaRecorder.AudioSource (verificado 2026-12-23)
class JocaConversaAudioModule : Module() {
  // Abrir e parar um de cada vez: um arranque que ficou para trás nunca fecha a rota do que está ativo.
  private val um = Mutex()
  private val vez = AtomicInteger()
  @Volatile private var captura: Captura? = null

  override fun definition() = ModuleDefinition {
    Name("JocaConversaAudio")
    Events("aoOuvir", "aoParar")

    Function("entradas") {
      val entradas = recordingInputs(manager())
      entradas.map { getMapFromDeviceInfo(it, entradas) }
    }

    AsyncFunction("iniciar") Coroutine { microfone: String? ->
      // Contado antes da espera: quem estiver a abrir vê que já passou a vez e desiste.
      val minha = vez.incrementAndGet()
      um.withLock {
        largarCaptura()
        check(minha == vez.get()) { PARADA }
        abrir(microfone, minha)
      }
    }

    AsyncFunction("parar") Coroutine { -> parar() }

    // No Android, parar já devolve o foco e a rota; no iOS são duas coisas.
    AsyncFunction("largar") Coroutine { -> parar() }

    OnDestroy {
      vez.incrementAndGet()
      largarCaptura()
    }
  }

  private suspend fun abrir(microfone: String?, minha: Int): Map<String, Boolean> {
    val manager = manager()
    val largarFoco = pedirFoco(manager)
    var nova: Captura? = null
    try {
      nova = Captura(manager, largarFoco)
      if (microfone != null) nova.escolher(microfone)
      // Parar chegou enquanto se escolhia o microfone: não se grava nada.
      check(minha == vez.get()) { PARADA }
      nova.comecar()
      captura = nova
      return mapOf("ecoCancelado" to nova.ecoCancelado)
    } catch (erro: Throwable) {
      nova?.fechar() ?: largarFoco()
      throw erro
    }
  }

  private suspend fun parar() {
    vez.incrementAndGet()
    um.withLock { largarCaptura() }
  }

  /** Só com a vez na mão (`um`), ou com o módulo a acabar. */
  private fun largarCaptura() {
    val antiga = captura
    captura = null
    antiga?.fechar()
  }

  private fun parouSozinho(quem: Captura, motivo: String) {
    appContext.modulesQueue.launch {
      um.withLock {
        if (captura !== quem) return@withLock
        vez.incrementAndGet()
        largarCaptura()
        sendEvent("aoParar", mapOf("motivo" to motivo))
      }
    }
  }

  private fun manager() =
    requireNotNull(appContext.reactContext).getSystemService(Context.AUDIO_SERVICE) as AudioManager

  /** Pausa as outras apps e avisa quando uma chamada ou outra app fica com o som; devolve como o largar. */
  private fun pedirFoco(manager: AudioManager): () -> Unit {
    val ouvinte = AudioManager.OnAudioFocusChangeListener { mudanca ->
      // Um aviso curto só baixa o som (CAN_DUCK); perder o foco é chamada ou outra app.
      if (mudanca == AudioManager.AUDIOFOCUS_LOSS ||
        mudanca == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT
      ) {
        captura?.let { parouSozinho(it, "chamada") }
      }
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val pedido = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANT)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        )
        .setOnAudioFocusChangeListener(ouvinte)
        .build()
      confirmarFoco(manager.requestAudioFocus(pedido))
      return { manager.abandonAudioFocusRequest(pedido) }
    }
    // Android 7: só há o pedido antigo, pelo canal das chamadas.
    @Suppress("DEPRECATION")
    val dado = manager.requestAudioFocus(
      ouvinte,
      AudioManager.STREAM_VOICE_CALL,
      AudioManager.AUDIOFOCUS_GAIN_TRANSIENT
    )
    confirmarFoco(dado)
    @Suppress("DEPRECATION")
    return { manager.abandonAudioFocus(ouvinte) }
  }

  private fun confirmarFoco(resposta: Int) {
    check(resposta == AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
      "Another app or a call is using the microphone."
    }
  }

  private inner class Captura(
    private val manager: AudioManager,
    private val largarFoco: () -> Unit
  ) {
    private val gravador = criarGravador()
    private val eco = if (AcousticEchoCanceler.isAvailable()) {
      AcousticEchoCanceler.create(gravador.audioSessionId)?.apply { enabled = true }
    } else {
      null
    }
    private val ruido = if (NoiseSuppressor.isAvailable()) {
      NoiseSuppressor.create(gravador.audioSessionId)?.apply { enabled = true }
    } else {
      null
    }
    private val rota =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) RecordingInputRoute(manager) else null

    @Volatile private var viva = false
    private var leitor: Thread? = null
    val ecoCancelado get() = eco?.enabled == true

    /** O microfone que a pessoa pôs em primeiro nas definições; sem ele, o do sistema. */
    suspend fun escolher(uid: String) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
      val entradas = recordingInputs(manager)
      val escolhido = entradas.firstOrNull { recordingInputUid(it, entradas) == uid } ?: return
      // Um auricular Bluetooth só grava com a rota de chamada; o RecordingInputRoute trata disso.
      rota?.select(escolhido)
      val roteadas = recordingInputs(manager)
      roteadas.firstOrNull { it.isSource && recordingInputUid(it, roteadas) == uid }
        ?.let { gravador.setPreferredDevice(it) }
    }

    fun comecar() {
      gravador.startRecording()
      check(gravador.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
        "The microphone could not start."
      }
      viva = true
      leitor = thread(name = "joca-conversa-audio") {
        val troco = ByteArray(TROCO_BYTES)
        while (viva) {
          val lidos = gravador.read(troco, 0, troco.size)
          if (lidos <= 0) {
            if (viva) parouSozinho(this@Captura, "microfone")
            break
          }
          val pcm = ByteBuffer.allocateDirect(lidos)
          pcm.put(troco, 0, lidos)
          pcm.rewind()
          if (viva) sendEvent("aoOuvir", mapOf("pcm" to ArrayBuffer(pcm)))
        }
      }
    }

    fun fechar() {
      viva = false
      try {
        if (gravador.recordingState == AudioRecord.RECORDSTATE_RECORDING) gravador.stop()
        if (leitor !== Thread.currentThread()) leitor?.join(500)
      } finally {
        eco?.release()
        ruido?.release()
        gravador.release()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) rota?.close()
        largarFoco()
      }
    }

    @SuppressLint("MissingPermission") // JS pede o microfone antes; sem ele o AudioRecord não abre.
    private fun criarGravador(): AudioRecord {
      val minimo = AudioRecord.getMinBufferSize(
        RITMO,
        AudioFormat.CHANNEL_IN_MONO,
        AudioFormat.ENCODING_PCM_16BIT
      )
      val gravador = AudioRecord(
        MediaRecorder.AudioSource.VOICE_COMMUNICATION,
        RITMO,
        AudioFormat.CHANNEL_IN_MONO,
        AudioFormat.ENCODING_PCM_16BIT,
        maxOf(minimo, TROCO_BYTES * 4)
      )
      if (gravador.state != AudioRecord.STATE_INITIALIZED) {
        gravador.release()
        error("The microphone could not be opened.")
      }
      return gravador
    }
  }
}
