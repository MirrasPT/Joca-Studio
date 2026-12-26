#!/bin/sh
# Turns a bare Alpine into the assistants' computer. The same on WSL and on a Linux host.
# apk checks every package against the keys inside the pinned base image.
set -eu

apk add --no-cache chromium xvfb xdotool py3-pillow font-dejavu setpriv bubblewrap python3 tzdata

mkdir -p /etc/chromium/policies/managed /var/lib/joca /opt/joca
# No saved passwords to read back. Developer tools stay on: the assistant works through that
# channel, and its input reaches the page only, never the browser's menus where they open.
cat > /etc/chromium/policies/managed/joca.json <<'EOF'
{
  "BrowserSignin": 0,
  "CommandLineFlagSecurityWarningsEnabled": false,
  "DefaultBrowserSettingEnabled": false,
  "DeveloperToolsAvailability": 1,
  "DownloadDirectory": "/home/assistant/Downloads",
  "MetricsReportingEnabled": false,
  "SSLErrorOverrideAllowed": false,
  "PasswordManagerEnabled": false,
  "SyncDisabled": true
}
EOF
apk list --installed 2>/dev/null | sort > /var/lib/joca/packages.txt
