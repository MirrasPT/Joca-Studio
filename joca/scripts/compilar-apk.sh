#!/usr/bin/env bash
# Joca Studio — compila o APK release do telemóvel (arm64), assinado com a chave do Joca Studio.
#
# Uso: joca/scripts/compilar-apk.sh <versão>        ex.: joca/scripts/compilar-apk.sh 1.0.1
#
# - A versão é a nossa (semver x.y.z, igual nas 3 apps): versionName = <versão>,
#   versionCode = major*10000 + minor*100 + patch (apps/mobile/src/joca/atualizacoes/versoes.ts).
# - Chave: ~/.config/joca-studio-android/joca-studio-release.jks (alias joca-studio). A palavra-passe
#   lê-se do Keychain do macOS (serviço joca-studio-android-keystore, conta joca-studio) só para o
#   ambiente deste build; nunca se escreve em lado nenhum. Sem chave, falha (não assina com a de debug).
# - JOCA_ATUALIZACOES_URL (opcional, só builds de teste) troca o endereço das releases.
# - Saída: release/Joca-Studio-<versão>-android-arm64.apk (ou JOCA_APK_SAIDA=<pasta>). O registo do
#   build vai para stderr; o stdout tem só o caminho do .apk, na última linha.
# - Demora ~13 min (prebuild --clean + Gradle sem daemon).
set -euo pipefail

VERSAO="${1:-}"
if ! [[ "$VERSAO" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]?)\.(0|[1-9][0-9]?)$ ]]; then
  echo "Uso: $0 <versão x.y.z> (minor e patch até 99); recebi «${VERSAO}»." >&2
  exit 2
fi

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
MOVEL="$REPO/apps/mobile"
SAIDA="${JOCA_APK_SAIDA:-$REPO/release}"
NOME="Joca-Studio-$VERSAO-android-arm64.apk"
KEYSTORE="${JOCA_ANDROID_KEYSTORE:-$HOME/.config/joca-studio-android/joca-studio-release.jks}"
ALIAS="joca-studio"

. "$REPO/joca/scripts/node-da-casa.sh"
export PATH="$MOVEL/node_modules/.bin:$REPO/node_modules/.bin:$PATH"
export JAVA_HOME="${JAVA_HOME:-/Applications/Android Studio.app/Contents/jbr/Contents/Home}"
# O SDK do Android Studio fica em ~/Library/Android/sdk; o do Homebrew, em /opt/homebrew/share/…
if [ -z "${ANDROID_HOME:-}" ]; then
  for sdk in "$HOME/Library/Android/sdk" /opt/homebrew/share/android-commandlinetools; do
    [ -d "$sdk" ] && { ANDROID_HOME="$sdk"; break; }
  done
fi
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"

falha() { echo "ERRO: $*" >&2; exit 1; }

[ -x "$JAVA_HOME/bin/java" ] || falha "Java não encontrado em JAVA_HOME=$JAVA_HOME."
[ -d "$ANDROID_HOME/build-tools" ] || falha "Android SDK não encontrado em ANDROID_HOME=$ANDROID_HOME."
[ -f "$KEYSTORE" ] || falha "Chave do Joca Studio em falta: $KEYSTORE. Sem ela o APK não se instala por cima do atual."
if [ -z "${JOCA_ANDROID_KEYSTORE_PASSWORD:-}" ]; then
  JOCA_ANDROID_KEYSTORE_PASSWORD="$(security find-generic-password -s joca-studio-android-keystore -a joca-studio -w 2>/dev/null)" \
    || falha "Palavra-passe da chave não está no Keychain (serviço joca-studio-android-keystore, conta joca-studio)."
fi
export JOCA_ANDROID_KEYSTORE="$KEYSTORE" JOCA_ANDROID_KEYSTORE_PASSWORD
export JOCA_VERSAO="$VERSAO" APP_VARIANT=production EXPO_NO_GIT_STATUS=1
# Os `.so` saíam com o caminho da pasta pessoal. O clang do NDK lê isto em cada compilação, mesmo nos
# módulos que fixam as flags deles; o `#` cala o aviso que ele daria.
export CCC_OVERRIDE_OPTIONS="# +-ffile-prefix-map=$HOME=~"

