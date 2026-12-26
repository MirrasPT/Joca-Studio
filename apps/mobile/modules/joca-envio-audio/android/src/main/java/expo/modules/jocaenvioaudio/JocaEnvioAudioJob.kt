package expo.modules.jocaenvioaudio

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.Handler
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener

/**
 * Mantém a app viva enquanto há áudios por enviar e volta a abri-la, sem ecrã, quando há rede.
 * Quem envia é a fila em JavaScript: a tarefa sem ecrã mantém também os temporizadores a correr.
 */
class JocaEnvioAudioJob : JobService(), HeadlessJsTaskEventListener {
  private var trabalho: JobParameters? = null
  private var tarefas: HeadlessJsTaskContext? = null
  private var tarefa: Int? = null
  private var arranque: ReactInstanceEventListener? = null

  override fun onStartJob(params: JobParameters): Boolean {
    val reactHost = (application as? ReactApplication)?.reactHost ?: return false
    trabalho = params
    aCorrer = true
    // Sem resposta do JavaScript, o áudio continua por enviar e o Android tenta outra vez.
    haPorEnviar = true
    val contexto = reactHost.currentReactContext
    if (contexto != null) {
      comecar(contexto)
      return true
    }
    val quandoAbrir = object : ReactInstanceEventListener {
      override fun onReactContextInitialized(context: ReactContext) {
        reactHost.removeReactInstanceEventListener(this)
        noEcraPrincipal { if (arranque === this) comecar(context) }
      }
    }
    arranque = quandoAbrir
    reactHost.addReactInstanceEventListener(quandoAbrir)
    reactHost.start()
    return true
  }

  private fun noEcraPrincipal(fazer: () -> Unit) {
    Handler(mainLooper).post(fazer)
  }

  private fun comecar(contexto: ReactContext) {
    arranque = null
    val atual = HeadlessJsTaskContext.getInstance(contexto)
    tarefas = atual
    atual.addTaskEventListener(this)
    tarefa = atual.startTask(
      HeadlessJsTaskConfig(TAREFA, Arguments.createMap(), 0, true)
    )
  }

  override fun onHeadlessJsTaskStart(taskId: Int) = Unit

  override fun onHeadlessJsTaskFinish(taskId: Int) {
    if (taskId != tarefa) return
    val params = trabalho ?: return
    largar()
    jobFinished(params, haPorEnviar)
  }

  override fun onStopJob(params: JobParameters): Boolean {
    largar()
    return haPorEnviar
  }

  private fun largar() {
    tarefas?.removeTaskEventListener(this)
    tarefas = null
    tarefa = null
    trabalho = null
    arranque = null
    aCorrer = false
  }

  companion object {
    private const val TAREFA = "JocaEnvioAudio"
    private const val ID = 0x4A4F4341
    private const val NOVA_TENTATIVA_MS = 60_000L

    @Volatile private var haPorEnviar = false
    @Volatile private var aCorrer = false

    fun porEnviar(contexto: Context, ha: Boolean) {
      haPorEnviar = ha
      if (aCorrer) return
      val agenda = contexto.getSystemService(Context.JOB_SCHEDULER_SERVICE) as JobScheduler
      if (!ha) {
        agenda.cancel(ID)
        return
      }
      if (agenda.allPendingJobs.any { it.id == ID }) return
      agenda.schedule(
        JobInfo.Builder(ID, ComponentName(contexto, JocaEnvioAudioJob::class.java))
          .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
          .setBackoffCriteria(NOVA_TENTATIVA_MS, JobInfo.BACKOFF_POLICY_LINEAR)
          .setPersisted(true)
          .build()
      )
    }
  }
}
