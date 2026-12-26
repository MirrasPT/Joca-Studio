package expo.modules.t3agentnotifications

import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService

class AgentMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    // JOCA: ROT
    if (remoteMessage.data["joca_kind"] == "aviso") {
      // JOCA: ROT
      JocaAvisos.receive(this, remoteMessage.data)
    } else {
      super.onMessageReceived(remoteMessage)
    }
  }
}