BUILD_TOOLS="$ANDROID_HOME/build-tools/$(ls "$ANDROID_HOME/build-tools" | sort -V | tail -1)"
# Impressão digital do certificado da chave (público), para confirmar no fim que o APK é nosso.
CERT_CHAVE="$("$JAVA_HOME/bin/keytool" -list -v -keystore "$KEYSTORE" -alias "$ALIAS" \
  -storepass:env JOCA_ANDROID_KEYSTORE_PASSWORD 2>/dev/null \
  | awk -F': ' '/SHA256:/ && !f { gsub(":", "", $2); print tolower($2); f = 1 }')"
[ -n "$CERT_CHAVE" ] || falha "Não consegui ler o certificado da chave (palavra-passe do Keychain errada?)."

{
  echo "== prebuild (JOCA_VERSAO=$VERSAO)"
  cd "$MOVEL"
  expo prebuild --clean --platform android
  echo "== gradle :app:assembleRelease (arm64-v8a)"
  # A cache do CMake não dá pela linha de cima e reaproveitaria os objetos antigos.
  find "$REPO/node_modules/.pnpm" "$MOVEL/modules" -type d -name .cxx -prune -exec rm -rf {} +
  cd "$MOVEL/android"
  ./gradlew --no-daemon :app:assembleRelease -PreactNativeArchitectures=arm64-v8a
} >&2

APK="$MOVEL/android/app/build/outputs/apk/release/app-release.apk"
[ -f "$APK" ] || falha "O Gradle acabou sem $APK."

# Prova pelo artefacto, não pelo exit code: assinado com a nossa chave e com a versão pedida.
CERT_APK="$("$BUILD_TOOLS/apksigner" verify --print-certs "$APK" 2>/dev/null \
  | awk -F': ' '/certificate SHA-256 digest/ && !f { print tolower($NF); f = 1 }')"
[ "$CERT_APK" = "$CERT_CHAVE" ] || falha "O APK não está assinado com a chave do Joca Studio (certificado $CERT_APK)."
if [ "$(unzip -p "$APK" 'lib/*.so' | grep -a -c -F "$HOME/" || true)" != 0 ]; then
  echo "AVISO: ainda há .so no APK com o caminho $HOME/ lá dentro." >&2
fi
IFS='.' read -r MA MI PA <<<"$VERSAO"
CODIGO=$((MA * 10000 + MI * 100 + PA))
# Sem `head`/`exit` nos pipes: com pipefail, fechar o pipe cedo dá SIGPIPE (141) e mata o script.
BADGING_TUDO="$("$BUILD_TOOLS/aapt2" dump badging "$APK")"
BADGING="$(awk 'NR == 1' <<<"$BADGING_TUDO")"
grep -q "versionCode='$CODIGO' versionName='$VERSAO'" <<<"$BADGING" \
  || falha "Versão do APK diferente da pedida: $BADGING"
# O Android 16 só atualiza sem toque um APK que vise ≥ 34 (PackageInstaller.SessionParams#setRequireUserAction).
TARGET_SDK="$(awk -F"'" '/^targetSdkVersion:/ && !f { print $2; f = 1 }' <<<"$BADGING_TUDO")"
[[ "$TARGET_SDK" =~ ^[0-9]+$ ]] || falha "O aapt2 dump badging não mostra o targetSdkVersion do APK."
[ "$TARGET_SDK" -ge 34 ] ||
  falha "O APK visa o SDK $TARGET_SDK; o Android 16 só o instala sem toque com targetSdkVersion ≥ 34."

mkdir -p "$SAIDA"
cp "$APK" "$SAIDA/$NOME"
echo "== OK: $NOME (versionCode $CODIGO, assinado com $ALIAS, $(du -h "$SAIDA/$NOME" | cut -f1))" >&2
echo "$SAIDA/$NOME"
