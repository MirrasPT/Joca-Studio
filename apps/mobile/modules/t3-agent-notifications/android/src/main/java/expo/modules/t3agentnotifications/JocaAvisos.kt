// JOCA: ROT — JOCA's notices pushed by the owner's server (FCM data `joca_kind = "aviso"`). The text
// comes written in pt-PT by the server. Approve/Decline only open the app on
// `<scheme>://joca/avisos?id=…&visto=…&decisao=…&codigo=…`; the signed-in app decides, so nothing here holds
// credentials. The code is made here and spent once, so a link from anywhere else only opens the card.
package expo.modules.t3agentnotifications

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import java.util.UUID

object JocaAvisos {
  private const val STORE = "joca-avisos"
  private const val CHANNEL = "joca-avisos"
  private const val TAG = "joca-aviso"
  private const val ALARMS = "joca-alarmes"
  private const val RING_INTERVAL_MS = 30_000L

  private val LABELS = mapOf(
    "approve" to R.string.joca_avisos_aprovar,
    "decline" to R.string.joca_avisos_recusar,
    "once" to R.string.joca_avisos_so_desta_vez,
    "always" to R.string.joca_avisos_para_sempre,
    "no" to R.string.joca_avisos_nao,
    "run" to R.string.joca_avisos_correr_agora,
    "skip" to R.string.joca_avisos_nao_correr,
    "stop" to R.string.joca_avisos_parar,
    "keep" to R.string.joca_avisos_continuar,
    "stopWaiting" to R.string.joca_avisos_parar_espera,
    "confirmOrder" to R.string.joca_avisos_confirmar_ordem,
    "refuseOrder" to R.string.joca_avisos_recusar_ordem
  )

  fun configure(context: Context, scheme: String) {
    context.getSharedPreferences(STORE, Context.MODE_PRIVATE).edit().putString("scheme", scheme).apply()
    context.getSystemService(NotificationManager::class.java)?.let { alarmChannel(context, it) }
  }

  // The channel's sound is fixed when it is created, so alarms need their own.
  private fun alarmChannel(context: Context, manager: NotificationManager) {
    if (Build.VERSION.SDK_INT < 26) return
    val channel = NotificationChannel(
      ALARMS,
      context.getString(R.string.joca_avisos_canal_alarmes),
      NotificationManager.IMPORTANCE_HIGH
    )
    channel.setSound(
      RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM),
      AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build()
    )
    channel.enableVibration(true)
    manager.createNotificationChannel(channel)
  }

  // Two machines can hold the same id: the same name the app gives it (`idDaNotificacao`).
  private fun nameOf(env: String, id: String) = if (env.isEmpty()) id else "$env|$id"

  /** Whether [code] is the one in the buttons of the notification of [name]. It is good once. */
  fun takeCode(context: Context, name: String, code: String): Boolean {
    val store = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
    if (code.isEmpty() || store.getString("code:$name", null) != code) return false
    store.edit().remove("code:$name").apply()
    return true
  }

  /**
   * Answered on another device, or in the app: off this phone's screen. [seen] names the request each
   * close is about, when the same id can ask again: a late close leaves the newer one.
   */
  fun dismiss(context: Context, ids: List<String>, seen: List<String> = emptyList()) {
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    val store = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
    val closed = ids.filterIndexed { index, id ->
      val asked = seen.getOrNull(index).orEmpty()
      val shown = store.getString("seen:$id", null)
      asked.isEmpty() || shown == null || shown == asked
    }
    closed.forEach { manager.cancel(TAG, it.hashCode()) }
    val editor = store.edit()
    closed.forEach { editor.remove("code:$it").remove("seen:$it") }
    editor.apply()
  }

  fun receive(context: Context, data: Map<String, String>) {
    data["fechados"]?.let { closed ->
      val env = data["joca_env"].orEmpty()
      val names = closed.split("\n").map { nameOf(env, it) }
      dismiss(context, names, data["vistos"]?.split("\n").orEmpty())
      return
    }
    val id = data["aviso_id"]?.takeIf { it.isNotBlank() } ?: return
    // With the app on screen its own subscription shows the notice; showing it here too would double it.
    val resumed = ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
    if (resumed) return
    show(context, data)
  }

  /** The notification of one notice, from a push or from the app while it is on screen. */
  fun show(context: Context, data: Map<String, String>) {
    val id = data["aviso_id"]?.takeIf { it.isNotBlank() } ?: return
    val scheme = context.getSharedPreferences(STORE, Context.MODE_PRIVATE).getString("scheme", null)
      ?: return
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    if (Build.VERSION.SDK_INT >= 26) {
      manager.createNotificationChannel(
        NotificationChannel(
          CHANNEL,
          context.getString(R.string.joca_avisos_canal),
          NotificationManager.IMPORTANCE_HIGH
        )
      )
    }
    val alarm = data["kind"] == "alarm"
    if (alarm) alarmChannel(context, manager)
    val title = data["title"].orEmpty().take(120)
    val body = data["body"].orEmpty().take(400)
    // Which machine sent it: the answer goes back there.
    val env = data["joca_env"].orEmpty()
    val name = nameOf(env, id)
    val link = "$scheme://joca/avisos?id=${Uri.encode(id)}" +
      if (env.isEmpty()) "" else "&env=${Uri.encode(env)}"
    val builder = NotificationCompat.Builder(context, if (alarm) ALARMS else CHANNEL)
      .setSmallIcon(R.drawable.agent_activity_mark)
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setDefaults(Notification.DEFAULT_ALL)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setAutoCancel(true)
    open(context, link, name.hashCode())?.let { builder.setContentIntent(it) }
    if (alarm) builder.setCategory(NotificationCompat.CATEGORY_ALARM)
    if (!rings(context, alarm)) builder.setSilent(true)
    // A server from before the named buttons only says that there is something to decide.
    val buttons = data["botoes"] ?: if (data["decidable"] == "1") "approve,decline" else ""
    val code = UUID.randomUUID().toString()
    if (buttons.isNotEmpty()) {
      context.getSharedPreferences(STORE, Context.MODE_PRIVATE).edit().putString("code:$name", code).apply()
    }
    buttons.split(",").forEachIndexed { index, button ->
      val label = LABELS[button] ?: return@forEachIndexed
      val answer = "$link&visto=${Uri.encode(data["visto"].orEmpty())}&decisao=$button&codigo=$code"
      open(context, answer, name.hashCode() + 1 + index)?.let {
        builder.addAction(0, context.getString(label), it)
      }
    }
    context.getSharedPreferences(STORE, Context.MODE_PRIVATE).edit()
      .putString("seen:$name", data["visto"].orEmpty()).apply()
    manager.notify(TAG, name.hashCode(), builder.build())
  }

  // A hundred notices in a row do not ring a hundred times. An alarm always rings.
  private fun rings(context: Context, alarm: Boolean): Boolean {
    val store = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
    val now = System.currentTimeMillis()
    if (!alarm && now - store.getLong("rang", 0L) in 0 until RING_INTERVAL_MS) return false
    store.edit().putLong("rang", now).apply()
    return true
  }

  private fun open(context: Context, link: String, requestCode: Int): PendingIntent? {
    val intent = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
    intent.setAction(Intent.ACTION_VIEW).setData(Uri.parse(link))
      .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    return PendingIntent.getActivity(
      context,
      requestCode,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }
}
