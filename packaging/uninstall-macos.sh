#!/bin/sh
# Removes only files owned by the Memar macOS installer. Keeps user data.
set -eu
receipt=com.venuro.memar
[ "$(id -u)" = 0 ] || { echo "Run with sudo: $0" >&2; exit 1; }
pkgutil --pkg-info "$receipt" >/dev/null || { echo "Memar PKG receipt not found." >&2; exit 1; }
rm -f /usr/local/bin/memar /usr/local/share/memar/LICENSE /usr/local/share/memar/THIRD-PARTY-NOTICES.txt /usr/local/share/memar/uninstall.sh
rmdir /usr/local/share/memar 2>/dev/null || true
pkgutil --forget "$receipt"
echo "Memar package removed. User settings were preserved."
