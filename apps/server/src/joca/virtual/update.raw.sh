#!/bin/sh
# Brings the computer's programs up to date: its browser opens pages nobody vouches for.
# Everything is downloaded before anything is replaced, so a lost connection changes nothing.
# The logins are in the assistants' folders, which no package touches.
set -eu

apk --timeout 30 update
apk --no-interactive --timeout 30 --cache-dir /var/cache/apk upgrade --cache-predownload --cache-packages
apk list --installed 2>/dev/null | sort > /var/lib/joca/packages.txt
rm -f /var/cache/apk/*.apk
