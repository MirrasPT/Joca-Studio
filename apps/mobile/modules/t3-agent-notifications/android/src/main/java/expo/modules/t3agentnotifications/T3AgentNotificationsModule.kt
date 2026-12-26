package expo.modules.t3agentnotifications

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class T3AgentNotificationsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("T3AgentNotifications")

    // JOCA: ROT
    Function("configureJoca") { scheme: String ->
      // JOCA: ROT
      appContext.reactContext?.let { JocaAvisos.configure(it, scheme) }
      // JOCA: ROT
    }

    Function("takeJocaCode") { id: String, code: String ->
      appContext.reactContext?.let { JocaAvisos.takeCode(it, id, code) } ?: false
    }

    Function("showJoca") { data: Map<String, String> ->
      appContext.reactContext?.let { JocaAvisos.show(it, data) }
    }

    Function("dismissJoca") { ids: List<String> ->
      appContext.reactContext?.let { JocaAvisos.dismiss(it, ids) }
    }
  }
}
