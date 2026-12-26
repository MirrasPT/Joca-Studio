import AVFoundation
import ExpoModulesCore

private let ritmo: Double = 16_000

internal final class SemMicrofone: Exception {
  override var reason: String { "The microphone could not start." }
}

// Joca Studio: o microfone da conversa por voz. O stream do expo-audio grava com a categoria
// `.record`, que cala a resposta e não cancela o eco. Aqui a sessão grava e toca ao mesmo tempo, e o
// processamento de voz do iOS tira do microfone o que o próprio telemóvel está a dizer.
// https://developer.apple.com/documentation/avfaudio/avaudioionode/setvoiceprocessingenabled(_:) (verificado 2026-12-23)
public final class JocaConversaAudioModule: Module {
  private var motor: AVAudioEngine?
  private var observadores: [NSObjectProtocol] = []

  public func definition() -> ModuleDefinition {
    Name("JocaConversaAudio")
    Events("aoOuvir", "aoParar")

    Function("entradas") { () -> [[String: String]] in
      (AVAudioSession.sharedInstance().availableInputs ?? []).map {
        ["uid": $0.uid, "name": $0.portName, "type": $0.portType.rawValue]
      }
    }

    AsyncFunction("iniciar") { (microfone: String?) throws -> [String: Bool] in
      ["ecoCancelado": try self.iniciar(microfone)]
    }.runOnQueue(.main)

    AsyncFunction("parar") {
      self.parar()
    }.runOnQueue(.main)

    // Em pausa e no fim: o som volta à app e às outras apps. Calar o microfone é só `parar`.
    AsyncFunction("largar") {
      self.parar()
      self.devolverSom()
    }.runOnQueue(.main)

    OnDestroy {
      DispatchQueue.main.async { self.parar() }
    }
  }

  private func iniciar(_ microfone: String?) throws -> Bool {
    parar()
    let sessao = AVAudioSession.sharedInstance()
#if compiler(>=6.2) // Xcode 26
    let bluetooth: AVAudioSession.CategoryOptions = .allowBluetoothHFP
#else
    let bluetooth: AVAudioSession.CategoryOptions = .allowBluetooth
#endif
    try sessao.setCategory(
      .playAndRecord,
      mode: .voiceChat,
      options: [.defaultToSpeaker, .allowBluetoothA2DP, bluetooth]
    )
    try sessao.setActive(true)
    // O que falhe daqui para a frente não deixa a sessão em modo de chamada.
    var arrancou = false
    defer {
      if !arrancou {
        devolverSom()
      }
    }
    if let microfone, let porta = sessao.availableInputs?.first(where: { $0.uid == microfone }) {
      try sessao.setPreferredInput(porta)
    }

    let motor = AVAudioEngine()
    // Sem processamento de voz a conversa funciona na mesma: espera que a resposta acabe.
    try? motor.inputNode.setVoiceProcessingEnabled(true)
    let ecoCancelado = motor.inputNode.isVoiceProcessingEnabled
    if ecoCancelado, #available(iOS 17.0, *) {
      motor.inputNode.voiceProcessingOtherAudioDuckingConfiguration =
        AVAudioVoiceProcessingOtherAudioDuckingConfiguration(
          enableAdvancedDucking: false,
          duckingLevel: .min
        )
    }
    try ligar(motor)
    self.motor = motor
    observar(motor)
    arrancou = true
    return ecoCancelado
  }

  private func devolverSom() {
    let sessao = AVAudioSession.sharedInstance()
    try? sessao.setPreferredInput(nil)
    // As outras apps que a conversa calou voltam a tocar.
    try? sessao.setActive(false, options: .notifyOthersOnDeactivation)
  }

  private func ligar(_ motor: AVAudioEngine) throws {
    let entrada = motor.inputNode
    let formato = entrada.outputFormat(forBus: 0)
    guard formato.sampleRate > 0,
      let alvo = AVAudioFormat(
        commonFormat: .pcmFormatInt16, sampleRate: ritmo, channels: 1, interleaved: true),
      let conversor = AVAudioConverter(from: formato, to: alvo)
    else {
      throw SemMicrofone()
    }
    // O processamento de voz pode dar vários canais; o primeiro é a voz já limpa.
    if formato.channelCount > 1 {
      conversor.channelMap = [0]
    }
    entrada.installTap(
      onBus: 0, bufferSize: AVAudioFrameCount(formato.sampleRate / 10), format: formato
    ) { [weak self] buffer, _ in
      self?.enviar(buffer, conversor, alvo)
    }
    do {
      try motor.start()
    } catch {
      entrada.removeTap(onBus: 0)
      throw error
    }
  }

  private func enviar(
    _ buffer: AVAudioPCMBuffer, _ conversor: AVAudioConverter, _ alvo: AVAudioFormat
  ) {
    let capacidade =
      AVAudioFrameCount(Double(buffer.frameLength) * alvo.sampleRate / buffer.format.sampleRate) + 1
    guard let saida = AVAudioPCMBuffer(pcmFormat: alvo, frameCapacity: capacidade) else { return }
    var dado = false
    var erro: NSError?
    conversor.convert(to: saida, error: &erro) { _, estado in
      if dado {
        estado.pointee = .noDataNow
        return nil
      }
      dado = true
      estado.pointee = .haveData
      return buffer
    }
    guard erro == nil, saida.frameLength > 0, let amostras = saida.int16ChannelData else { return }
    let pcm = ArrayBuffer.copy(of: amostras[0], count: Int(saida.frameLength) * MemoryLayout<Int16>.size)
    // `sendEvent` não sabe passar um ArrayBuffer: o JavaScript recebia `undefined`.
    emit(event: "aoOuvir", payload: ["pcm": pcm])
  }

  private func observar(_ motor: AVAudioEngine) {
    let centro = NotificationCenter.default
    observadores = [
      // Uma chamada ou um alarme ficaram com o som.
      centro.addObserver(
        forName: AVAudioSession.interruptionNotification, object: nil, queue: .main
      ) { [weak self] aviso in
        guard let tipo = aviso.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
          tipo == AVAudioSession.InterruptionType.began.rawValue
        else { return }
        self?.parouSozinho("chamada")
      },
      // Auriculares ligados ou desligados param o motor: volta a arrancar na nova rota.
      centro.addObserver(forName: .AVAudioEngineConfigurationChange, object: motor, queue: .main) {
        [weak self] _ in
        self?.religar()
      },
    ]
  }

  private func religar() {
    guard let motor else { return }
    motor.inputNode.removeTap(onBus: 0)
    motor.stop()
    do {
      try ligar(motor)
    } catch {
      parouSozinho("microfone")
    }
  }

  private func parouSozinho(_ motivo: String) {
    guard motor != nil else { return }
    parar()
    emit(event: "aoParar", payload: ["motivo": motivo])
  }

  private func parar() {
    observadores.forEach { NotificationCenter.default.removeObserver($0) }
    observadores = []
    guard let motor else { return }
    motor.inputNode.removeTap(onBus: 0)
    motor.stop()
    self.motor = nil
  }
}
