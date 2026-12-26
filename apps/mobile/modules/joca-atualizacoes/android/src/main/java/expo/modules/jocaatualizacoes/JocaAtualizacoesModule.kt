package expo.modules.jocaatualizacoes

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import androidx.core.content.pm.PackageInfoCompat
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.security.MessageDigest

// Joca Studio (M-ATUAL): o que o expo-file-system não faz. O APK descarrega-se e verifica-se (sha256) no JS.
// ATUALIZAR: lê pacote, versionCode e certificados do APK e da app, e instala por uma sessão PackageInstaller
// sem toque (Android 12+, depois da 1.ª autorização). Modelo: ApiDemos `InstallApkSessionApi`.
class JocaAtualizacoesModule : Module() {
  private var recetor: BroadcastReceiver? = null
  private var sessaoAtual = -1

  override fun definition() = ModuleDefinition {
    Name("JocaAtualizacoes")

    Events(EVENTO)

    // Antes do Android 8 a autorização é global (Segurança) e o instalador pede-a ele próprio.
    Function("podeInstalar") {
      val context = appContext.reactContext ?: return@Function false
      Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
        context.packageManager.canRequestPackageInstalls()
    }

    Function("abrirAutorizacao") {
      val activity = appContext.throwingActivity
      val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        Intent(
          Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          Uri.parse("package:${activity.packageName}")
        )
      } else {
        Intent(Settings.ACTION_SECURITY_SETTINGS)
      }
      activity.startActivity(intent)
    }

    Function("infoDaApp") {
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      @Suppress("DEPRECATION")
      val info = context.packageManager.getPackageInfo(context.packageName, flagsDeAssinatura())
      infoDe(info)
    }

    // Um APK que o Android não lê devolve pacote vazio: o JS recusa-o («não é o JOCA STUDIO»).
    AsyncFunction("infoDoApk") { caminho: String ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val ficheiro = apkNaCache(context, caminho)
      @Suppress("DEPRECATION")
      val info = context.packageManager.getPackageArchiveInfo(ficheiro.path, flagsDeAssinatura())
      if (info == null) {
        mapOf("pacote" to "", "versionCode" to 0L, "certificados" to emptyList<String>())
      } else {
        infoDe(info)
      }
    }

    // O resultado chega pelo evento: em sucesso o Android fecha a app para a substituir.
    AsyncFunction("instalarApk") { caminho: String ->
      val context = appContext.reactContext?.applicationContext
        ?: throw Exceptions.ReactContextLost()
      val ficheiro = apkNaCache(context, caminho)
      ligarRecetor(context)
      val instalador = context.packageManager.packageInstaller
      val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
      params.setAppPackageName(context.packageName)
      params.setSize(ficheiro.length())
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
      }
      val id = instalador.createSession(params)
      val sessao = instalador.openSession(id)
      try {
        sessao.openWrite("joca-studio.apk", 0, ficheiro.length()).use { saida ->
          ficheiro.inputStream().use { entrada -> entrada.copyTo(saida, 64 * 1024) }
          sessao.fsync(saida)
        }
        val estado = Intent(ACAO_ESTADO).setPackage(context.packageName)
        // A partir da API 35 o commit recusa um PendingIntent imutável; antes da 31 é mutável por omissão.
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or
          (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0)
        val pendente = PendingIntent.getBroadcast(context, id, estado, flags)
        sessaoAtual = id
        sessao.commit(pendente.intentSender)
      } catch (erro: Exception) {
        runCatching { sessao.abandon() }
        throw erro
      } finally {
        sessao.close()
      }
    }

    OnDestroy {
      val context = appContext.reactContext?.applicationContext
      recetor?.let { r -> runCatching { context?.unregisterReceiver(r) } }
      recetor = null
    }
  }

  private fun ligarRecetor(context: Context) {
    if (recetor != null) return
    val novo = object : BroadcastReceiver() {
      override fun onReceive(ctx: Context, intent: Intent) {
        val sessao = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1)
        if (sessao != -1 && sessao != sessaoAtual) return
        val codigo = intent.getIntExtra(
          PackageInstaller.EXTRA_STATUS,
          PackageInstaller.STATUS_FAILURE
        )
        var mensagem = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: ""
        val estado = when (codigo) {
          PackageInstaller.STATUS_PENDING_USER_ACTION -> {
            val confirmar = IntentCompat.getParcelableExtra(
              intent,
              Intent.EXTRA_INTENT,
              Intent::class.java
            )
            try {
              if (confirmar == null) error("STATUS_PENDING_USER_ACTION without EXTRA_INTENT")
              confirmar.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
              (appContext.currentActivity ?: ctx).startActivity(confirmar)
              "pede-confirmacao"
            } catch (erro: Exception) {
              mensagem = erro.message ?: erro.javaClass.simpleName
              "falha"
            }
          }
          PackageInstaller.STATUS_SUCCESS -> "sucesso"
          else -> "falha"
        }
        sendEvent(EVENTO, mapOf("estado" to estado, "codigo" to codigo, "mensagem" to mensagem))
      }
    }
    // Não exportado: só o sistema (pelo PendingIntent nosso) entrega o estado; no Android < 13 o
    // ContextCompat protege-o com a permissão própria da app.
    ContextCompat.registerReceiver(
      context,
      novo,
      IntentFilter(ACAO_ESTADO),
      ContextCompat.RECEIVER_NOT_EXPORTED
    )
    recetor = novo
  }

  companion object {
    private const val EVENTO = "onEstadoInstalacao"
    private const val ACAO_ESTADO = "app.jocaos.studio.ATUALIZAR_ESTADO"

    @Suppress("DEPRECATION")
    private fun flagsDeAssinatura(): Int =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        PackageManager.GET_SIGNING_CERTIFICATES
      } else {
        PackageManager.GET_SIGNATURES
      }

    // Só o APK que o JS descarregou para a cache da app; nunca outro caminho.
    private fun apkNaCache(context: Context, caminho: String): File {
      val path = if (caminho.startsWith("file:")) Uri.parse(caminho).path else caminho
      val ficheiro = File(path ?: "").canonicalFile
      val cache = context.cacheDir.canonicalPath + File.separator
      require(ficheiro.path.startsWith(cache) && ficheiro.isFile) { "APK not found in the app cache" }
      return ficheiro
    }

    private fun infoDe(info: PackageInfo): Map<String, Any> = mapOf(
      "pacote" to info.packageName,
      "versionCode" to PackageInfoCompat.getLongVersionCode(info),
      "certificados" to certificados(info)
    )

    // SHA-256 em hex minúsculas de cada certificado; lista vazia quando o Android não os dá.
    private fun certificados(info: PackageInfo): List<String> {
      val assinaturas: Array<Signature>? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
          info.signingInfo?.apkContentsSigners
        } else {
          @Suppress("DEPRECATION")
          info.signatures
        }
      return assinaturas.orEmpty().map { assinatura ->
        MessageDigest.getInstance("SHA-256")
          .digest(assinatura.toByteArray())
          .joinToString("") { "%02x".format(it) }
      }
    }
  }
}
