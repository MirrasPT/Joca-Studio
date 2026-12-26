// Joca Studio (M-ATUAL): o APK release assina-se com a chave do Joca Studio, para a app se atualizar por cima.
// O `expo prebuild --clean` refaz `android/`, por isso a regra vive aqui. A chave e a palavra-passe chegam por
// env (`joca/scripts/compilar-apk.sh` lê a palavra-passe do Keychain); sem elas, um build release falha em
// vez de cair na chave de debug, que é outra identidade e obrigaria a desinstalar.
const { withAppBuildGradle } = require("expo/config-plugins");

const MARCA = "// JOCA: M-ATUAL assinatura";

const BLOCO = `
${MARCA}
def jocaKeystore = System.getenv("JOCA_ANDROID_KEYSTORE")
def jocaKeystorePassword = System.getenv("JOCA_ANDROID_KEYSTORE_PASSWORD")
def jocaTemChave = jocaKeystore && jocaKeystorePassword && file(jocaKeystore).isFile()
android {
    signingConfigs {
        jocaRelease {
            if (jocaTemChave) {
                storeFile file(jocaKeystore)
                storePassword jocaKeystorePassword
                keyAlias "joca-studio"
                keyPassword jocaKeystorePassword
            }
        }
    }
    buildTypes {
        release {
            signingConfig signingConfigs.jocaRelease
        }
    }
}
gradle.taskGraph.whenReady { graph ->
    def pedeRelease = graph.allTasks.any { it.project == project && it.name.contains("Release") }
    if (pedeRelease && !jocaTemChave) {
        throw new GradleException("JOCA: build release sem a chave do Joca Studio. Usa joca/scripts/compilar-apk.sh <versao> (le a palavra-passe do Keychain) ou define JOCA_ANDROID_KEYSTORE e JOCA_ANDROID_KEYSTORE_PASSWORD. A chave de debug nao serve: o APK nao se instalaria por cima.")
    }
}
`;

module.exports = function withJocaAssinaturaAndroid(config) {
  return withAppBuildGradle(config, (nextConfig) => {
    if (!nextConfig.modResults.contents.includes(MARCA)) {
      nextConfig.modResults.contents += BLOCO;
    }
    return nextConfig;
  });
};
